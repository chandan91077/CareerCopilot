export const sources = {
  mic: 'Microphone',
  system: 'System audio',
  both: 'Mic + system audio',
};
export type Source = keyof typeof sources;
export interface SoundOptions {
  source: Source;
  device: string;
  gain: number;
  pauseMs: number;
  language: string;
  accurateSpeech: boolean;
  speechTerms: string;
}

interface VoiceEvents {
  ready: () => void;
  level: (value: number) => void;
  busy: (pending: boolean) => void;
  transcript: (text: string) => void;
  error: (message: string) => void;
  warning: (message: string) => void;
}

export function encodeWave(samples: Float32Array, rate: number, normalize = false) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const tag = (offset: number, value: string) =>
    [...value].forEach((ch, index) => view.setUint8(offset + index, ch.charCodeAt(0)));
  tag(0, 'RIFF');
  view.setUint32(4, buffer.byteLength - 8, true);
  tag(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  tag(36, 'data');
  view.setUint32(40, buffer.byteLength - 44, true);
  let peak = 0;
  if (normalize) for (const sample of samples) peak = Math.max(peak, Math.abs(sample));
  // Use one bounded gain for the whole phrase to avoid clipping or pumping.
  const gain = peak > 0 ? Math.min(6, 0.9 / peak) : 1;
  samples.forEach((sample, i) => {
    view.setInt16(44 + i * 2, Math.round(Math.max(-1, Math.min(1, sample * gain)) * 32767), true);
  });
  return new Blob([buffer], { type: 'audio/wav' });
}

