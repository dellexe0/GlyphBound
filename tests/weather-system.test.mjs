import test from 'node:test';
import assert from 'node:assert/strict';
import { WeatherSystem, weatherSurface, createLightningStrike, WEATHER_LIMITS, WEATHER_CLIMATES } from '../src/world/WeatherSystem.js';
import { WorldSketchMap, createRng, WORLD_SIZE } from '../src/world/WorldSketchMap.js';
import { WorldEngine } from '../src/world/WorldEngine.js';
import { CHARSET } from '../src/engine/GlyphPalette.js';
import { WORLD_TILT_Y, LIFT_Z } from '../src/engine/Ascii3DRasterizer.js';
import { WorldRenderQueue } from '../src/engine/WorldRenderQueue.js';

function mapFor(biome = 'waterfall_glade') {
  return { seed: 842109, spawnPos: { x: 0, y: 0 }, biome,
    getBiomeId() { return this.biome; }, getSurfaceBiomeId() { return this.biome; },
    getTerrainZ: (x, y) => 18 + x * .02 + y * .01, getWalkZ(x, y) { return this.getTerrainZ(x, y); },
    isWater: () => false, isOnBridge: () => false };
}
const advance = (w, seconds, anchor = {}) => { for (let i = 0; i < seconds * 10; i++) w.update(.1, anchor); };
const camera = { x: 200, y: 100, zoom: 1.38, vw: 1280, vh: 720 };
function record(w, cam = camera, ground = false, quality = 'high') {
  const calls = [];
  const renderer = { drawGlyph(...args) { calls.push(args); } };
  const options = { cam, gScale: cam.zoom, quality,
    toScreenX: x => (x - cam.x) * cam.zoom + cam.vw * .5,
    toScreenY: (y, z = 0) => ((y - cam.y) * WORLD_TILT_Y - z * LIFT_Z) * cam.zoom + cam.vh * .5 };
  if (ground) w.drawGround(renderer, options); else w.draw(renderer, options);
  return { calls, options };
}

test('climates distinguish snowfall, rain, ash and sand without hard biome transitions', () => {
  const map = mapFor(), w = new WeatherSystem(map);
  w.setMode('storm'); advance(w, 28);
  assert.ok(w.state.rain > .4 && w.state.snow === 0);
  const before = { ...w.state, fog: w.state.fog.slice(), sunColor: w.state.sunColor.slice() };
  map.biome = 'frost_march'; w.update(.1);
  assert.ok(w.state.rain > before.rain - .03, 'rain vanished at a biome boundary');
  advance(w, 26);
  assert.ok(w.state.snow > .5 && w.state.rain < .12);
  assert.ok(w.atmosphere().cold > .95);
  map.biome = 'ashen_peak'; w.setMode('storm'); advance(w, 26);
  assert.ok(w.state.ash > .5 && w.state.snow < .04 && w.atmosphere().heat > .95);
  map.biome = 'amber_dunes'; w.setMode('storm'); advance(w, 26);
  assert.ok(w.state.dust > .5 && w.state.rain < .05);
});

test('fronts evolve deterministically in time while manual presets choose the starting front', () => {
  const a = new WeatherSystem(mapFor()), b = new WeatherSystem(mapFor());
  for (const w of [a, b]) { w.setMode('ashstorm'); advance(w, 25); }
  assert.ok(a.state.ash > .6 && a.state.thunder > .85);
  assert.deepEqual(a.state, b.state);
  const duration = a.frontDuration;
  advance(a, 60); advance(b, 60);
  assert.ok(a.frontIndex >= 1 && a.time > duration);
  assert.deepEqual(a.state, b.state);
  a.setMode('clear'); advance(a, 28);
  assert.ok(a.state.thunder < .01 && a.state.ash < .01 && a.state.rain < .04);
  a.setMode('storm'); advance(a, 24);
  assert.ok(a.state.rain > .4 && a.state.thunder > .75);
  assert.equal(a.setMode('invalid'), 'clear');
});

test('biome shadow strength blends with the rest of the atmosphere', () => {
  const map = mapFor('darkwood'), w = new WeatherSystem(map);
  const original = w.atmosphere().shadowStrength;
  assert.equal(original, .83);
  map.biome = 'ashen_peak'; w.update(.1);
  const crossing = w.atmosphere().shadowStrength;
  assert.ok(crossing < original && crossing > .82, 'shadow strength jumped to the new biome preset');
  advance(w, 30);
  assert.ok(Math.abs(w.atmosphere().shadowStrength - .78) < .001);
});

