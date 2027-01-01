import { useCallback, useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import api, { getApiUrl } from './api';

export type ScreenShareStatus = 'idle' | 'connecting' | 'sharing' | 'connected' |
  'disconnected' | 'stopped' | 'expired' | 'error';

interface Session {
  sessionId: string;
  password?: string;
  expiresAt: string;
  ticket: string;
  iceServers: RTCIceServer[];
}

const stopTracks = (stream?: MediaStream) => stream?.getTracks().forEach(track => track.stop());
const stopRemote = (sessionId: string) => api.post('/screen-share/stop', { sessionId }, { timeout: 8000 }).catch(() => {});

export function useScreenShare() {
  const [status, setStatus] = useState<ScreenShareStatus>('idle');
  const [errorMsg, setError] = useState('');
  const [activeSession, setSession] = useState<Session | null>(null);
  const [remoteStream, setRemote] = useState<MediaStream | null>(null);
  const [localStream, setLocal] = useState<MediaStream | null>(null);
  const [paired, setPaired] = useState(false);
  const [controlAllowed, setControl] = useState(false);
  const allowed = useRef(false);
  const socket = useRef<Socket>();
  const release = useRef<() => void>();
  const generation = useRef(0);

  const finish = useCallback((next: ScreenShareStatus, message = '') => {
    generation.current++;
    release.current?.();
    release.current = undefined;
    socket.current = undefined;
    setRemote(null);
    setLocal(null);
    setPaired(false);
    allowed.current = false;
    setControl(false);
    setSession(null);
    setStatus(next);
    setError(message);
  }, []);

  useEffect(() => {
    const leave = () => finish('stopped');
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      leave();
    };
  }, [finish]);

  async function begin(invite?: { sessionId: string; password: string }, sourceId?: string) {
    finish('connecting');
    const request = generation.current;
    const current = () => request === generation.current;
    const host = !invite;
    let stream: MediaStream | undefined;
    let info: Session | undefined;
    let connection: Socket | undefined;
    let peer: RTCPeerConnection | undefined;
    let expiry: number | undefined;
    let deadline: number | undefined;
    let candidates: RTCIceCandidateInit[] = [];

    function resetPeer() {
      window.clearTimeout(deadline);
      const previous = peer;
      peer = undefined;
      previous?.close();
      candidates = [];
      setRemote(null);
      setPaired(false);
      setControl(false);
      allowed.current = false;
    }

    release.current = () => {
      window.clearTimeout(expiry);
      resetPeer();
      stopTracks(stream);
      if (host && info) {
        connection?.emit('stop');
        void stopRemote(info.sessionId);
      }
      connection?.io.off('reconnect_failed');
      connection?.removeAllListeners().disconnect();
    };

    try {
      if (host) {
        if ((window as any).electronAPI) {
          if (!sourceId) throw new Error('Choose a window or display first.');
          stream = await navigator.mediaDevices.getUserMedia({
            video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: sourceId, maxFrameRate: 30 } } as MediaTrackConstraints,
            audio: false,
          });
        } else {
          if (!navigator.mediaDevices?.getDisplayMedia) throw new Error('Use HTTPS or localhost to share a screen.');
          stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
        }
        if (!current()) return stopTracks(stream);
        const track = stream.getVideoTracks()[0];
        if (!track || track.readyState !== 'live') throw new Error('No active screen selected.');
        track.onended = () => { if (current()) finish('stopped'); };
        setLocal(stream);
      }
      const response = await api.post<Session>(host ? '/screen-share/create' : '/screen-share/join',
        invite || { durationMinutes: 60 }, { timeout: 20000 });
      info = response.data;
      if (!current()) {
        if (host) void stopRemote(info.sessionId);
        return;
      }
      if (!info.ticket) throw new Error('Update the screen sharing server and the app together.');
      setSession(info);
      expiry = window.setTimeout(() => {
        if (current()) finish('expired', 'This session expired. Start a new share.');
      }, Math.max(0, Date.parse(info.expiresAt) - Date.now()));

      const origin = new URL(getApiUrl('/'), location.href).origin;
      const channel = io(origin + '/screen-share', {
        auth: { ticket: info.ticket }, autoConnect: false,
        reconnectionAttempts: 6, timeout: 8000, forceNew: true,
      });
      connection = channel;
      socket.current = channel;

      const fail = (message: string) => { if (current()) finish('error', message); };
      function waitForPeer() {
        resetPeer();
        setStatus(host ? 'sharing' : 'connecting');
        if (!host) deadline = window.setTimeout(() => fail('Presenter unavailable. Ask them to check their connection.'), 30000);
      }
      channel.on('connect', waitForPeer);
      channel.on('disconnect', () => {
        if (!current()) return;
        resetPeer();
        if (channel.active) setStatus('connecting');
        else fail('Session disconnected. Please reconnect.');
      });
      channel.on('connect_error', err => { if (!channel.active) fail(err.message); });
      const onRetryFailed = () => fail('Signalling failed. Check your network and retry.');
      channel.io.on('reconnect_failed', onRetryFailed);
      channel.on('ended', reason => {
        if (reason === 'occupied') return fail('This session already has a viewer.');
        finish(reason === 'expired' ? 'expired' : 'stopped');
      });
      channel.on('peer-left', waitForPeer);

      function negotiate(task: (pc: RTCPeerConnection) => Promise<void>) {
        const pc = peer;
        if (!pc) return;
        task(pc).catch(() => {
          if (pc === peer) fail('Could not connect the video stream. Try reconnecting.');
        });
      }
      channel.on('paired', () => {
        resetPeer();
        let pc: RTCPeerConnection;
        try {
          pc = new RTCPeerConnection({ iceServers: response.data.iceServers });
        } catch {
          return fail('Video unavailable. Check browser support and ICE server settings.');
        }
        peer = pc;
        const timeout = () => fail('Video connection timed out. Check your network or TURN configuration.');
        deadline = window.setTimeout(timeout, 30000);
        pc.onconnectionstatechange = () => {
          if (pc !== peer) return;
          if (pc.connectionState === 'connected') {
            window.clearTimeout(deadline);
            setStatus(host ? 'sharing' : 'connected');
            setPaired(true);
          } else if (pc.connectionState === 'failed') timeout();
          else if (pc.connectionState === 'disconnected') {
            window.clearTimeout(deadline);
            deadline = window.setTimeout(timeout, 15000);
          }
        };
        pc.onicecandidate = event => {
          if (pc === peer && event.candidate) channel.emit('ice', event.candidate);
        };
        pc.ontrack = event => { if (pc === peer) setRemote(event.streams[0] || new MediaStream([event.track])); };
        if (stream) {
          stream.getVideoTracks().forEach(track => pc.addTrack(track, stream!));
          negotiate(async pc => {
            await pc.setLocalDescription(await pc.createOffer());
            if (pc === peer) channel.emit('offer', pc.localDescription);
          });
        }
      });

      channel.on('ice', candidate => negotiate(async pc => {
        if (pc.remoteDescription) await pc.addIceCandidate(candidate);
        else candidates.push(candidate);
      }));
      channel.on(host ? 'answer' : 'offer', description => negotiate(async pc => {
        await pc.setRemoteDescription(description);
        if (pc !== peer) return;
        for (const candidate of candidates.splice(0)) await pc.addIceCandidate(candidate);
        if (!host) {
          await pc.setLocalDescription(await pc.createAnswer());
          if (pc === peer) channel.emit('answer', pc.localDescription);
        }
      }));

      if (host) {
        channel.on('remote-input', input => {
          if (allowed.current && peer?.connectionState === 'connected') (window as any).electronAPI?.executeRemoteInput?.(input);
        });
      } else {
        channel.on('control-permission', enabled => setControl(enabled === true));
      }
      channel.connect();
    } catch (error: any) {
      if (current()) finish('error', error.response?.data?.message ||
        (error.name === 'NotAllowedError' ? 'Sharing cancelled or blocked. Choose a screen to try again.' : error.message));
    }
  }

  const sendRemoteInput = useCallback((input: unknown) => {
    if (controlAllowed && socket.current?.connected) socket.current.emit('remote-input', input);
  }, [controlAllowed]);

  return {
    status, errorMsg, activeSession, remoteStream, localStream, paired, controlAllowed,
    allowControl: (enabled: boolean) => {
      allowed.current = enabled && paired;
      setControl(allowed.current);
      socket.current?.emit('control-permission', allowed.current);
    },
    startScreenShare: (sourceId?: string) => begin(undefined, sourceId),
    stopScreenShare: () => finish('stopped'),
    joinScreenShare: (sessionId: string, password: string) => begin({ sessionId: sessionId.trim(), password: password.trim() }),
    disconnectViewer: () => finish('idle'),
    sendRemoteInput,
  };
}
