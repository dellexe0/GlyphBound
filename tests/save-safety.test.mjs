import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldSketchMap, WORLD_SIZE } from '../src/world/WorldSketchMap.js';
import { WorldEngine } from '../src/world/WorldEngine.js';
import { captureGame, restoreGame, readSave, writeSave } from '../src/rpg/SaveGame.js';

const makeWorld = () => new WorldEngine(new WorldSketchMap(842109));
const readRecord = record => readSave({ getItem: () => JSON.stringify(record) });

test('invalid save containers are rejected before modifying a running game', () => {
  const world = makeWorld(), initialBuild = world.build;
  for (const key of ['build', 'player', 'world']) for (const value of [null, [], 42, 'invalid']) {
    const record = captureGame(world, {}); record[key] = value;
    assert.equal(readRecord(record), null);
    assert.equal(restoreGame(world, record), false);
    assert.equal(world.build, initialBuild);
  }
  const record = captureGame(world, null);
  assert.deepEqual(readRecord(record).campaign, {});
});

test('malformed nested loot and graves are discarded while valid progress survives', () => {
  const original = makeWorld(), record = captureGame(original, {}), item = original.build.backpack[0];
  record.build.archetypeId = '__proto__'; record.build.gold = 431;
  record.build.backpack = [null, { ...item, mods: [] }, { ...item, rgb: [1, null, 1] },
    { ...item, mods: { maxHp: -99999 } }, { ...item, mods: JSON.parse('{"__proto__":123}') }, item];
  record.world.graves = [null, [], { x: 1, y: 2, gold: -2 }, { x: 1e9, y: 0, gold: 8 }, { x: 1, y: 2, gold: 8 }];
  record.world.loot = [null, false, { x: 0, y: 0, item: {} }, { x: 1e9, y: 0, item }, { x: 1, y: 2, item }];
  const restored = makeWorld();
  assert.equal(restoreGame(restored, readRecord(record)), true);
  assert.equal(restored.build.archetypeId, 'knight');
  assert.equal(restored.build.gold, 431);
  assert.deepEqual(restored.build.backpack, [item]);
  assert.deepEqual(restored.graveMarkers, [{ x: 1, y: 2, gold: 8, age: 0 }]);
  assert.deepEqual(restored.lootDrops, [{ x: 1, y: 2, item, age: 0 }]);
  for (const value of Object.values(restored.build.computed)) if (typeof value === 'number') assert.ok(Number.isFinite(value));
});

test('invalid saved checkpoints and positions cannot respawn the hero outside the playable world', () => {
  const original = makeWorld();
  for (const point of [{ x: 1e6, y: 1e6 }, { x: NaN, y: 4 }, { x: WORLD_SIZE, y: 0 }]) {
    const record = captureGame(original, {}); record.player = { ...record.player, ...point }; record.world.lastCampfire = point;
    const restored = makeWorld();
    assert.equal(restoreGame(restored, record), true);
    assert.deepEqual({ x: restored.x, y: restored.y }, restored.worldMap.spawnPos);
    restored.handlePlayerDeath();
    assert.ok(Number.isFinite(restored.x) && Number.isFinite(restored.y));
    assert.ok(Math.abs(restored.x) < WORLD_SIZE * 0.48 && Math.abs(restored.y) < WORLD_SIZE * 0.48);
  }
  const record = captureGame(original, {}), fire = original.campfires[0];
  record.world.lastCampfire = { x: fire.x, y: fire.y };
  const restored = makeWorld(); restoreGame(restored, record); restored.handlePlayerDeath();
  assert.deepEqual({ x: restored.x, y: restored.y }, { x: fire.x, y: fire.y });
});

test('storage access denied by the browser fails safely, including its localStorage getter', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, get() { throw new Error('Storage access denied'); } });
  try { assert.equal(readSave(), null); assert.equal(writeSave(makeWorld(), {}), false); }
  finally {
    if (descriptor) Object.defineProperty(globalThis, 'localStorage', descriptor);
    else delete globalThis.localStorage;
  }
});
