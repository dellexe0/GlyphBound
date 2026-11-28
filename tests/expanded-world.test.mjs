import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldSketchMap, WORLD_SIZE, HALF_WORLD } from '../src/world/WorldSketchMap.js';
import { atlasToWorld, worldToAtlas, WorldAtlas } from '../src/ui/WorldAtlas.js';

test('frontiers add substantial explorable land beyond the old border, not empty ocean', () => {
  assert.ok(WORLD_SIZE >= 14400);
  const map = new WorldSketchMap(842109);
  assert.equal(map.frontierRegions.length, 6);
  assert.equal(map.landmarks.length, 23);
  let newDryCells = 0;
  for (let y = -HALF_WORLD + 100; y < HALF_WORLD; y += 140) for (let x = -HALF_WORLD + 100; x < HALF_WORLD; x += 140) {
    if ((Math.abs(x) > 4400 || Math.abs(y) > 4400) && !map.isWater(x, y) && !map.isCliffBlocked(x, y)) newDryCells++;
  }
  assert.ok(newDryCells > 900, `only ${newDryCells} traversable sample cells outside the former world`);
  for (const region of map.frontierRegions) {
    assert.ok(Math.abs(region.x) > 4400 || Math.abs(region.y) > 4400, region.id);
    assert.equal(map.getSurfaceBiomeId(region.x, region.y), region.id);
    assert.equal(map.getBiomeId(region.x, region.y), region.biome);
    assert.equal(map.getBiomeName(region.x, region.y), region.name);
    assert.equal(map.isWater(region.x, region.y), false, region.id);
  }
});

test('frontier roads and expedition camps remain connected, dry and within the playable border', () => {
  for (const seed of [0, 1, 42, 842109, 917331, ...Array.from({ length: 24 }, (_, i) => 1337 + i * 97)]) {
    const map = new WorldSketchMap(seed);
    for (const s of map.roadSegments) {
      const count = Math.max(1, Math.ceil(Math.hypot(s[2] - s[0], s[3] - s[1]) / 18));
      for (let i = 0; i <= count; i++) {
        const x = s[0] + (s[2] - s[0]) * i / count, y = s[1] + (s[3] - s[1]) * i / count;
        assert.ok(Math.abs(x) < WORLD_SIZE * .48 && Math.abs(y) < WORLD_SIZE * .48);
        assert.equal(map.isWater(x, y), false, `water on frontier road for ${seed} at ${x},${y}`);
        assert.equal(map.isCliffBlocked(x, y), false, `cliff on frontier road for ${seed}`);
      }
    }
    assert.equal(map.settlements.length, 4);
    for (const camp of map.settlements) {
      assert.equal(map.isWater(camp.x, camp.y), false, camp.id);
      assert.equal(map.isCliffBlocked(camp.x, camp.y), false, camp.id);
      assert.ok(map.getRoadDistance(camp.x, camp.y) < 10, camp.id);
      for (const dx of [-35, 0, 35]) for (const dy of [-35, 0, 35]) assert.equal(map.isWater(camp.x + dx, camp.y + dy), false, `${camp.id} rest area`);
    }
  }
});

test('encounter zones describe progressive habitats across old and new regions', () => {
  const map = new WorldSketchMap(842109), ids = new Set();
  assert.equal(map.encounterZones.length, 17);
  for (const z of map.encounterZones) {
    assert.ok(!ids.has(z.id)); ids.add(z.id);
    for (const field of ['x', 'y', 'radius', 'level', 'population']) assert.ok(Number.isFinite(z[field]), z.id + '/' + field);
    assert.ok(z.radius >= 250 && z.radius <= 700);
    assert.ok(z.level >= 1 && z.level <= 25);
    assert.ok(z.population > 0 && z.population <= 30);
  }
  for (const r of map.frontierRegions) {
    const z = map.encounterZones.find(z => z.id === r.id);
    assert.ok(z); assert.equal(z.biome, r.biome); assert.equal(z.level, r.level);
  }
  assert.equal(map.encounterZones[0].level, 1);
});

test('reflection water cache samples far frontiers with the expanded world bounds', () => {
  const map = new WorldSketchMap(842109);
  for (let y = -6500; y < 6500; y += 437) for (let x = -6500; x < 6500; x += 419) {
    const sx = Math.floor((x + HALF_WORLD) / 4) * 4 - HALF_WORLD + 2, sy = Math.floor((y + HALF_WORLD) / 4) * 4 - HALF_WORLD + 2;
    if (Math.abs(map.getElevation(sx, sy) - .015) > .18) assert.equal(map.isRenderWater(x, y), map.isWater(x, y), `${x},${y}`);
  }
  assert.equal(map._renderWater.length, (WORLD_SIZE / 4 + 1) ** 2);
});

test('atlas selection remains accurate after zoom and pan; frontier names do not depend on list order', () => {
  const center = { x: 4000, y: -4200 }, extent = WORLD_SIZE, zoom = 3;
  const projected = worldToAtlas(5200, -5600, extent, zoom, center);
  assert.equal(projected.u, .75);
  assert.ok(Math.abs(projected.v - (0.5 - 1400 / 4800)) < 1e-12);
  assert.deepEqual(atlasToWorld(projected.u, projected.v, extent, zoom, center), { x: 5200, y: -5600 });
  assert.equal(WorldAtlas.prototype.name({ id: 'citadel', name: 'CITADEL' }, true), 'Бледная цитадель');
  assert.equal(WorldAtlas.prototype.name({ id: 'new', name: 'NEW', nameRu: 'Новое место' }, true), 'Новое место');
  assert.equal(WorldAtlas.prototype.name({ id: 'future', name: 'Future region' }, true), 'Future region');
});
