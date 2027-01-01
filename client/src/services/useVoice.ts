import { useCallback, useEffect, useRef, useState } from 'react';
import api from './api';
import { captureVoice, SoundOptions, Source } from './voice';

type State = 'paused' | 'starting' | 'testing' | 'live';

export function useVoice(options: SoundOptions, onSpeech: (text: string, source: Source) => void) {
  const [state, setState] = useState<State>('paused');
  const [level, setLevel] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [seconds, setSeconds] = useState(0);
  const session = useRef<ReturnType<typeof captureVoice>>();
  const speech = useRef(onSpeech);
  speech.current = onSpeech;

  const stop = useCallback(() => {
    session.current?.stop();
    session.current = undefined;
    setLevel(0);
    setBusy(false);
    setState('paused');
  }, []);

  useEffect(() => {
    window.addEventListener('pagehide', stop);
    return () => {
      window.removeEventListener('pagehide', stop);
      session.current?.stop();
    };
  }, [stop]);

  useEffect(() => {
    if (state !== 'live') return;
    const timer = window.setInterval(() => setSeconds(value => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [state]);

  useEffect(() => session.current?.adjustGain(options.gain), [options.gain]);

  function start(test = false) {
    stop();
    setError('');
    if (options.source !== 'mic' && (window as any).electronAPI?.platform !== undefined &&
        (window as any).electronAPI.platform !== 'win32') {
      setError('Use a microphone here or share a browser tab with audio in Chrome or Edge.');
      return;
    }
    setState('starting');
    session.current = captureVoice(options, {
      ready: () => setState(test ? 'testing' : 'live'),
      level: rms => setLevel(Math.min(100, Math.round(Math.sqrt(rms) * 220))),
      busy: value => { if (!test) setBusy(value); },
      transcript: text => { if (!test) speech.current(text, options.source); },
      error: message => {
        session.current = undefined;
        setState('paused');
        setLevel(0);
        setBusy(false);
        setError(message);
      },
    }, async (file, signal) => {
      if (test) return '';
      const body = new FormData();
      body.append('audio', file, 'speech.wav');
      body.append('language', options.language);
      try {
        const { data } = await api.post('/assistant/transcribe', body, {
          headers: { 'Content-Type': 'multipart/form-data' }, signal, timeout: 36000,
        });
        if (!data.success || typeof data.text !== 'string') throw new Error('No transcript received.');
        return data.text;
      } catch (err: any) {
        throw new Error(err.response?.data?.message || 'Transcription failed. Check the API connection and try again.');
      }
    });
  }

  return { state, level, busy, seconds, error, clearError: () => setError(''), start, stop };
}
