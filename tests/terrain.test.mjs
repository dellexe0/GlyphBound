import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldSketchMap } from '../src/world/WorldSketchMap.js';
import { TerrainField, bakeTerrainTile, SURFACES, FLORA, terrainVertexShader } from '../src/engine/TerrainField.js';
import { CHARSET } from '../src/engine/PureAsciiEngine.js';

const index = ch => CHARSET.indexOf(ch);
const flatBiome = (biome = 'waterfall_glade', seed = 842109) => ({
  seed, getElevation: () => .22, getTerrainZ: () => 0,
  isOnBridge: () => false, getRoadFactor: () => 0, getBiomeId: () => biome
});
const inspectPlants = data => {
  const glyphs = new Set();
  let count = 0, tall = 0, maxHeight = 0, flowers = 0;
  for (let i = 0; i < data.length; i += 12) {
    if (data[i + 3] !== 1 && data[i + 3] !== 3) continue;
    count++; maxHeight = Math.max(maxHeight, data[i + 7]);
    if (data[i + 7] > 5.3) tall++;
    const ch = CHARSET[data[i + 5]];
    glyphs.add(ch);
    if ('✿❀'.includes(ch)) flowers++;
  }
  return { count, tall, maxHeight, flowers, glyphs };
};
test('surface tiles are deterministic, finite, use atlas glyphs and respect water', () => {
  const map = new WorldSketchMap(842109), tx = Math.floor(map.plungePoolX / 84), ty = 0;
  const a = bakeTerrainTile(map, tx, ty, index);
  assert.deepEqual(a, bakeTerrainTile(map, tx, ty, index));
  let water = 0;
  for (let i = 0; i < a.length; i += 12) {
    assert.ok(Array.from(a.subarray(i, i + 12)).every(Number.isFinite));
    assert.ok(a[i + 5] > 0 && a[i + 5] < CHARSET.length);
    if (a[i + 3] === 2) { water++; assert.equal(a[i + 2], 0); assert.ok(map.isWater(a[i], a[i + 1])); }
  }
  assert.ok(water > 100);
  assert.ok(bakeTerrainTile(map, tx, ty, index, 4).length < a.length / 8);
});
test('stationary views reuse all tiles; travel evicts old GPU resources', () => {
  const map = new WorldSketchMap(842109), field = new TerrainField(map, index);
  const cam = { x: map.spawnPos.x, y: map.spawnPos.y, vw: 1280, vh: 720, zoom: 2.7 };
  field.prepare(cam); const first = field.visible.slice();
  field.prepare(cam); assert.deepEqual(field.visible, first);
  let evicted = 0;
  for (let i = 0; i < 16; i++) field.prepare({ ...cam, x: -2200 + i * 260 }, () => evicted++);
  assert.ok(evicted > 0); assert.ok(field.tiles.size <= 192);
});
test('lush meadows have tall layered tufts, woodland ferns, wetland reeds and flower patches', () => {
  const meadow = inspectPlants(bakeTerrainTile(flatBiome(), 0, 0, index));
  const wood = inspectPlants(bakeTerrainTile(flatBiome('darkwood'), 0, 0, index));
  const mire = inspectPlants(bakeTerrainTile(flatBiome('mire_harbor'), 0, 0, index));
  const bloom = inspectPlants(bakeTerrainTile(flatBiome('blossom_reach'), 0, 0, index));
  const ash = inspectPlants(bakeTerrainTile(flatBiome('ashen_peak'), 0, 0, index));
  assert.ok(meadow.count > 650 && meadow.tall > 220, 'meadows must be substantially denser and taller than the former short lawn');
  assert.ok(meadow.maxHeight > 8 && meadow.glyphs.size >= 7);
  assert.ok(wood.glyphs.has('❦') && wood.glyphs.has('☙'), 'woodland has its own fern/leaf layer');
  assert.ok(mire.glyphs.has('⌇') && mire.glyphs.has('╷') && mire.maxHeight > 9.5, 'marsh has tall reeds');
  assert.ok(bloom.flowers > 35 && bloom.flowers > meadow.flowers * 1.5, 'flower meadow has flowering colonies');
  assert.ok(ash.count < meadow.count / 6 && ash.maxHeight < meadow.maxHeight / 2, 'ash slopes remain visibly sparse');
});
test('every layer stays off water, bridge decks and narrow road shoulders after root jitter', () => {
  const map = {
    ...flatBiome('mire_harbor'),
    getElevation: (x, y) => x < 24.2 + y * .23 ? -.05 : .22,
    getTerrainZ(x, y, elev = this.getElevation(x, y)) { return elev > .015 ? 18 : 0; },
    isOnBridge: (x, y) => x < 48 && y > 30 && y < 39,
    getRoadFactor: (x, y) => Math.abs(y - 58) < 3.05 || Math.abs(x - 68.3) < 2.15 ? 1 : 0
  };
  for (const lod of [1, 2, 4]) {
    const data = bakeTerrainTile(map, 0, 0, index, lod);
    let plants = 0, deck = 0, water = 0;
    for (let i = 0; i < data.length; i += 12) {
      const x = data[i], y = data[i + 1], kind = data[i + 3];
      const base = map.getTerrainZ(x, y);
      if (kind === 2) { water++; assert.ok(!map.isOnBridge(x, y)); continue; }
      if (map.isOnBridge(x, y)) { deck++; assert.equal(kind, 0); assert.equal(data[i + 2], base); }
      if (kind !== 1 && data[i + 2] <= base + .1) continue;
      plants++;
      assert.ok(map.getElevation(x, y) > .015, 'no roots/litter in the water');
      assert.equal(map.isOnBridge(x, y), false, 'no vegetation on a bridge');
      assert.ok(map.getRoadFactor(x, y) <= .32, 'no foliage or stones in a trail');
    }
    assert.ok(plants > 0 && water > 0, `LOD ${lod} exercises both banks and water`);
    if (lod < 4) assert.ok(deck > 0, 'bridge ground remains present');
  }
});
test('all biome layers are finite atlas data with continuous ground and bounded LOD budgets', () => {
  const budgets = new Map([[1, 2400], [2, 450], [4, 80]]);
  for (const [biome, flora] of Object.entries(FLORA)) {
    for (const palette of [flora.blades, flora.undergrowth, flora.litter]) {
      for (const ch of palette) assert.ok(CHARSET.includes(ch), `${biome}: missing ${ch}`);
    }
    for (const seed of [1, 42, 842109]) {
      let previousCount = Infinity;
      for (const [lod, budget] of budgets) {
        const data = bakeTerrainTile(flatBiome(biome, seed), -1, 2, index, lod);
        assert.ok(data.length / 12 <= budget, `${biome}/${lod} exceeds its structural slot budget`);
        assert.ok(data.length / 12 < previousCount);
        previousCount = data.length / 12;
        let ground = 0;
        for (let i = 0; i < data.length; i += 12) {
          assert.ok(data.subarray(i, i + 12).every(Number.isFinite));
          assert.ok(data[i + 5] > 0 && data[i + 5] < CHARSET.length);
          assert.ok(data[i + 7] >= 0 && data[i + 7] < 12);
          assert.ok(data[i + 11] > 0 && data[i + 11] <= 1);
          if (data[i + 3] === 0 && data[i + 2] === 0) ground++;
        }
        assert.equal(ground, Math.ceil(30 / lod) * Math.ceil(20 / lod), `${biome} ground grid`);
      }
    }
  }
  assert.deepEqual(Object.keys(FLORA), Object.keys(SURFACES));
});
test('quality controls baked layers and cache identity while far views discard detail layers', () => {
  const map = flatBiome(), layers = ['low', 'balanced', 'high'].map(quality =>
    bakeTerrainTile(map, 0, 0, index, 1, quality));
  const counts = layers.map(data => inspectPlants(data).count);
  assert.ok(counts[1] > counts[0] * 1.35 && counts[2] > counts[1] * 1.25);
  assert.deepEqual(layers[2], bakeTerrainTile(map, 0, 0, index, 0, 'unknown-quality'));
  assert.deepEqual(bakeTerrainTile(map, 0, 0, index, 4), bakeTerrainTile(map, 0, 0, index, 100));
  assert.ok(bakeTerrainTile(map, 0, 0, index, 4).length < layers[2].length / 12);
  const field = new TerrainField(map, index);
  const cam = { x: 42, y: 42, vw: 200, vh: 120, zoom: 2 };
  field.prepare(cam, () => {}, 'low');
  const lowTiles = field.visible.slice(), lowCount = field.count;
  field.prepare(cam, () => {}, 'high');
  assert.ok(field.count > lowCount * 1.3);
  assert.notEqual(field.visible[0], lowTiles[0]);
  field.prepare(cam, () => {}, 'low');
  assert.deepEqual(field.visible, lowTiles, 'returning to a quality level reuses its uploaded tiles');
  field.prepare({ ...cam, zoom: .6 }, () => {}, 'high');
  assert.ok(field.visible.every(tile => tile.data.length / 12 <= 80));
});
test('wind bends rooted vegetation and rainfall never turns grass tips into splash rings', () => {
  assert.match(terrainVertexShader, /uniform vec2 uWind;/);
  assert.match(terrainVertexShader, /windDirection \* bend/);
  assert.match(terrainVertexShader, /kind != 1\.0 && kind != 3\.0 && impact > \.5/);
  assert.match(terrainVertexShader, /vWorld=world;/, 'surface metadata follows weather displacement');
});
test('waterfall remains north of its pool and the first campfire stays dry across seeds', async () => {
  const { WorldEngine } = await import('../src/world/WorldEngine.js');
  for (const seed of [1, 42, 842109, 917331]) {
    const map = new WorldSketchMap(seed), world = new WorldEngine(map);
    assert.ok(map.waterfallTopY < map.waterfallBaseY && map.waterfallBaseY < map.plungePoolY);
    assert.equal(map.isWater(world.campfires[0].x, world.campfires[0].y), false);
  }
});
