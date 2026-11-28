import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldSketchMap, WORLD_SIZE } from '../src/world/WorldSketchMap.js';
import { CREATURE_CATALOG } from '../src/entities/ModelCatalog.js';
import { generateEncounters, canSpawnAt, canRespawnEnemy, speciesFitsBiome, SPAWN_RULES } from '../src/world/EncounterDirector.js';

const create = (seed = 842109, options = {}) => {
  const map = new WorldSketchMap(seed);
  const campfires = [{ x: map.spawnPos.x + 12, y: map.spawnPos.y + 8 }, ...(map.settlements || []).slice(1).map(s => ({ x: s.x + 15, y: s.y - 20 }))];
  return { map, options: { campfires, ...options } };
};

test('seeded encounters contain every species and retain native biomes, finite stats and a bounded population', () => {
  for (const seed of [1, 42, 842109, 917331]) {
    const { map, options } = create(seed);
    const mobs = generateEncounters(map, CREATURE_CATALOG, options);
    assert.deepEqual(mobs, generateEncounters(map, CREATURE_CATALOG, options));
    assert.ok(mobs.length >= 200 && mobs.length <= 260, `${seed}: ${mobs.length}`);
    const kinds = new Set(mobs.map(m => m.kind));
    for (const kind of Object.keys(CREATURE_CATALOG)) assert.ok(kinds.has(kind), `${seed}: ${kind} missing`);
    for (const m of mobs) {
      assert.ok(canSpawnAt(map, m.x, m.y, options), `${seed}: unsafe ${m.kind} ${m.x},${m.y}`);
      assert.ok(speciesFitsBiome(CREATURE_CATALOG[m.kind], map.getBiomeId(m.x, m.y)), `${seed}: ${m.kind} in ${map.getBiomeId(m.x, m.y)}`);
      assert.ok(m.level >= 1 && m.level <= 25); assert.ok(m.homeRadius >= 100 && m.respawnDelay >= 40);
      assert.ok([m.x, m.y, m.level, m.routeDistance, m.homeRadius, m.respawnDelay].every(Number.isFinite));
      assert.ok(Math.abs(m.x) < WORLD_SIZE / 2 && Math.abs(m.y) < WORLD_SIZE / 2);
    }
  }
});

test('encounters form separated packs rather than single evenly scattered monsters', () => {
  const { map, options } = create(), mobs = generateEncounters(map, CREATURE_CATALOG, options);
  const groups = Map.groupBy(mobs, m => m.encounterId);
  assert.ok([...groups.values()].every(g => g.length <= 4));
  assert.ok([...groups.values()].filter(g => g.length >= 2).flat().length > mobs.length * .72);
  for (const group of groups.values()) for (const mob of group) assert.ok(Math.hypot(group[0].x - mob.x, group[0].y - mob.y) < 120);
  for (let i = 0; i < mobs.length; i++) for (let j = i + 1; j < mobs.length; j++) {
    assert.ok(Math.hypot(mobs[i].x - mobs[j].x, mobs[i].y - mobs[j].y) >= SPAWN_RULES.memberSpacing - 1e-6);
  }
});

test('safe starts, campfires, portals, roads, bridges, settlements, arenas and colliders stay clear', () => {
  const { map, options } = create();
  const original = generateEncounters(map, CREATURE_CATALOG, options);
  const colliders = original.slice(0, 18).map(m => ({ x: m.x, y: m.y, r: 29 }));
  const withColliders = { ...options, colliders }, mobs = generateEncounters(map, CREATURE_CATALOG, withColliders);
  assert.ok(mobs.length >= 200);
  for (const m of mobs) {
    assert.ok(canSpawnAt(map, m.x, m.y, withColliders));
    assert.ok(map.getRoadDistance(m.x, m.y) >= SPAWN_RULES.road);
    for (const c of colliders) assert.ok(Math.hypot(c.x - m.x, c.y - m.y) >= c.r + 20);
    for (const f of options.campfires) assert.ok(Math.hypot(f.x - m.x, f.y - m.y) >= SPAWN_RULES.campfire);
  }
  const denied = [map.spawnPos, map.bridgePos, map.citadelPos, options.campfires[0], { x: NaN, y: 0 }, { x: WORLD_SIZE, y: 0 }];
  for (const p of denied) assert.equal(canSpawnAt(map, p.x, p.y, withColliders), false);
});

test('starter encounters remain low level without elites and expanded frontiers receive their own populations', () => {
  const { map, options } = create(), mobs = generateEncounters(map, CREATURE_CATALOG, options);
  const starter = mobs.filter(m => Math.hypot(m.x - map.spawnPos.x, m.y - map.spawnPos.y) < 1300);
  assert.ok(starter.length >= 5);
  assert.ok(starter.every(m => m.level <= 3 && !m.isElite));
  for (const region of map.frontierRegions || []) {
    assert.ok(mobs.filter(m => m.zoneId === region.id).length >= 8, region.id + ' empty');
  }
  assert.ok(mobs.filter(m => Math.abs(m.x) > 4400 || Math.abs(m.y) > 4400).length > 40, 'new territory remains empty');
});

test('respawns wait for player, peers, knights and the camera to leave the camp', () => {
  const { map, options } = create(), mob = generateEncounters(map, CREATURE_CATALOG, options)[0];
  const enemy = { ...mob, homeX: mob.x, homeY: mob.y };
  assert.equal(canRespawnEnemy(map, enemy, options), true);
  assert.equal(canRespawnEnemy(map, enemy, { ...options, player: { x: mob.x + 250, y: mob.y } }), false);
  assert.equal(canRespawnEnemy(map, enemy, { ...options, peers: [{ x: mob.x, y: mob.y + 400 }] }), false);
  assert.equal(canRespawnEnemy(map, enemy, { ...options, adventurers: [{ x: mob.x + 120, y: mob.y }] }), false);
  assert.equal(canRespawnEnemy(map, enemy, { ...options, camera: { x: mob.x + 600, y: mob.y, vw: 1440, vh: 900, zoom: .9 } }), false);
  assert.equal(canRespawnEnemy(map, enemy, { ...options, visibleBounds: { minX: mob.x - 1, maxX: mob.x + 1, minY: mob.y - 1, maxY: mob.y + 1 } }), false);
  assert.equal(canRespawnEnemy(map, enemy, { ...options, player: { x: mob.x + 1000, y: mob.y }, adventurers: [{ x: mob.x - 500, y: mob.y }] }), true);
});

test('small caps and dungeons do not produce excess or accidental surface encounters', () => {
  const { map, options } = create();
  assert.equal(generateEncounters(map, CREATURE_CATALOG, { ...options, maxMobs: 0 }).length, 0);
  assert.equal(generateEncounters(map, CREATURE_CATALOG, { ...options, maxMobs: 37 }).length, 37);
  map.isDungeon = true;
  assert.deepEqual(generateEncounters(map, CREATURE_CATALOG, options), []);
});

test('guardians may return to their reserved arena while their players are far away', () => {
  const { map, options } = create();
  const boss = { ...map.citadelPos, homeX: map.citadelPos.x, homeY: map.citadelPos.y, isBoss: true };
  assert.equal(canSpawnAt(map, boss.x, boss.y, options), false);
  assert.equal(canRespawnEnemy(map, boss, options), true);
  assert.equal(canRespawnEnemy(map, boss, { ...options, player: { x: boss.x + 200, y: boss.y } }), false);
});
