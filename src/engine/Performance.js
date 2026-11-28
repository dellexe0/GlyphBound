export const QUALITY = {
  low: { density: 0.40, entities: 0.72, dpr: 1, bloom: 4, wide: false },
  balanced: { density: 0.68, entities: 0.86, dpr: 1.25, bloom: 4, wide: false },
  high: { density: 1, entities: 1, dpr: 1.5, bloom: 3, wide: true }
};

export class PerformanceMonitor {
  constructor() { this.frameMs = 16.7; this.cpuMs = 0; this.samples = 0; this.lastChange = 0; this.level = 'high'; }
  sample(frameMs, cpuMs, now, automatic) {
    this.frameMs += (Math.min(frameMs, 250) - this.frameMs) * 0.045;
    this.cpuMs += (cpuMs - this.cpuMs) * 0.045;
    this.samples++;
    if (!automatic || this.samples < 90 || now - this.lastChange < 6000) return false;
    const levels = ['low', 'balanced', 'high'];
    const i = levels.indexOf(this.level);
    const next = this.frameMs > 26 && i > 0 ? i - 1 : this.frameMs < 18 && this.cpuMs < 11 && i < 2 ? i + 1 : i;
    if (i === next) return false;
    this.level = levels[next]; this.lastChange = now;
    return true;
  }
}
