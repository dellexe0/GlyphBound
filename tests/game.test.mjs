import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldSketchMap } from '../src/world/WorldSketchMap.js';
import { WorldEngine } from '../src/world/WorldEngine.js';
import { ARCHETYPES, ArpgBuild } from '../src/rpg/ArpgSystem.js';
import { captureGame, restoreGame, readSave, writeSave, SAVE_KEY } from '../src/rpg/SaveGame.js';
import { Campaign } from '../src/rpg/Campaign.js';
import { ArchiveDungeon } from '../src/world/ArchiveDungeon.js';
import { SpatialGrid } from '../src/engine/SpatialGrid.js';
import { CoopSession } from '../src/net/CoopSession.js';
const makeWorld = () => new WorldEngine(new WorldSketchMap(842109));

test('all menu archetypes work, invalid preferences fall back safely', () => {
  for (const id of ['knight', 'berserker', 'bulwark', 'assassin', 'invalid']) {
    const b = new ArpgBuild(id); assert.ok(ARCHETYPES[b.archetypeId]); assert.ok(b.computed.maxHp > 0);
  }
});
test('save round trip retains gear, passives, loot, discoveries and class stats', () => {
  const a = makeWorld(); a.build.setArchetype('assassin'); a.build.level = 4; a.build.setArchetype('assassin');
  a.build.gold = 790; a.build.unlockNode('iron_skin'); a.chests[0].opened = true; a.loreTomes[0].read = true;
  a.defeatedBosses.add('mob_1'); a.hp = 100; a.kills = 7;
  const campaign = new Campaign({ rested: true, completed: ['hearth'] });
  const record = captureGame(a, campaign.serialize()), b = makeWorld();
  assert.equal(restoreGame(b, JSON.parse(JSON.stringify(record))), true);
  assert.equal(b.build.gold, 790); assert.equal(b.build.archetypeId, 'assassin'); assert.equal(b.build.level, 4);
  assert.equal(b.build.computed.maxHp, a.build.computed.maxHp); assert.equal(b.build.backpack.length, a.build.backpack.length);
  assert.deepEqual(b.build.equipment, a.build.equipment); assert.deepEqual(b.build.unlockedNodes, a.build.unlockedNodes);
  assert.equal(b.hp, 100); assert.equal(b.kills, 7); assert.ok(b.chests[0].opened && b.loreTomes[0].read);
  assert.ok(b.defeatedBosses.has('mob_1')); assert.equal(new Campaign(record.campaign).rested, true);
});
test('corrupt saves and full storage fail safely', () => {
  assert.equal(readSave({ getItem: () => '{broken' }), null);
  assert.equal(readSave({ getItem: () => JSON.stringify({ version: 999 }) }), null);
  assert.equal(writeSave(makeWorld(), {}, { setItem() { throw Error('quota'); } }), false);
});
test('quest rewards are sequential and granted once across save restoration', () => {
  const e = makeWorld(), c = new Campaign(); let rewards = 0;
  c.rested = true; e.kills = 3; e.loreTomes[0].read = true; c.archiveCleared = true;
  c.update(e, () => rewards++); const gold = e.build.gold;
  assert.equal(rewards, 4); c.update(e, () => rewards++); assert.equal(rewards, 4); assert.equal(e.build.gold, gold);
  new Campaign(c.serialize()).update(e, () => rewards++); assert.equal(rewards, 4);
});
test('dungeon completes three waves, returns equipment and grants a unique relic once', () => {
  const surface = makeWorld(), d = new ArchiveDungeon(), c = new Campaign();
  const arena = d.enter(surface); assert.equal(arena.sceneId, 'archive'); assert.equal(arena.worldMap.isCliffBlocked(280, 0), true);
  let glyphs = 0;
  const renderer = { beginFrame() {}, drawGlyph(x, y, size) { assert.ok(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(size)); glyphs++; }, drawText() {} };
  arena.render(renderer, { x: 0, y: 80, vw: 1280, vh: 720, zoom: 1.38, glyphScale: 1 }, 0);
  assert.ok(glyphs > 100);
  for (let wave = 1; wave <= 3; wave++) {
    d.update(3, c, () => {}); assert.equal(d.wave, wave); assert.ok(arena.enemies.length > 0);
    arena.enemies.forEach(e => { e.alive = false; e.hp = 0; });
  }
  d.update(3, c, () => {}); assert.ok(c.archiveCleared); assert.ok(d.completed);
  assert.equal(arena.build.backpack.filter(i => i.id === 'archive_moonblade').length, 1);
  const restored = d.leave(); assert.equal(restored, surface); assert.equal(restored.build, arena.build);
  d.enter(surface); d.wave = 3; d.engine.enemies = []; d.timer = 0; d.update(1, c, () => {});
  assert.equal(d.engine.build.backpack.filter(i => i.id === 'archive_moonblade').length, 1);
});
test('shadow grid never misses an overlapping ellipse, including negative coordinates', () => {
  const grid = new SpatialGrid(80), items = [{ x: -80, y: -160, rx: 42, ry: 26 }, { x: 76, y: 91, rx: 60, ry: 50 }];
  for (const item of items) grid.insert(item);
  for (const item of items) for (let y = item.y - item.ry; y <= item.y + item.ry; y += 4) for (let x = item.x - item.rx; x <= item.x + item.rx; x += 4) assert.ok(grid.at(x, y).includes(item));
});
test('render water cache agrees with exact water away from the shore and bridge', () => {
  const map = new WorldSketchMap(842109);
  for (let y = -700; y < 700; y += 47) for (let x = -1800; x < 800; x += 43) {
    const centerX = Math.floor((x + 4400) / 4) * 4 - 4398, centerY = Math.floor((y + 4400) / 4) * 4 - 4398;
    if (Math.abs(map.getElevation(centerX, centerY) - 0.015) > 0.04 && !map.isOnBridge(centerX, centerY)) assert.equal(map.isRenderWater(x, y), map.isWater(x, y));
  }
});
test('co-op host applies a retried hit once and guest receives shared enemy state', () => {
  const a = makeWorld(), b = makeWorld();
  const rooms = [];
  function room(id, isHost) { return { myId: id, roomCode: 'TEST1', isHost, hostId: 'host', remoteMap: new Map(), onGame: null, sendGame(data) { const other = rooms.find(r => r.myId !== id); other?.onGame({ ...structuredClone(data), senderId: id }); } }; }
  const host = room('host', true), guest = room('guest', false); rooms.push(host, guest);
  const enemy = a.enemies.find(e => !e.isBoss); enemy.hp = enemy.maxHp = 500; b.x = enemy.x; b.y = enemy.y;
  host.remoteMap.set('guest', { x: b.x, y: b.y, scene: 'surface', stats: b.build.computed });
  const hc = new CoopSession(host, () => a, () => {}, () => new Campaign(), () => {});
  const gc = new CoopSession(guest, () => b, () => {}, () => new Campaign(), () => {});
  hc.tick(1000); gc.tick(1000);
  const command = { id: 'guest:1', kind: 'hit', target: enemy.id, mult: 1, scene: 'surface' };
  guest.sendGame({ action: 'command', command }); const hp = enemy.hp;
  assert.ok(hp < 500); guest.sendGame({ action: 'command', command }); assert.equal(enemy.hp, hp);
  hc.tick(1200); assert.equal(b.enemies.find(e => e.id === enemy.id).hp, hp); assert.equal(b.coopGuest, true);
});
test('guest attacks queue commands instead of changing authoritative enemy HP', () => {
  const e = makeWorld(); e.coopGuest = true; const target = e.enemies[0], hp = target.hp;
  e._applyHeroHit(target, 1); assert.equal(target.hp, hp); assert.equal(e.coopEvents[0].kind, 'hit');
});
test('a shared boss projectile damages each nearby guest only once', () => {
  const e = makeWorld();
  e.remotePlayers = [{ id: 'guest', x: 0, y: 0, scene: 'surface' }];
  e.bossEffects = [{ kind: 'bolt', x: 0, y: 0, vx: 0, vy: 0, age: 0, life: 1, radius: 20, dmg: 25 }];
  e._updateBossEffects(0.01, { damageToPlayer: 0 }, e.build.computed);
  e._updateBossEffects(0.01, { damageToPlayer: 0 }, e.build.computed);
  assert.equal(e.coopEvents.filter(event => event.player === 'guest').length, 1);
});
