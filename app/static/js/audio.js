/* WebAudio key sounds, synthesised at runtime.  No audio files, no CDN.
   Three palettes: soft (felt), mechanical (switch), typewriter (paper). */

class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.style = "soft";
    this.volume = 0.32;
    this.enabled = true;
    this.noise = null;
    this.lastAt = 0;
  }

  configure(prefs) {
    if (!prefs) return;
    this.style = prefs.soundStyle || "soft";
    this.volume = typeof prefs.soundVolume === "number" ? prefs.soundVolume : 0.32;
    this.enabled = prefs.sound !== false;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(this.enabled ? this.volume : 0, this.ctx.currentTime, 0.02);
    }
  }

  ensure() {
    if (!this.enabled) return null;
    if (!this.ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      this.ctx = new Ctx();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.volume;
      this.master.connect(this.ctx.destination);
      const length = Math.floor(this.ctx.sampleRate * 0.12);
      const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
      const channel = buffer.getChannelData(0);
      for (let i = 0; i < length; i += 1) channel[i] = (Math.random() * 2 - 1) * (1 - i / length);
      this.noise = buffer;
    }
    if (this.ctx.state === "suspended") this.ctx.resume().catch(() => {});
    return this.ctx;
  }

  tone(freq, duration, type, gainValue, slideTo) {
    const ctx = this.ensure();
    if (!ctx) return;
    if (ctx.currentTime - this.lastAt < 0.012) return;
    this.lastAt = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type || "sine";
    osc.frequency.setValueAtTime(freq, ctx.currentTime);
    if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), ctx.currentTime + duration);
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, gainValue), ctx.currentTime + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
    osc.connect(gain);
    gain.connect(this.master);
    osc.start();
    osc.stop(ctx.currentTime + duration + 0.02);
  }

  burst(duration, freq, q, gainValue) {
    const ctx = this.ensure();
    if (!ctx || !this.noise) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.value = freq;
    filter.Q.value = q || 1;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(gainValue, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    src.start();
    src.stop(ctx.currentTime + duration);
  }

  key() {
    if (!this.enabled) return;
    if (this.style === "mechanical") {
      this.tone(180, 0.05, "triangle", 0.1, 90);
      this.burst(0.035, 1800, 0.8, 0.05);
    } else if (this.style === "typewriter") {
      this.burst(0.045, 2400, 1.2, 0.14);
      this.tone(120, 0.06, "sine", 0.05, 70);
    } else {
      this.tone(520, 0.045, "sine", 0.045, 380);
      this.burst(0.025, 1400, 0.7, 0.02);
    }
  }

  error() {
    if (!this.enabled) return;
    this.tone(132, 0.14, "sine", 0.07, 98);
  }

  backspace() {
    if (!this.enabled) return;
    this.tone(300, 0.035, "sine", 0.03, 240);
  }

  complete() {
    if (!this.enabled) return;
    const ctx = this.ensure();
    if (!ctx) return;
    const notes = [523.25, 659.25, 783.99];
    notes.forEach((freq, index) => {
      setTimeout(() => this.tone(freq, 0.22, "sine", 0.05), index * 70);
    });
  }

  flip() {
    if (!this.enabled) return;
    this.burst(0.06, 1600, 0.5, 0.03);
  }
}

export const audio = new AudioEngine();

/* v1.2 D: unlock WebAudio on the first touch/key gesture.  iOS only allows
   creating/resuming an AudioContext inside a user gesture; unlocking early
   avoids a silent first keystroke. */
if (typeof window !== "undefined") {
  const unlock = () => {
    audio.ensure();
    window.removeEventListener("pointerdown", unlock, true);
    window.removeEventListener("keydown", unlock, true);
  };
  window.addEventListener("pointerdown", unlock, true);
  window.addEventListener("keydown", unlock, true);
}

export function speak(text) {
  if (!text || typeof window.speechSynthesis === "undefined") return false;
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = "en-US";
    utter.rate = 0.92;
    utter.pitch = 1;
    const voices = window.speechSynthesis.getVoices() || [];
    const voice = voices.find((v) => /en[-_]US/i.test(v.lang) && /female|Samantha|Google US/i.test(v.name))
      || voices.find((v) => /en[-_]US/i.test(v.lang))
      || voices.find((v) => /^en/i.test(v.lang));
    if (voice) utter.voice = voice;
    window.speechSynthesis.speak(utter);
    return true;
  } catch (err) {
    return false;
  }
}

export function speechAvailable() {
  return typeof window.speechSynthesis !== "undefined";
}
