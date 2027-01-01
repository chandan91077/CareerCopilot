// AudioWorklet runs on the audio clock, even when the overlay is in the background.
// The graph supplies a mono mix. Never play the captured sound back to the speakers.
class SpeechProcessor extends AudioWorkletProcessor {
  constructor({ processorOptions }) {
    super();
    this.threshold = processorOptions.threshold ?? 0.006;
    this.silence = new Float32Array(128);
    this.pause = sampleRate * processorOptions.pauseMs / 1000;
    this.frames = new Float32Array(15 * sampleRate);
    this.preRoll = new Float32Array(Math.round(sampleRate * 0.25));
    this.position = 0;
    this.written = 0;
    this.voiced = 0;
    this.quiet = 0;
    this.meterSamples = 0;
    this.peak = 0;
  }

  process(inputs) {
    // Windows loopback can return no channels when playback stops. Count
    // those blocks as silence to finish the final spoken question.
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

    if (rms >= this.threshold) {
      if (!this.written) {
        // Retain quiet consonants immediately before the voice crosses the threshold.
        this.frames.set(this.preRoll.subarray(this.position));
        this.frames.set(this.preRoll.subarray(0, this.position), this.preRoll.length - this.position);
        this.written = this.preRoll.length;
      }
      this.voiced += channel.length;
      this.quiet = 0;
    } else if (!this.written && !this.continuing) {
      for (const value of channel) {
        this.preRoll[this.position] = value;
        this.position = (this.position + 1) % this.preRoll.length;
      }
      return true;
    } else {
      this.quiet += channel.length;
    }

    this.frames.set(channel, this.written);
    this.written += channel.length;
    const final = this.quiet >= this.pause;
    if (final || this.written + channel.length > this.frames.length) {
      if (this.voiced >= sampleRate * 0.09) {
        const trim = Math.max(0, this.quiet - Math.round(sampleRate * 0.18));
        const samples = this.frames.slice(0, this.written - trim);
        this.port.postMessage({ samples, final }, [samples.buffer]);
      } else if (this.continuing && final) {
        this.port.postMessage({ final: true });
      }
      this.continuing = !final;
      this.preRoll.fill(0);
      this.position = this.written = this.voiced = this.quiet = 0;
    }
    return true;
  }
}

registerProcessor('career-speech', SpeechProcessor);
