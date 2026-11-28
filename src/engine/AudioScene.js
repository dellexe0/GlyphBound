// Small procedural soundscape: no downloads, autoplay, or asset dependencies.
export class AudioScene {
  constructor() { this.enabled = true; this.ctx = null; this.lastStep = 0; this.lastSlash = false; }
  async unlock() {
    if (!this.enabled) return;
    const Audio = window.AudioContext || window.webkitAudioContext;
    if (!Audio) return;
    if (!this.ctx) {
      this.ctx = new Audio();
      this.master = this.ctx.createGain(); this.master.gain.value = 0.18;
      this.master.connect(this.ctx.destination);
      const buffer = this.ctx.createBuffer(1, this.ctx.sampleRate * 3, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let brown = 0;
      for (let i = 0; i < data.length; i++) { brown = (brown + (Math.random() * 2 - 1) * 0.02) / 1.02; data[i] = brown * 3; }
      this.noise = buffer;
      const wind = this.ctx.createBufferSource(); wind.buffer = buffer; wind.loop = true;
      const filter = this.ctx.createBiquadFilter(); filter.type = 'lowpass'; filter.frequency.value = 480;
      this.ambient = this.ctx.createGain(); this.ambient.gain.value = 0.16;
      wind.connect(filter).connect(this.ambient).connect(this.master); wind.start();
    }
    await this.ctx.resume();
  }
  setEnabled(enabled) { this.enabled = enabled; if (this.master) this.master.gain.setTargetAtTime(enabled ? 0.18 : 0, this.ctx.currentTime, 0.15); }
  sound(kind, strength = 1) {
    if (!this.ctx || !this.enabled || this.ctx.state !== 'running') return;
    const now = this.ctx.currentTime, gain = this.ctx.createGain();
    gain.connect(this.master); gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(Math.max(0.002, strength * (kind === 'step' ? 0.18 : 0.4)), now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, now + (kind === 'reward' ? 0.65 : 0.18));
    const osc = this.ctx.createOscillator();
    osc.type = kind === 'hit' ? 'triangle' : 'sine';
    const hz = kind === 'reward' ? 660 : kind === 'step' ? 70 : kind === 'hit' ? 180 : 320;
    osc.frequency.setValueAtTime(hz, now); osc.frequency.exponentialRampToValueAtTime(kind === 'reward' ? 990 : 35, now + 0.16);
    osc.connect(gain); osc.start(); osc.stop(now + 0.7);
    osc.onended = () => { osc.disconnect(); gain.disconnect(); };
    if (kind !== 'reward') {
      const noise = this.ctx.createBufferSource(); noise.buffer = this.noise;
      const filter = this.ctx.createBiquadFilter(); filter.type = 'highpass'; filter.frequency.value = kind === 'step' ? 100 : 900;
      noise.connect(filter).connect(gain); noise.start(now, Math.random()); noise.stop(now + 0.18);
      noise.onended = () => { noise.disconnect(); filter.disconnect(); };
    }
  }
  update(engine, time, paused) {
    if (!this.ctx) return;
    const target = paused ? 0.03 : engine.inWater ? 0.30 : engine.rainEnabled ? 0.36 : 0.13;
    if (target !== this.ambientTarget) {
      this.ambientTarget = target;
      this.ambient.gain.setTargetAtTime(target, this.ctx.currentTime, 0.5);
    }
    if (paused) return;
    const interval = engine.isMounted ? (engine.isGalloping ? 0.20 : 0.36) : 0.43;
    if (engine.isMoving && time - this.lastStep > interval) { this.sound('step', engine.inWater ? 0.5 : 0.8); this.lastStep = time; }
    if (engine.slashTimer > 0 && !this.lastSlash) this.sound('slash', 0.65);
    this.lastSlash = engine.slashTimer > 0;
    if (engine.hitSound) { this.sound('hit', engine.hitSound); engine.hitSound = 0; }
  }
}
