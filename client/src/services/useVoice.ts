import { useCallback, useEffect, useRef, useState } from 'react';
import api from './api';
import { requestFailure } from './assistant';
import { captureVoice, SoundOptions, Source } from './voice';

type State = 'paused' | 'starting' | 'testing' | 'live';

export function useVoice(options: SoundOptions, onSpeech: (text: string, source: Source) => void) {
  const [state, setState] = useState<State>('paused');
  const [level, setLevel] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  const [seconds, setSeconds] = useState(0);
  const session = useRef<ReturnType<typeof captureVoice>>();
  const speech = useRef(onSpeech);
  speech.current = onSpeech;
  const recognition = useRef(options);
  recognition.current = options;

  const stop = useCallback(() => {
    session.current?.stop();
    session.current = undefined;
    setLevel(0);
    setWarning('');
    setBusy(false);
    setState('paused');
  }, []);

  function pause() {
    if (state !== 'live') return stop();
    session.current?.finish();
    setLevel(0);
    setWarning('');
    setState('paused');
  }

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

  function start(test = false, selected = options) {
    stop();
    setError('');
    if (selected.source !== 'mic' && (window as any).electronAPI?.platform !== undefined &&
        (window as any).electronAPI.platform !== 'win32') {
      setError('Use a microphone here or share a browser tab with audio in Chrome or Edge.');
      return;
    }
    setState('starting');
    session.current = captureVoice(selected, {
      warning: setWarning,
      ready: () => setState(test ? 'testing' : 'live'),
      level: rms => setLevel(Math.min(100, Math.round(Math.sqrt(rms) * 220))),
      busy: value => { if (!test) setBusy(value); },
      transcript: text => { if (!test) speech.current(text, selected.source); },
      error: message => {
        session.current = undefined;
        setState('paused');
        setLevel(0);
        setBusy(false);
        setWarning('');
        setError(message);
      },
    }, test ? undefined : async (file, signal) => {
      const body = new FormData();
      body.append('audio', file, 'speech.wav');
      body.append('language', selected.language);
      body.append('terms', recognition.current.speechTerms);
      if (recognition.current.accurateSpeech) body.append('accuracy', 'high');
      try {
        const { data } = await api.post('/assistant/transcribe', body, {
          headers: { 'Content-Type': 'multipart/form-data' }, signal, timeout: 36000,
        });
        if (data?.success === false || typeof data?.text !== 'string') throw new Error('No transcript received.');
        return data.text;
      } catch (err: any) {
        throw new Error(requestFailure(err, 'Transcription'));
      }
    });
  }

  return { state, level, busy, seconds, error, warning, clearError: () => { setError(''); setWarning(''); }, start, pause, stop };
}
