import { WORLD_SIZE, createRng } from './WorldSketchMap.js';
import { resolveAtmosphere } from '../engine/ShaderEffects.js';

const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const mix = (a, b, t) => a + (b - a) * t;
const hash = (x, y) => {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
};
const LIMIT = WORLD_SIZE * .48;
export const WEATHER_LIMITS = Object.freeze({ particles: 260, bolts: 4, impacts: 12 });
const TEMPERATE = { wet: .7, snow: 0, ash: 0, dust: 0, mist: .22 };
const WOODS = { ...TEMPERATE, wet: .85, mist: .5 };
const ASH = { wet: .08, snow: 0, ash: 1, dust: .15, mist: .12 };
const FROST = { wet: .1, snow: 1, ash: 0, dust: 0, mist: .3 };
export const WEATHER_CLIMATES = Object.freeze({
  waterfall_glade: TEMPERATE, darkwood: WOODS, elderwood_ridge: WOODS,
  silverwood: { ...FROST, snow: .55, wet: .35, mist: .45 },
  spider_hollow: { ...WOODS, mist: .8 },
  mire: { ...WOODS, wet: 1, mist: 1 }, mire_harbor: { ...WOODS, wet: 1, mist: .85 },
  drowned_coast: { ...TEMPERATE, wet: 1, mist: .7 },
  crimson: { ...ASH, ash: .65 }, crimson_crag: { ...ASH, ash: .65 },
  ashen: ASH, ashen_peak: ASH, obelisk_sanctum: { ...ASH, ash: .55 },
  pale_citadel: FROST, high_ground: FROST, frost_march: FROST,
  sunken_bastion: { ...TEMPERATE, mist: .45 }, sunken_crypt: { ...WOODS, mist: .85 },
  storm_reach: { ...TEMPERATE, wet: 1, mist: .65 },
  blossom_reach: { ...TEMPERATE, wet: .55, mist: .25 },
  amber_dunes: { wet: .03, snow: 0, ash: 0, dust: 1, mist: .05 }
});
const ATMOSPHERE_KEYS = ['exposure', 'saturation', 'haze', 'shafts', 'sun', 'clouds', 'heat', 'cold', 'humidity', 'shadowStrength'];
const STATE_KEYS = ['rain', 'snow', 'ash', 'dust', 'mist', 'thunder', 'crimson', 'windX', 'windY', ...ATMOSPHERE_KEYS];
const SAMPLES = [[0, 0, 4], [-130, 0, 1], [130, 0, 1], [0, -130, 1], [0, 130, 1]];

// A strike hits the same surface used for feet, including bridge decks and ramps.
// All coordinates, including fork endpoints, remain world-space until drawing.
export function weatherSurface(map, x, y) {
  const bridge = !!map.isOnBridge?.(x, y);
  const water = !bridge && !!map.isWater?.(x, y);
  const height = !water && map.getWalkZ ? map.getWalkZ(x, y) : (map.getTerrainZ?.(x, y) ?? 0);
  return { x, y, z: Number.isFinite(height) ? height : 0, water, bridge };
}

export function createLightningStrike(map, x, y, rng, crimson = false) {
  const impact = { ...weatherSurface(map, clamp(x, -LIMIT, LIMIT), clamp(y, -LIMIT, LIMIT)),
    age: 0, life: 9, crimson, seed: rng() * 1000 };
  impact.life = impact.water ? 2.4 : impact.bridge ? 3.2 : 9;
  const height = 290 + rng() * 170;
  const leanX = (rng() - .5) * 115, leanY = (rng() - .5) * 45;
  const points = [];
  for (let i = 0; i <= 15; i++) {
    const t = i / 15, spread = Math.sin(t * Math.PI);
    points.push({ x: impact.x + leanX * (1 - t) + (rng() - .5) * 34 * spread,
      y: impact.y + leanY * (1 - t) + (rng() - .5) * 12 * spread,
      z: impact.z + height * (1 - t) });
  }
  // Exact final vertex: never a random endpoint floating above/below the ground.
  points[points.length - 1] = { x: impact.x, y: impact.y, z: impact.z };
  const segments = [];
  for (let i = 1; i < points.length; i++) {
    segments.push({ a: points[i - 1], b: points[i], fork: false });
    if (i === 4 || i === 7 || i === 10) {
      const root = points[i], dir = rng() < .5 ? -1 : 1;
      const joint = { x: root.x + dir * (18 + rng() * 22), y: root.y + (rng() - .5) * 20, z: root.z - 21 };
      const tip = { x: joint.x + dir * (12 + rng() * 26), y: joint.y + (rng() - .5) * 12, z: Math.max(impact.z + 12, joint.z - 35) };
      segments.push({ a: root, b: joint, fork: true }, { a: joint, b: tip, fork: true });
    }
  }
  return { impact, bolt: { segments, age: 0, life: .46, crimson, x: impact.x, y: impact.y, z: impact.z } };
}

