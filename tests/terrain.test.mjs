import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldSketchMap } from '../src/world/WorldSketchMap.js';
import { TerrainField, bakeTerrainTile } from '../src/engine/TerrainField.js';
import { CHARSET } from '../src/engine/PureAsciiEngine.js';

const index = ch => CHARSET.indexOf(ch);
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
test('waterfall remains north of its pool and the first campfire stays dry across seeds', async () => {
  const { WorldEngine } = await import('../src/world/WorldEngine.js');
  for (const seed of [1, 42, 842109, 917331]) {
    const map = new WorldSketchMap(seed), world = new WorldEngine(map);
    assert.ok(map.waterfallTopY < map.waterfallBaseY && map.waterfallBaseY < map.plungePoolY);
    assert.equal(map.isWater(world.campfires[0].x, world.campfires[0].y), false);
  }
});