test('lightning branches terminate at exact world surface XYZ including decks and water', () => {
  const land = mapFor();
  const bridge = { ...land, isOnBridge: () => true, isWater: () => true, getTerrainZ: () => 0, getWalkZ: () => 29 };
  const water = { ...land, isWater: () => true, getTerrainZ: () => 0, getWalkZ: () => 400 };
  for (const [map, z, wet] of [[land, 25, false], [bridge, 29, false], [water, 0, true]]) {
    const { bolt, impact } = createLightningStrike(map, 300, 100, createRng(31));
    const trunk = bolt.segments.filter(s => !s.fork);
    assert.deepEqual(trunk.at(-1).b, { x: 300, y: 100, z });
    assert.equal(impact.z, z); assert.equal(impact.water, wet);
    assert.ok(bolt.segments.some(s => s.fork));
    for (const s of bolt.segments) {
      assert.ok(Object.values(s.a).every(Number.isFinite) && Object.values(s.b).every(Number.isFinite));
      assert.ok(s.b.z >= impact.z);
    }
  }
  assert.equal(weatherSurface(bridge, 1, 1).bridge, true);
});

test('moving and zooming the camera reprojects a fixed strike instead of moving its world origin', () => {
  const w = new WeatherSystem(mapFor()); w.strike(240, 180);
  w.state.mist = 0;
  const snapshot = structuredClone(w.bolts);
  const a = record(w, { ...camera, vh: 1800 }), shifted = { ...camera, vh: 1800, x: camera.x + 47, y: camera.y - 28 };
  const b = record(w, shifted);
  assert.ok(a.calls.length > 80); assert.equal(a.calls.length, b.calls.length);
  for (let i = 0; i < a.calls.length; i++) {
    assert.ok(Math.abs(b.calls[i][0] - a.calls[i][0] + 47 * camera.zoom) < 1e-8);
    assert.ok(Math.abs(b.calls[i][1] - a.calls[i][1] - 28 * WORLD_TILT_Y * camera.zoom) < 1e-8);
  }
  assert.deepEqual(w.bolts, snapshot);
  const zoomed = { ...camera, zoom: .75 }, r = record(w, zoomed);
  const star = r.calls.find(c => c[3] === '✦');
  assert.ok(star);
  assert.equal(star[0], r.options.toScreenX(240));
  assert.equal(star[1], r.options.toScreenY(180, w.impacts[0].z + 1));
});

test('falling precipitation stays in world space and splashes at its sampled terrain elevation', () => {
  const w = new WeatherSystem(mapFor()); w.setMode('storm'); advance(w, 20, { camera });
  const p = w.particles.find(p => p.active && !p.splash && p.kind === 'rain'); assert.ok(p);
  const x = p.x, y = p.y;
  w.update(.01, { x: 100, y: 100, camera });
  assert.ok(Math.abs(p.x - x) < 1 && Math.abs(p.y - y) < 1, 'precipitation followed the player');
  p.z = p.groundZ + .1; w.update(.01, { camera });
  assert.equal(p.splash, true); assert.equal(p.z, p.groundZ);
  const base = { ...camera, x: p.x, y: p.y };
  const { calls, options } = record(w, base);
  assert.ok(calls.some(c => Math.abs(c[1] - options.toScreenY(p.y, p.z)) < 1e-8));
});

test('precipitation rechecks exact height and water classification across subunit bridge and shore edges', () => {
  for (const direction of [-1, 1]) {
    const map = mapFor();
    map.isOnBridge = x => x >= 0;
    map.isWater = x => x < 0;
    map.getTerrainZ = () => 0;
    map.getWalkZ = x => x >= 0 ? 28 : 0;
    const w = new WeatherSystem(map);
    w.setMode('storm'); w.state.rain = 1;
    w.state.windX = direction * 20; w.state.windY = 0;
    const x = -direction * .01, surface = weatherSurface(map, x, 100), p = w.particles[0];
    Object.assign(p, { active: true, kind: 'rain', x, y: 100, z: 27.9,
      groundX: x, groundY: 100, groundZ: surface.z, water: surface.water,
      speed: 1, age: 0, life: 30, splash: false });
    w.update(.01);
    assert.ok(Math.abs(p.x - x) < 1, 'test crossed more than the old cache distance');
    assert.equal(p.groundZ, direction > 0 ? 28 : 0);
    assert.equal(p.water, direction < 0);
    assert.equal(p.splash, direction > 0, 'a drop used the previous side of the bridge for collision');
    if (direction > 0) assert.equal(p.z, 28);
    else { p.z = .001; w.update(.01); assert.equal(p.z, 0); assert.equal(p.splash, true); }
  }
});