export class WeatherSystem {
  constructor(map) {
    this.map = map;
    this.seed = (map.seed || 1337) ^ 0x736b79;
    this.rng = createRng(this.seed);
    this.time = 0;
    this.frontAge = 0;
    this.frontIndex = 0;
    this.frontDuration = 64 + this.rng() * 22;
    this.front = 'clear';
    this.mode = 'clear';
    this.anchor = { x: map.spawnPos?.x || 0, y: map.spawnPos?.y || 0 };
    this.bolts = [];
    this.impacts = [];
    this.particles = Array.from({ length: WEATHER_LIMITS.particles }, (_, i) => ({ active: false, layer: i % 3, phase: this.rng() * Math.PI * 2 }));
    this.lightningTimer = 2.2;
    this.flash = 0;
    this.wetness = 0;
    this.state = this._target(this.anchor.x, this.anchor.y);
    this._climateTimer = 0;
  }

  setMode(mode) {
    this.mode = mode === 'storm' || mode === 'ashstorm' ? mode : 'clear';
    this.front = this.mode;
    this.frontAge = 0;
    this.frontDuration = 64 + this.rng() * 22;
    this.lightningTimer = this.mode === 'clear' ? 4 : 1.4;
    this._climateTimer = 0;
    return this.mode;
  }

  _target(x, y) {
    const climate = { wet: 0, snow: 0, ash: 0, dust: 0, mist: 0 };
    const base = { sunColor: [0, 0, 0], fog: [0, 0, 0] };
    for (const key of ATMOSPHERE_KEYS) base[key] = 0;
    for (const [dx, dy, weight] of SAMPLES) {
      const biome = this.map.isDungeon ? 'archive' : (this.map.getSurfaceBiomeId?.(x + dx, y + dy) || this.map.getBiomeId?.(x + dx, y + dy) || 'waterfall_glade');
      const c = WEATHER_CLIMATES[biome] || TEMPERATE, a = resolveAtmosphere({ biome });
      for (const key of Object.keys(climate)) climate[key] += c[key] * weight / 8;
      for (const key of ATMOSPHERE_KEYS) base[key] += a[key] * weight / 8;
      for (let i = 0; i < 3; i++) { base.sunColor[i] += a.sunColor[i] * weight / 8; base.fog[i] += a.fog[i] * weight / 8; }
    }
    const pulse = .78 + Math.sin(this.time * .047 + this.seed) * .12 + Math.sin(this.time * .113) * .08;
    const storm = this.front === 'storm', ashstorm = this.front === 'ashstorm';
    const force = ashstorm || storm ? 1 : this.front === 'rain' ? .58 : this.front === 'overcast' ? .18 : .025;
    const target = { ...base,
      rain: ashstorm ? 0 : force * climate.wet * pulse,
      snow: ashstorm ? 0 : climate.snow * (.1 + force * .85) * pulse,
      ash: ashstorm ? .92 * pulse : climate.ash * (.12 + force * .75) * pulse,
      dust: ashstorm ? 0 : climate.dust * (.1 + force * .85) * pulse,
      mist: climate.mist * (.35 + force * .65),
      thunder: ashstorm ? .9 : storm ? clamp(.35 + climate.wet * .65 + climate.ash * .4) : 0,
      crimson: ashstorm ? 1 : climate.ash,
      windX: -(8 + force * 32) * (1 + Math.sin(this.time * .09 + this.seed) * .25),
      windY: 3 + Math.sin(this.time * .052 + this.seed) * (3 + force * 9)
    };
    target.clouds = clamp(base.clouds * .6 + force * .5);
    target.shafts = base.shafts * (1 - force * .8);
    target.haze = clamp(base.haze + force * .1, 0, .45);
    target.exposure = base.exposure * (1 - force * .08);
    if (this.map.isDungeon) {
      for (const key of ['rain', 'snow', 'ash', 'dust', 'mist', 'thunder', 'windX', 'windY']) target[key] = 0;
    }
    return target;
  }