export function captureVoice(options: SoundOptions, events: VoiceEvents,
  transcribe?: (file: Blob, signal: AbortSignal) => Promise<string>) {
  const controller = new AbortController();
  const { signal } = controller;
  const tracks: MediaStreamTrack[] = [];
  let context: AudioContext | undefined;
  let processor: AudioWorkletNode | undefined;
  let volume: GainNode | undefined;
  const inputs: MediaStreamAudioSourceNode[] = [];
  let silenceTimer: number | undefined;
  let signalSeen = false;
  const threshold = options.source === 'mic' ? 0.0035 : 0.0015;
  let partial: Float32Array | undefined;
  let finishTimer: number | undefined;
  let pending = 0;
  let queue = Promise.resolve();

  function release() {
    window.clearTimeout(finishTimer);
    window.clearTimeout(silenceTimer);
    inputs.forEach(node => node.disconnect());
    volume?.disconnect();
    if (processor) {
      processor.port.onmessage = null;
      processor.disconnect();
      processor.port.close();
    }
    tracks.forEach(track => track.stop());
    void context?.close().catch(() => {});
    context = undefined;
    processor = undefined;
    inputs.length = tracks.length = 0;
    volume = undefined;
  }

  function stop() {
    controller.abort();
    partial = undefined;
    release();
  }

  // Pause ends capture immediately but lets the last recorded words finish
  // transcribing. Session changes, tests and navigation still cancel everything.
  function finish() {
    if (!processor || !transcribe) return stop();
    window.clearTimeout(silenceTimer);
    tracks.forEach(track => track.stop());
    processor.port.postMessage('finish');
    finishTimer = window.setTimeout(release, 1000);
  }

  function fail(message: string) {
    if (signal.aborted) return;
    stop();
    events.error(message);
  }

  function onChunk({ data }: MessageEvent<{ level?: number; samples?: Float32Array; final?: boolean; finished?: boolean }>) {
    if (signal.aborted) return;
    if (data.finished) return release();
    if (data.level !== undefined) {
      if (!signalSeen && data.level >= threshold) {
        signalSeen = true;
        window.clearTimeout(silenceTimer);
        events.warning('');
      }
      return events.level(data.level);
    }
    if (!transcribe) return;
    // Join consecutive worklet buffers before recognition, up to 30 seconds.
    // Never insert a pause or ask the AI about half a 15-second question.
    let samples = data.samples;
    if (partial) {
      const joined = new Float32Array(partial.length + (samples?.length || 0));
      joined.set(partial);
      if (samples) joined.set(samples, partial.length);
      partial = undefined;
      samples = joined;
    } else if (!data.final) {
      partial = samples;
      return;
    }
    if (!samples?.length) return;
    if (pending >= 5) return fail('Transcription is falling behind. Check your connection and start again.');
    pending++;
    events.busy(true);
    const file = encodeWave(samples, context!.sampleRate, options.source !== 'system');
    queue = queue.then(async () => {
      if (signal.aborted) return;
      const text = (await transcribe(file, signal)).trim();
      if (signal.aborted) return;
      if (text) {
        events.warning('');
        events.transcript(text);
      } else {
        events.warning('Audio received, but no speech was recognized. Check the source and language.');
      }
      if (--pending === 0) events.busy(false);
    }).catch(error => fail(error.message || 'Transcription failed. Try again.'));
  }

  async function acquire(system: boolean) {
    const name = system ? 'System audio' : 'Microphone';
    let media: MediaStream;
    try {
      if (system) {
        if (!navigator.mediaDevices.getDisplayMedia) throw new Error('Display capture is unavailable. Try Chrome or Edge.');
        media = await navigator.mediaDevices.getDisplayMedia({
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
          video: true, systemAudio: 'include',
        } as DisplayMediaStreamOptions);
      } else {
        media = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1, autoGainControl: true, echoCancellation: true, noiseSuppression: true,
            ...(options.device ? { deviceId: { exact: options.device } } : {}),
          },
          video: false,
        });
      }
    } catch (error: any) {
      if (error.name === 'NotAllowedError') {
        throw new Error(system ? 'Audio sharing was cancelled or blocked. Choose a tab or screen and enable audio.'
          : 'Microphone access blocked. Allow microphone access in your browser and system privacy settings.');
      }
      if (!system && ['NotFoundError', 'OverconstrainedError'].includes(error.name)) {
        throw new Error('Microphone unavailable. Select Default microphone in Sound or reconnect your device.');
      }
      throw new Error(name + ' unavailable. ' + error.message);
    }

    // A permission dialog can resolve after Pause, a source change or navigation.
    if (signal.aborted) {
      media.getTracks().forEach(t => t.stop());
      return;
    }
    media.getVideoTracks().forEach(t => t.stop());
    const audio = media.getAudioTracks();
    tracks.push(...audio);
    if (!audio.length || audio.some(track => track.readyState !== 'live')) {
      throw new Error(system
        ? 'No system audio received. In Chrome or Edge, pick a tab or screen and enable Share audio. On Windows, check your desktop app version.'
        : 'No live microphone track. Check the selected input in Sound.');
    }
    audio.forEach(track => track.addEventListener('ended', () => fail(name + ' ended. Select a source and start again.'), { signal }));
    return new MediaStream(audio);
  }

  async function start() {
    if (!navigator.mediaDevices || !window.AudioWorkletNode) {
      throw new Error('Audio requires the desktop app, HTTPS or localhost in a supported browser.');
    }
    context = new AudioContext({ sampleRate: 16000 });
    // Request display media directly in the click handler before user activation expires.
    const running = context.resume();
    const loading = context.audioWorklet.addModule('/speech-processor.js');
    const [first] = await Promise.all([acquire(options.source !== 'mic'), running, loading]);
    if (!first || signal.aborted) return;
    const second = options.source === 'both' ? await acquire(false) : null;
    if (signal.aborted) return;
    volume = context.createGain();
    volume.gain.value = options.gain / 100;
    inputs.push(context.createMediaStreamSource(first));
    if (second) inputs.push(context.createMediaStreamSource(second));
    for (const input of inputs) input.connect(volume);
    processor = new AudioWorkletNode(context, 'career-speech', {
      channelCount: 1, channelCountMode: 'explicit', numberOfOutputs: 1, outputChannelCount: [1],
      processorOptions: { pauseMs: options.pauseMs, threshold },
    });
    processor.port.onmessage = onChunk;
    processor.onprocessorerror = () => fail('Audio processing stopped. Start listening again.');
    // Keep Chromium pulling audio through silent periods. The worklet never
    // copies input to its output. The muted sink also prevents feedback.
    const silent = context.createGain();
    silent.gain.value = 0;
    volume.connect(processor).connect(silent).connect(context.destination);
    silenceTimer = window.setTimeout(() => {
      if (signal.aborted || signalSeen) return;
      events.warning(options.source === 'mic'
        ? 'No microphone signal. Check your input device, mute switch and input gain.'
        : 'No audio signal. Play speech through the active output device. In a browser, share a tab with audio.');
    }, 7000);
    events.ready();
  }

  void start().catch(error => fail(error.message || 'Could not start audio.'));
  return { stop, finish, adjustGain: (value: number) => { if (volume) volume.gain.value = value / 100; } };
}