test('splashes, low particles and impact light glyphs wait for world painter order behind foreground actors', () => {
  const w = new WeatherSystem(mapFor()), calls = [], queue = new WorldRenderQueue();
  w.state.mist = 0; w.state.rain = .8; w.state.ash = .8;
  Object.assign(w.particles[0], { active: true, kind: 'rain', x: 200, y: 80, z: 22, splash: true, age: .1 });
  Object.assign(w.particles[1], { active: true, kind: 'ash', x: 205, y: 85, z: 26, splash: false, age: .1 });
  w.strike(200, 80); w.impacts[0].age = .2;
  const renderer = { drawGlyph(...args) { calls.push(args); } };
  const options = { ...record(new WeatherSystem(mapFor())).options, queue };
  queue.add(110, () => renderer.drawGlyph(200, 100, 30, '#', 0, .5, 0, 1, false));
  queue.add(30, () => renderer.drawGlyph(200, 100, 10, 'A', 1, 1, 1, 1, false));
  w.drawGround(renderer, options); w.drawScene(renderer, options);
  assert.equal(calls.length, 0, 'scene weather emitted before the queue flushed');
  assert.ok(queue.items.length > 30 && queue.items.every(item => Number.isFinite(item.y)));
  queue.flush(renderer);
  assert.equal(calls[0][3], 'A'); assert.equal(calls.at(-1)[3], '#', 'foreground canopy failed to cover the weather');
  assert.ok(calls.some(c => c[3] === '✦') && calls.some(c => c[3] === '∷'));
  assert.ok(calls.some(c => c[3] === '│' || c[3] === '╲' || c[3] === '╱'), 'lower bolt bypassed the world queue');
  assert.ok(calls.every(c => c[8] === false), 'a queued low effect entered the post-opaque additive buffer');
  const count = calls.length; queue.flush(renderer); assert.equal(calls.length, count, 'queue emitted weather twice');
  w.drawSky(renderer, options);
  assert.ok(calls.length > count && calls.slice(count).every(c => c[8] === true));
});

test('low mist is queued at finite world depths and never drawn as a screen overlay', () => {
  const w = new WeatherSystem(mapFor('mire_harbor')), queue = new WorldRenderQueue(), calls = [];
  w.state.mist = 1;
  const options = { ...record(new WeatherSystem(mapFor())).options, queue };
  const renderer = { drawGlyph(...args) { calls.push(args); } };
  w.drawScene(renderer, options);
  assert.equal(calls.length, 0); assert.ok(queue.items.length > 10);
  assert.ok(queue.items.every(item => Number.isFinite(item.y)));
  queue.flush(renderer);
  assert.ok(calls.every(c => c[3] === '⌁' && c[8] === false));
});

test('water impacts create surface ripples, land leaves finite scorch, decks never create water splashes', () => {
  for (const type of ['land', 'water', 'bridge']) {
    const map = mapFor();
    if (type !== 'land') map.isWater = () => true;
    if (type === 'bridge') map.isOnBridge = () => true;
    const w = new WeatherSystem(map); w.strike(200, 100); w.impacts[0].age = .3;
    const { calls } = record(w, camera, true);
    assert.ok(calls.length > 10);
    assert.equal(calls.some(c => c[3] === '~'), type === 'water');
    assert.equal(calls.some(c => c[3] === '∷'), type === 'land');
    const lights = w.getLights(x => x, (y, z) => y - z, 1);
    assert.equal(lights.length, 1); assert.equal(lights[0].y, 100 - w.impacts[0].z);
    assert.ok(lights[0].strength > 0 && lights[0].strength < 1.4);
    w.setMode('clear'); advance(w, 12);
    assert.equal(w.bolts.length, 0); assert.equal(w.impacts.length, 0); assert.equal(w.getLights(x => x, y => y, 1).length, 0);
  }
});

