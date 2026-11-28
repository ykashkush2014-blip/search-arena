// audio.js — small procedural sound kit (no external assets)
export class Sfx {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.master = null;
    this.ambience = null;
  }

  init() {
    if (this.ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) { this.enabled = false; return; }
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(this.ctx.destination);
    this._startAmbience();
  }

  resume() { if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume(); }

  setMuted(m) {
    if (!this.master) return;
    this.master.gain.setTargetAtTime(m ? 0 : 0.5, this.ctx.currentTime, 0.05);
  }

  _startAmbience() {
    const ctx = this.ctx;
    const gain = ctx.createGain();
    gain.gain.value = 0.035;
    gain.connect(this.master);
    // two detuned soft oscillators = gentle town hum
    for (const f of [110, 164.8, 220]) {
      const o = ctx.createOscillator();
      o.type = 'sine';
      o.frequency.value = f;
      const g = ctx.createGain();
      g.gain.value = 0.5;
      o.connect(g).connect(gain);
      o.start();
      const lfo = ctx.createOscillator();
      lfo.frequency.value = 0.05 + Math.random() * 0.1;
      const lg = ctx.createGain();
      lg.gain.value = 1.5;
      lfo.connect(lg).connect(o.frequency);
      lfo.start();
    }
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 700;
    gain.disconnect();
    gain.connect(filter).connect(this.master);
  }

  _noise(dur = 0.2, freq = 1200, q = 1, type = 'bandpass', vol = 0.3) {
    const ctx = this.ctx;
    if (!ctx) return;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const f = ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain();
    g.gain.value = vol;
    src.connect(f).connect(g).connect(this.master);
    src.start();
  }

  _tone(freq, dur, type = 'sine', vol = 0.2, slideTo = null, delay = 0) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t0 = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(this.master);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  }

  spray() {
    this._noise(0.13, 2400 + Math.random() * 1200, 0.8, 'bandpass', 0.14);
  }
  splat() {
    this._noise(0.22, 500, 0.7, 'lowpass', 0.3);
    this._tone(180, 0.14, 'sine', 0.12, 90);
  }
  caught() {
    this._tone(440, 0.16, 'square', 0.12, 220);
    this._tone(220, 0.34, 'sawtooth', 0.1, 110, 0.12);
    this._noise(0.3, 800, 0.6, 'bandpass', 0.2);
  }
  spotted() {
    this._tone(880, 0.08, 'triangle', 0.14);
    this._tone(1180, 0.16, 'triangle', 0.13, null, 0.1);
  }
  stun() {
    this._tone(1200, 0.5, 'sine', 0.16, 220);
    this._noise(0.4, 1800, 1.2, 'bandpass', 0.2);
  }
  tick() { this._tone(1400, 0.05, 'sine', 0.06); }
  click() { this._tone(700, 0.05, 'triangle', 0.09); }
  step() { this._noise(0.06, 900, 0.8, 'lowpass', 0.06); }
  win() {
    const notes = [523, 659, 784, 1046];
    notes.forEach((n, i) => this._tone(n, 0.35, 'triangle', 0.12, null, i * 0.11));
  }
  lose() {
    const notes = [466, 415, 349, 294];
    notes.forEach((n, i) => this._tone(n, 0.4, 'sine', 0.14, null, i * 0.14));
  }
  taunt() {
    this._tone(300, 0.2, 'square', 0.09, 700);
    this._tone(760, 0.22, 'square', 0.07, 380, 0.18);
    this._tone(520, 0.18, 'triangle', 0.08, 900, 0.36);
  }
  start() {
    [392, 523, 659].forEach((n, i) => this._tone(n, 0.25, 'triangle', 0.11, null, i * 0.09));
  }
}