  atmosphere() {
    const s = this.state, result = { biome: this.map.isDungeon ? 'archive' : (this.map.getSurfaceBiomeId?.(this.anchor.x, this.anchor.y) || this.map.getBiomeId?.(this.anchor.x, this.anchor.y)),
      rain: s.rain, windX: s.windX, windY: s.windY, wetness: this.wetness,
      sunColor: s.sunColor.slice(), fog: s.fog.slice() };
    for (const key of ATMOSPHERE_KEYS) result[key] = s[key];
    return result;
  }

  _bounds(camera) {
    // The cached camera controls coverage only. It never becomes an FX origin.
    const c = camera || {}, zoom = Number.isFinite(c.zoom) && c.zoom > 0 ? c.zoom : 1.38;
    return { x: Number.isFinite(c.x) ? c.x : this.anchor.x, y: Number.isFinite(c.y) ? c.y : this.anchor.y,
      rx: Math.max(420, Math.min(2600, (c.vw || 1100) / zoom * .62)),
      ry: Math.max(320, Math.min(2200, (c.vh || 720) / (zoom * .62) * .65)) };
  }

  strike(x, y) {
    if (this.map.isDungeon || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    const strike = createLightningStrike(this.map, x, y, this.rng, this.state.crimson > .55);
    if (this.bolts.length >= WEATHER_LIMITS.bolts) this.bolts.shift();
    if (this.impacts.length >= WEATHER_LIMITS.impacts) this.impacts.shift();
    this.bolts.push(strike.bolt); this.impacts.push(strike.impact);
    return strike;
  }

  _spawn(p, bounds, initial = false) {
    const total = this.state.rain + this.state.snow + this.state.ash + this.state.dust;
    if (total < .015) { p.active = false; return; }
    let choice = this.rng() * total;
    p.kind = 'dust';
    for (const kind of ['rain', 'snow', 'ash', 'dust']) { choice -= this.state[kind]; if (choice <= 0) { p.kind = kind; break; } }
    p.x = clamp(bounds.x + (this.rng() - .5) * bounds.rx * 2, -LIMIT, LIMIT);
    // Volume continues behind the upper edge, so a high flake can drift into view.
    p.y = clamp(bounds.y + (this.rng() - .35) * bounds.ry * 2, -LIMIT, LIMIT);
    const ground = weatherSurface(this.map, p.x, p.y);
    p.groundZ = ground.z; p.water = ground.water; p.groundX = p.x; p.groundY = p.y;
    p.z = ground.z + (initial ? 8 + this.rng() * 230 : 220 + this.rng() * 35);
    p.speed = p.kind === 'rain' ? 280 + p.layer * 80 + this.rng() * 50 : p.kind === 'snow' ? 22 + p.layer * 7 : p.kind === 'ash' ? 15 + p.layer * 5 : 10;
    p.age = 0; p.life = 36; p.splash = false; p.active = true;
  }

  update(dt, { x = this.anchor.x, y = this.anchor.y, camera } = {}) {
    if (!Number.isFinite(dt) || dt <= 0) return null;
    // A suspended tab cannot create a burst of hundreds of historical strikes.
    dt = Math.min(dt, 60);
    this.time += dt; this.frontAge += dt;
    this.anchor = { x: Number.isFinite(x) ? x : this.anchor.x, y: Number.isFinite(y) ? y : this.anchor.y };
    if (this.frontAge >= this.frontDuration) {
      this.frontAge %= this.frontDuration;
      this.frontIndex++;
      const roll = hash(this.frontIndex, this.seed);
      this.front = roll < .3 ? 'clear' : roll < .56 ? 'overcast' : roll < .82 ? 'rain' : 'storm';
      this.frontDuration = 62 + hash(this.frontIndex + 231, this.seed) * 44;
    }
    this._climateTimer -= dt;
    if (this._climateTimer <= 0 || !this.target) { this.target = this._target(this.anchor.x, this.anchor.y); this._climateTimer = .35; }
    const blend = 1 - Math.exp(-dt / 5.5);
    for (const key of STATE_KEYS) this.state[key] = mix(this.state[key], this.target[key], blend);
    for (const key of ['sunColor', 'fog']) for (let i = 0; i < 3; i++) this.state[key][i] = mix(this.state[key][i], this.target[key][i], blend);
    this.wetness = mix(this.wetness, this.state.rain, 1 - Math.exp(-dt / (this.state.rain > this.wetness ? 7 : 30)));
    for (const list of [this.bolts, this.impacts]) for (let i = list.length - 1; i >= 0; i--) {
      list[i].age += dt; if (list[i].age >= list[i].life) list.splice(i, 1);
    }
    let struck = null;
    const bounds = this._bounds(camera);
    if (!this.map.isDungeon && this.state.thunder > .2) {
      this.lightningTimer -= dt * this.state.thunder;
      if (this.lightningTimer <= 0) {
        // Pick an actual nearby surface, rather than a pixel underneath the sky.
        const a = this.rng() * Math.PI * 2, distance = 110 + this.rng() * Math.min(bounds.rx * .6, 420);
        struck = this.strike(this.anchor.x + Math.cos(a) * distance, this.anchor.y + Math.sin(a) * distance * .8);
        this.lightningTimer = 4.8 + this.rng() * 7.6;
      }
    }
    this.flash = this.bolts.reduce((value, b) => Math.max(value, Math.exp(-b.age * 21) * .62 + Math.exp(-Math.pow((b.age - .13) / .027, 2)) * .25), 0);
    const count = Math.ceil(clamp(this.state.rain + this.state.snow + this.state.ash + this.state.dust) * this.particles.length);
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.active) { if (i < count && !this.map.isDungeon) this._spawn(p, bounds, true); continue; }
      p.age += dt;
      if (p.splash) { if (p.age >= .3) p.active = false; continue; }
      p.x += (this.state.windX * (p.kind === 'rain' ? .8 : 1.15) + Math.sin(this.time * 1.7 + p.phase) * (p.kind === 'rain' ? 0 : 8)) * dt;
      p.y += this.state.windY * dt;
      p.z -= p.speed * dt;
      // Steps and bridge edges can change height/water classification within a
      // fraction of a world unit. Resolve the current contact, never a cached one.
      const surface = weatherSurface(this.map, p.x, p.y);
      p.groundZ = surface.z; p.water = surface.water; p.groundX = p.x; p.groundY = p.y;
      if (p.z <= p.groundZ) {
        p.z = p.groundZ; p.age = 0; p.splash = true;
      } else if (p.age >= p.life || Math.abs(p.x - bounds.x) > bounds.rx * 1.2 || Math.abs(p.y - bounds.y) > bounds.ry * 1.7) p.active = false;
    }
    return struck;
  }

  getLights(toScreenX, toScreenY, zoom) {
    return this.impacts.filter(p => p.age < .7).slice(-3).map(p => ({ x: toScreenX(p.x), y: toScreenY(p.y, p.z),
      radius: (80 + p.age * 95) * zoom, color: p.crimson ? [1, .34, .12] : [.58, .8, 1], strength: (1 - p.age / .7) * 1.4 }));
  }

  drawGround(renderer, { toScreenX, toScreenY, gScale = 1, quality = 'high', queue }) {
    const detail = quality === 'low' ? .5 : quality === 'balanced' ? .75 : 1;
    const emit = (y, ...args) => { if (queue) queue.add(y, () => renderer.drawGlyph(...args)); else renderer.drawGlyph(...args); };
    for (const p of this.impacts) {
      const fade = 1 - p.age / p.life;
      // Scorch on solid land, evaporating sparks on stone decks, expanding water rings.
      if (!p.water && !p.bridge) for (let i = 0; i < 12 * detail; i++) {
        const a = hash(i, Math.floor(p.seed)) * Math.PI * 2, r = 2 + hash(i, 821) * 11;
        const x = p.x + Math.cos(a) * r, y = p.y + Math.sin(a) * r;
        emit(y, toScreenX(x), toScreenY(y, weatherSurface(this.map, x, y).z + .3), 4.3 * gScale, i % 2 ? '·' : '∷', .12, .1, .1, fade * .65, false);
      }
      if (p.age < (p.water ? 2.4 : 1.1)) {
        const life = p.water ? 2.4 : 1.1, radius = 5 + p.age * (p.water ? 34 : 25), count = Math.round(24 * detail);
        for (let i = 0; i < count; i++) {
          const a = i / count * Math.PI * 2, x = p.x + Math.cos(a) * radius, y = p.y + Math.sin(a) * radius;
          const surface = weatherSurface(this.map, x, y);
          if (p.water && !surface.water) continue;
          emit(y, toScreenX(x), toScreenY(y, surface.z + .7), (p.water ? 4.7 : 4) * gScale,
            p.water ? '~' : '·', p.crimson ? 1 : .55, p.crimson ? .48 : .78, p.crimson ? .18 : 1, (1 - p.age / life) * .7, false);
        }
      }
    }
  }

  drawScene(renderer, { cam, toScreenX, toScreenY, gScale = 1, quality = 'high', queue }) {
    const step = quality === 'low' ? 3 : quality === 'balanced' ? 2 : 1;
    // Normal alpha is essential: additive glyphs are batched after all opaque
    // objects and would shine through a foreground canopy despite painter order.
    const emit = (y, ...args) => { if (queue) queue.add(y, () => renderer.drawGlyph(...args)); else renderer.drawGlyph(...args); };
    const visible = (x, y, margin = 28) => x > -margin && x < cam.vw + margin && y > -margin && y < cam.vh + margin;
    for (let i = 0; i < this.particles.length; i += step) {
      const p = this.particles[i]; if (!p.active) continue;
      const sx = toScreenX(p.x), sy = toScreenY(p.y, p.z);
      if (!visible(sx, sy)) continue;
      const rain = p.kind === 'rain', snow = p.kind === 'snow', ash = p.kind === 'ash';
      const opacity = clamp(this.state[p.kind] * 3) * (p.splash ? (1 - p.age / .3) * .65 : .28 + p.layer * .16);
      if (opacity < .015) continue;
      const color = rain ? [.55, .75, .9] : snow ? [.84, .92, 1] : ash ? [.97, .52 + p.layer * .09, .23] : [.78, .64, .4];
      if (p.splash) {
        const spread = rain ? 1 + p.age * 15 : 0;
        emit(p.y, sx - spread * cam.zoom, sy, (rain ? 3 : 2.4) * gScale, rain ? (p.water ? '~' : '·') : '·', ...color, opacity, false);
        if (rain) emit(p.y, sx + spread * cam.zoom, sy - Math.sin(p.age / .3 * Math.PI) * 3 * cam.zoom, 2.8 * gScale, '·', ...color, opacity, false);
      } else {
        emit(p.y, sx, sy, (rain ? 4.8 + p.layer : snow ? 3 + p.layer * .8 : 2.6 + p.layer * .7) * gScale,
          rain ? (Math.abs(this.state.windX) > 13 ? '╱' : '│') : snow ? (p.layer === 2 ? '✧' : '·') : ash ? (p.layer === 2 ? '*' : '·') : '∙', ...color, opacity, false);
      }
    }
    // Sparse, world-anchored low mist follows the surface and the same wind.
    if (this.state.mist > .12) {
      const b = this._bounds(cam), cell = 170;
      let ribbons = 0;
      const ribbonLimit = quality === 'low' ? 12 : quality === 'balanced' ? 22 : 34;
      for (let y = Math.floor((b.y - b.ry) / cell); y <= Math.ceil((b.y + b.ry) / cell) && ribbons < ribbonLimit; y += step) {
        for (let x = Math.floor((b.x - b.rx) / cell); x <= Math.ceil((b.x + b.rx) / cell); x += step) {
          const h = hash(x, y); if (h < .5) continue;
          const wx = x * cell + Math.sin(this.time * .11 + h * 10) * 30, wy = y * cell + h * 80;
          const z = weatherSurface(this.map, wx, wy).z + 3 + h * 6, sx = toScreenX(wx), sy = toScreenY(wy, z);
          if (!visible(sx, sy, 80)) continue;
          if (ribbons++ >= ribbonLimit) break;
          for (let n = -2; n <= 2; n++) emit(wy, sx + n * 15 * cam.zoom, sy + Math.sin(n + h) * 3 * cam.zoom,
            (9 + h * 7) * gScale, '⌁', .43, .57, .62, this.state.mist * .1 * (1 - Math.abs(n) * .17), false);
        }
      }
    }
    for (const p of this.impacts) if (p.age < .65) {
      const fade = 1 - p.age / .65, color = p.crimson ? [1, .48, .16] : [.68, .87, 1];
      emit(p.y, toScreenX(p.x), toScreenY(p.y, p.z + 1), (9 + fade * 8) * gScale, '✦', ...color, fade, false);
      for (let i = 0; i < 14; i += step) {
        const a = i * 2.399 + p.seed, speed = 16 + hash(i, Math.floor(p.seed)) * 30;
        const x = p.x + Math.cos(a) * speed * p.age, y = p.y + Math.sin(a) * speed * p.age;
        const z = weatherSurface(this.map, x, y).z + Math.max(0, (p.water ? 52 : 33) * p.age - 48 * p.age * p.age);
        emit(y, toScreenX(x), toScreenY(y, z), 3.2 * gScale, p.water ? '·' : '*', ...color, fade * .8, false);
      }
    }
    this._drawBolts(renderer, { cam, toScreenX, toScreenY, gScale, queue }, false);
  }

  _drawBolts(renderer, { cam, toScreenX, toScreenY, gScale = 1, queue }, sky) {
    const visible = (x, y) => x > -28 && x < cam.vw + 28 && y > -28 && y < cam.vh + 28;
    for (const b of this.bolts) {
      const pulse = b.age < .08 ? 1 : b.age < .15 ? .35 : Math.exp(-(b.age - .15) * 15);
      const color = b.crimson ? [1, .47, .25] : [.7, .88, 1];
      for (const seg of b.segments) {
        const ax = toScreenX(seg.a.x), ay = toScreenY(seg.a.y, seg.a.z), bx = toScreenX(seg.b.x), by = toScreenY(seg.b.y, seg.b.z);
        const count = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / Math.max(2.5, 3.6 * cam.zoom)));
        const glyph = Math.abs(bx - ax) < 3 ? '│' : bx > ax ? '╲' : '╱';
        for (let i = 0; i <= count; i++) {
          const t = i / count, z = mix(seg.a.z, seg.b.z, t);
          // The lower arc belongs to the same painter order as its impact.
          // Only the high sky channel may use the post-opaque glow buffer.
          if ((z - b.z > 70) !== sky) continue;
          const sx = mix(ax, bx, t), sy = mix(ay, by, t); if (!visible(sx, sy)) continue;
          const draw = () => renderer.drawGlyph(sx, sy, (seg.fork ? 4.2 : 6.2) * gScale, glyph, ...color, pulse * (seg.fork ? .65 : .98), sky);
          if (!sky && queue) queue.add(mix(seg.a.y, seg.b.y, t), draw); else draw();
        }
      }
    }
  }

  drawSky(renderer, options) { this._drawBolts(renderer, options, true); }

  // Standalone preview adapter. The live world submits scene FX before flushing
  // its painter queue, then draws only the sky channel afterwards.
  draw(renderer, options) {
    this.drawScene(renderer, options);
    this.drawSky(renderer, options);
  }
}