test('weather effects remain bounded, expire while clearing, and never mutate map gameplay state', () => {
  const map = mapFor(), w = new WeatherSystem(map), savedMap = { ...map };
  for (let i = 0; i < 90; i++) w.strike(100, i);
  assert.equal(w.bolts.length, WEATHER_LIMITS.bolts); assert.equal(w.impacts.length, WEATHER_LIMITS.impacts);
  assert.equal(w.strike(NaN, 0), null);
  w.strike(WORLD_SIZE * 2, -WORLD_SIZE * 2);
  assert.ok(Math.abs(w.impacts.at(-1).x) < WORLD_SIZE / 2 && Math.abs(w.impacts.at(-1).y) < WORLD_SIZE / 2);
  w.update(60);
  assert.equal(w.bolts.length, 0); assert.equal(w.impacts.length, 0);
  assert.equal(w.particles.length, WEATHER_LIMITS.particles); assert.deepEqual(map, savedMap);
  for (const value of [NaN, Infinity, -1, 0]) w.update(value);
  assert.ok(Object.values(w.state).flat().every(Number.isFinite));
});

test('every climate renders finite atlas glyphs with a strict quality budget, even when zoomed out', () => {
  for (const biome of Object.keys(WEATHER_CLIMATES)) {
    const w = new WeatherSystem(mapFor(biome)); w.setMode('storm'); advance(w, 20, { camera }); w.strike(200, 100);
    const { calls } = record(w, { ...camera, zoom: .25 });
    assert.ok(calls.length > 20 && calls.length < 900, `${biome}: ${calls.length}`);
    for (const c of calls) {
      assert.ok(c.slice(0, 3).every(Number.isFinite) && c.slice(4, 8).every(Number.isFinite));
      assert.ok(c[7] >= 0 && c[7] <= 1); assert.ok(CHARSET.includes(c[3]), c[3]);
    }
    const low = record(w, { ...camera, zoom: .25 }, false, 'low');
    assert.ok(low.calls.length <= calls.length);
  }
});

test('underground atmospheres and effects remain weather-free for all manual inputs', () => {
  const map = mapFor('darkwood'); map.isDungeon = true;
  const w = new WeatherSystem(map);
  for (const mode of ['clear', 'storm', 'ashstorm']) {
    w.setMode(mode); advance(w, 30);
    for (const key of ['rain', 'snow', 'ash', 'dust', 'mist', 'thunder']) assert.equal(w.state[key], 0);
    assert.equal(w.atmosphere().biome, 'archive'); assert.equal(w.atmosphere().sun, 0);
    assert.equal(w.strike(0, 0), null); assert.equal(record(w).calls.length, 0);
  }
});

test('WorldEngine weather uses its own RNG, preserves manual toggles, and feeds the renderer actual local rain', () => {
  const a = new WorldEngine(new WorldSketchMap(842109)), b = new WorldEngine(new WorldSketchMap(842109));
  a.setWeatherMode('storm'); advance(a.weatherSystem, 20, { x: a.x, y: a.y });
  assert.equal(a.rng(), b.rng(), 'cosmetic weather consumed the gameplay RNG');
  assert.equal(a.weatherMode, 'storm'); assert.match(a.toggleRainStorm(), /ASH/); assert.equal(a.weatherMode, 'ashstorm');
  a.setWeatherMode('clear'); assert.equal(a.weatherMode, 'clear');
  let atmosphere, rain, lights;
  const renderer = { beginFrame() {}, drawGlyph() {}, drawText() {}, setTerrain(_map, _cam, _time, hero) { rain = hero.rain; },
    setAtmosphere(value) { atmosphere = value; }, setLights(value) { lights = value; } };
  a.weatherSystem.strike(a.x + 70, a.y);
  a.render(renderer, { ...camera, x: a.x, y: a.y }, 20);
  assert.equal(rain, a.weatherSystem.state.rain); assert.equal(atmosphere.rain, rain);
  assert.ok(Array.isArray(atmosphere.fog) && lights.some(l => l.color[2] === 1));
});
