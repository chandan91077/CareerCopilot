// Capture mono speech on the audio clock. Never play the input back.
class SpeechProcessor extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    this.threshold = processorOptions.threshold ?? 0.0035;
    this.silence = new Float32Array(128);
    this.pause = sampleRate * processorOptions.pauseMs / 1000;
    this.frames = new Float32Array(15 * sampleRate);
    this.preRoll = new Float32Array(Math.round(sampleRate * 0.6));
    this.position = this.buffered = 0;
    this.written = this.voiced = this.quiet = 0;
    this.meterSamples = this.peak = 0;
    this.continuing = false;
    this.port.onmessage = ({ data }) => {
      if (data !== 'finish' || this.finished) return;
      this.finished = true;
      this.emit(true);
      this.port.postMessage({ finished: true });
    };
  }

  emit(final) {
    // Do not trim or add silence at a buffer boundary in the middle of a word.
    if (this.voiced >= sampleRate * 0.09 || (this.continuing && this.voiced > 0)) {
      const trim = final ? Math.max(0, this.quiet - Math.round(sampleRate * 0.32)) : 0;
      const samples = this.frames.slice(0, Math.max(0, this.written - trim));
      this.port.postMessage({ samples, final }, [samples.buffer]);
    } else if (this.continuing && final) {
      // Flush a pending buffer without creating a second silent upload.
      this.port.postMessage({ final: true });
    }
    this.continuing = !final;
    this.position = this.buffered = this.written = this.voiced = 0;
    if (final) this.quiet = 0;
  }

  process(inputs) {
    if (this.finished) return false;
    // Windows loopback may return no channels when playback stops.
    const channel = inputs[0]?.[0]?.length ? inputs[0][0] : this.silence;
    let energy = 0;
    for (const value of channel) energy += value * value;
    const rms = Math.sqrt(energy / channel.length);
    this.peak = Math.max(this.peak, rms);
    this.meterSamples += channel.length;
    if (this.meterSamples >= sampleRate / 12) {
      this.port.postMessage({ level: this.peak });
      this.peak = this.meterSamples = 0;
    }

    const idle = !this.written && !this.continuing;
    if (rms >= this.threshold) {
      if (idle) {
        // Include quiet opening words before the first loud syllable. Only use
        // real frames from this utterance, even just after starting or pausing.
        const start = this.buffered === this.preRoll.length ? this.position : 0;
        this.frames.set(this.preRoll.subarray(start, this.buffered));
        if (start) this.frames.set(this.preRoll.subarray(0, start), this.buffered - start);
        this.written = this.buffered;
      }
      this.voiced += channel.length;
      this.quiet = 0;
    } else if (idle) {
      for (const value of channel) {
        this.preRoll[this.position] = value;
        this.position = (this.position + 1) % this.preRoll.length;
      }
      this.buffered = Math.min(this.preRoll.length, this.buffered + channel.length);
      return true;
    } else {
      this.quiet += channel.length;
    }

    this.frames.set(channel, this.written);
    this.written += channel.length;
    const final = this.quiet >= this.pause;
    if (final || this.written + channel.length > this.frames.length) this.emit(final);
    return true;
  }
}
registerProcessor('career-speech', SpeechProcessor);
