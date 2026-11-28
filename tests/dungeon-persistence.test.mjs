import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldSketchMap } from '../src/world/WorldSketchMap.js';
import { WorldEngine } from '../src/world/WorldEngine.js';
import { ArchiveDungeon } from '../src/world/ArchiveDungeon.js';
import { Campaign, QUESTS } from '../src/rpg/Campaign.js';
import { readSave, restoreGame, writeSave } from '../src/rpg/SaveGame.js';

const makeWorld = (seed = 842109) => new WorldEngine(new WorldSketchMap(seed));
const clone = value => structuredClone(value);

function populatedArchive() {
  const surface = makeWorld(), dungeon = new ArchiveDungeon();
  const entrance = dungeon.entrance(surface);
  surface.x = entrance.x; surface.y = entrance.y;
  surface.kills = 2; surface.loreDiscovered = 1;
  surface.lastCampfire = { ...surface.campfires[0] };
  surface.graveMarkers = [{ x: surface.x - 120, y: surface.y, gold: 20, age: 0 }];
  const oldItem = { ...clone(surface.build.backpack[0]), id: 'surface_drop' };
  const archiveItem = { ...clone(surface.build.backpack[0]), id: 'archive_drop' };
  surface.lootDrops = [{ x: surface.x - 120, y: surface.y, item: oldItem, age: 0 }];
  const arena = dungeon.enter(surface);
  arena.kills = 4; arena.loreDiscovered = 2;
  arena.build.gold = 500;
  arena.handlePlayerDeath();
  arena.stamina = 42; arena.flasks = 1;
  arena.lootDrops = [{ x: 0, y: -60, item: archiveItem, age: 0 }];
  arena.defeatedBosses.add('archive_3_0');
  return { surface, dungeon, arena, archiveItem };
}

test('saving inside the archive preserves kills, gold, graves and drops without mutating the surface', () => {
  const { surface, dungeon, arena, archiveItem } = populatedArchive();
  const originalGraves = clone(surface.graveMarkers), originalLoot = clone(surface.lootDrops);
  const campaign = new Campaign({ rested: true, completed: ['hearth'] });
  let stored = null;
  const storage = { getItem: () => stored, setItem: (key, value) => { stored = value; } };
  for (let save = 0; save < 3; save++) {
    const source = { ...surface, ...dungeon.persistenceState() };
    assert.equal(writeSave(source, campaign.serialize(), storage), true);
    assert.equal(surface.kills, 2);
    assert.deepEqual(surface.graveMarkers, originalGraves);
    assert.deepEqual(surface.lootDrops, originalLoot);
  }
  const restored = makeWorld();
  assert.equal(restoreGame(restored, readSave(storage)), true);
  assert.equal(restored.kills, 6); assert.equal(restored.loreDiscovered, 3);
  assert.equal(restored.build.gold, 425);
  assert.equal(restored.graveMarkers.reduce((sum, grave) => sum + grave.gold, 0), 95);
  assert.equal(restored.lootDrops.filter(drop => drop.item.id === archiveItem.id).length, 1);
  assert.equal(restored.hp, arena.hp); assert.equal(restored.stamina, 42); assert.equal(restored.flasks, 1);
  assert.ok(restored.defeatedBosses.has('archive_3_0'));
  assert.deepEqual(restored.lastCampfire, surface.lastCampfire);
  assert.equal(restored.worldMap.isDungeon, undefined);
});

test('leaving transfers archive drops and soul gold once and a fresh visit cannot duplicate them', () => {
  const { surface, dungeon, arena, archiveItem } = populatedArchive();
  dungeon.persistenceState(); dungeon.persistenceState();
  assert.equal(dungeon.leave(), surface);
  assert.equal(surface.build, arena.build); assert.equal(surface.build.gold, 425);
  assert.equal(surface.kills, 6);
  assert.equal(surface.graveMarkers.length, 2); assert.equal(surface.lootDrops.length, 2);
  assert.equal(surface.lootDrops.filter(drop => drop.item.id === archiveItem.id).length, 1);
  assert.ok(surface.defeatedBosses.has('archive_3_0'));
  dungeon.enter(surface); dungeon.leave();
  assert.equal(surface.kills, 6); assert.equal(surface.build.gold, 425);
  assert.equal(surface.graveMarkers.length, 2); assert.equal(surface.lootDrops.length, 2);
});

test('transferred archive loot is reachable without the entrance swallowing its interaction', () => {
  const { surface, dungeon, archiveItem } = populatedArchive();
  dungeon.leave();
  const drop = surface.lootDrops.find(drop => drop.item.id === archiveItem.id);
  surface.x = drop.x; surface.y = drop.y;
  assert.equal(surface.worldMap.isWater(drop.x, drop.y), false);
  assert.equal(surface._tryMove(drop.x, drop.y), true);
  assert.equal(dungeon.nearby(surface, false), null,
    'E gives rifts priority, so recovered loot must sit outside the entrance interaction radius');
});

test('surface and archive kills satisfy the active hunt and its reward survives exit and reload once', () => {
  const surface = makeWorld(), dungeon = new ArchiveDungeon(), campaign = new Campaign({ rested: true, completed: ['hearth'] });
  surface.kills = 2;
  const arena = dungeon.enter(surface), gold = arena.build.gold;
  arena.kills = 1;
  assert.equal(campaign.progress(QUESTS.find(quest => quest.id === 'hunt'), arena), 3);
  const rewards = [];
  campaign.update(arena, quest => rewards.push(quest.id));
  assert.deepEqual(rewards, ['hunt']); assert.equal(arena.build.gold, gold + 65);
  campaign.update(arena, () => assert.fail('An active archive must not repeat the hunt reward'));
  dungeon.leave(); campaign.update(surface, () => assert.fail('Leaving must not repeat the hunt reward'));
  let stored;
  const storage = { getItem: () => stored, setItem: (key, value) => { stored = value; } };
  writeSave(surface, campaign.serialize(), storage);
  const record = readSave(storage), restored = makeWorld(); restoreGame(restored, record);
  new Campaign(record.campaign).update(restored, () => assert.fail('Reloading must not repeat the hunt reward'));
  assert.equal(restored.kills, 3); assert.equal(restored.build.gold, gold + 65);
});

test('lore read on the surface remains a quest condition while inside the archive', () => {
  const surface = makeWorld(), dungeon = new ArchiveDungeon();
  surface.loreTomes[0].read = true;
  const arena = dungeon.enter(surface), campaign = new Campaign({ rested: true, completed: ['hearth', 'hunt'] });
  const rewards = [];
  campaign.update(arena, quest => rewards.push(quest.id));
  assert.deepEqual(rewards, ['lore']);
});

test('archive waves retain their intended species across realm seeds', () => {
  for (const seed of [1, 42, 842109]) {
    const dungeon = new ArchiveDungeon(); dungeon.enter(makeWorld(seed));
    dungeon.spawnWave();
    assert.deepEqual(dungeon.engine.enemies.map(enemy => enemy.kind), ['skeleton', 'grave_scarab', 'wolf'], `first wave, seed ${seed}`);
    dungeon.spawnWave();
    assert.deepEqual(dungeon.engine.enemies.map(enemy => enemy.kind), ['frost_revenant', 'skeleton_archer', 'cultist', 'grave_scarab'], `second wave, seed ${seed}`);
    dungeon.spawnWave();
    assert.deepEqual(dungeon.engine.enemies.map(enemy => enemy.kind), ['lich_boss'], `boss, seed ${seed}`);
    assert.equal(dungeon.engine.enemies[0].isBoss, true);
  }
});
