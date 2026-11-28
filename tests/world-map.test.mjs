import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldSketchMap, BRIDGE_HALF_SPAN } from '../src/world/WorldSketchMap.js';
import { Ascii3DBuffer } from '../src/engine/Ascii3DRasterizer.js';
import { buildBridge3D, buildTree3D, buildBoulder3D, buildPillar3D, buildCitadelHorizon3D } from '../src/world/Ascii3DScenery.js';
import { bakeTerrainTile } from '../src/engine/TerrainField.js';
import { CHARSET } from '../src/engine/PureAsciiEngine.js';

test('seeded sanctuaries and every caravan route stay dry and traversable', () => {
  for (const seed of [0, 1, 42, 842109, 917331, ...Array.from({ length: 24 }, (_, i) => i + 2)]) {
    const map = new WorldSketchMap(seed);
    assert.equal(map.isWater(map.spawnPos.x, map.spawnPos.y), false, `spawn seed ${seed}`);
    assert.equal(map.isWater(map.spawnPos.x - 16, map.spawnPos.y + 4), false, `horse seed ${seed}`);
    for (const [index, road] of map.roadSegments.entries()) {
      for (let step = 0; step <= 40; step++) {
        const t = step / 40, x = road[0] + (road[2] - road[0]) * t, y = road[1] + (road[3] - road[1]) * t;
        assert.equal(map.isWater(x, y), false, `wet road ${index}, seed ${seed}, t ${t}`);
        assert.equal(map.isCliffBlocked(x, y), false, `blocked road ${index}, seed ${seed}`);
      }
    }
    for (const p of map.landmarks) assert.equal(map.isWater(p.x, p.y), false, `${p.id}, seed ${seed}`);
  }
});

test('both bridge decks cover their channels and agree with the stone slab heights', () => {
  const boxes = [];
  const record = new Proxy({}, { get: (_, method) => (...args) => {
    if (method === 'addBox') boxes.push(args);
    assert.ok(args.filter(value => typeof value === 'number').every(Number.isFinite));
  } });
  buildBridge3D(record);
  for (const seed of [1, 42, 842109, 917331]) {
    const map = new WorldSketchMap(seed);
    for (const bridge of [map.bridgePos, map.bridgeNorthPos]) {
      for (const slab of boxes.filter(args => args[1] === 0 && args[3] === 5.5 && args[4] === 22)) {
        const [x, , z, , , halfHeight] = slab;
        assert.equal(map.isWater(bridge.x + x, bridge.y), false);
        assert.ok(Math.abs(map.getWalkZ(bridge.x + x, bridge.y) - (z + halfHeight)) < 1e-8);
      }
      assert.equal(map.isOnBridge(bridge.x + BRIDGE_HALF_SPAN, bridge.y), true);
      assert.equal(map.isOnBridge(bridge.x, bridge.y + 23), false);
    }
  }
});

test('geography and its cartographic landmarks are deterministic', () => {
  const a = new WorldSketchMap(842109), b = new WorldSketchMap(842109), c = new WorldSketchMap(917331);
  assert.deepEqual(a.landmarks, b.landmarks); assert.deepEqual(a.roadSegments, b.roadSegments);
  assert.notDeepEqual(a.landmarks, c.landmarks);
  for (let y = -3200; y <= 3200; y += 340) for (let x = -3200; x <= 3200; x += 340) {
    assert.equal(a.getElevation(x, y), b.getElevation(x, y));
    assert.ok(Number.isFinite(a.getTerrainZ(x, y)));
  }
});

test('new scenery rasterizes finite occupied surfaces in its actual render bounds', () => {
  const cases = [
    ['bridge', 204, 90, buf => buildBridge3D(buf)],
    ['citadel', 220, 250, buf => buildCitadelHorizon3D(buf, 0)],
    ...['pine', 'willow', 'oak', 'autumn', 'dead'].map(kind => [kind, 100, 128, buf => buildTree3D(buf, { kind, x: 10, y: 20, scale: 1.2 }, 0)]),
    ['rock', 80, 100, buf => buildBoulder3D(buf, 19, 20, true, false)],
    ...['bastion', 'crypt', 'wyrm'].map(kind => [kind, 28, 72, buf => buildPillar3D(buf, kind)])
  ];
  for (const [name, width, height, build] of cases) {
    const buf = new Ascii3DBuffer(96, 80, width, height); build(buf);
    let occupied = 0;
    for (let i = 0; i < buf.len; i++) {
      if (buf.depth[i] >= 1e8) continue;
      occupied++;
      for (const channel of ['depth', 'wx', 'wy', 'wz', 'ar', 'ag', 'ab']) assert.ok(Number.isFinite(buf[channel][i]), `${name}/${channel}`);
    }
    assert.ok(occupied > 25, `${name} must not be an empty or tiny model`);
  }
});

test('biomes have distinct ground, meaningful sparse vegetation, and bounded tile budgets', () => {
  const biomes = ['waterfall_glade', 'darkwood', 'elderwood_ridge', 'spider_hollow', 'mire_harbor',
    'crimson_crag', 'sunken_bastion', 'sunken_crypt', 'high_ground', 'ashen_peak', 'pale_citadel', 'obelisk_sanctum'];
  const groundColors = new Set(), populations = {};
  for (const biome of biomes) {
    const map = {
      seed: 842109, getElevation: () => 0.22, getTerrainZ: () => 0,
      isOnBridge: () => false, getRoadFactor: () => 0, getBiomeId: () => biome
    };
    const data = bakeTerrainTile(map, 0, 0, ch => CHARSET.indexOf(ch));
    let plants = 0, ground = 0;
    for (let i = 0; i < data.length; i += 12) {
      assert.ok(data.subarray(i, i + 12).every(Number.isFinite));
      assert.ok(data[i + 5] > 0 && data[i + 5] < CHARSET.length, `${biome} glyph`);
      if (data[i + 3] === 1) { plants++; assert.ok(data[i + 7] <= 5, `${biome} grass height`); }
      else if (data[i + 2] === 0) ground++;
    }
    assert.equal(ground, 600, `${biome} has continuous ground samples`);
    assert.ok(data.length / 12 < 1200, `${biome} must stay below two instances per cell`);
    const lod = bakeTerrainTile(map, 0, 0, ch => CHARSET.indexOf(ch), 4);
    assert.ok(lod.length < data.length / 8, `${biome} LOD reduces work`);
    populations[biome] = plants;
    groundColors.add(Array.from(data.subarray(8, 11)).map(x => x.toFixed(4)).join(','));
    assert.deepEqual(data, bakeTerrainTile(map, 0, 0, ch => CHARSET.indexOf(ch)));
  }
  assert.equal(groundColors.size, biomes.length, 'every region needs its own visible floor palette');
  assert.ok(populations.waterfall_glade > populations.darkwood);
  assert.ok(populations.darkwood > populations.sunken_crypt * 2);
  assert.ok(populations.pale_citadel < 80 && populations.ashen_peak < 90);
});
