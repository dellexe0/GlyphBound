import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldEngine } from '../src/world/WorldEngine.js';
import { WorldSketchMap } from '../src/world/WorldSketchMap.js';
import { canHorseStand } from '../src/world/HorseNavigation.js';
import { ArchiveDungeon } from '../src/world/ArchiveDungeon.js';
import { captureGame, restoreGame } from '../src/rpg/SaveGame.js';
import { CoopSession } from '../src/net/CoopSession.js';
import { RoomMultiplayer } from '../src/net/RoomMultiplayer.js';
import { Campaign } from '../src/rpg/Campaign.js';

const world = () => new WorldEngine(new WorldSketchMap(842109));
function guestSession(engine = world()) {
  const room = { myId: 'guest', hostId: 'host', roomCode: 'AUDIT0', isHost: false, remoteMap: new Map(), sendGame() {} };
  const campaign = new Campaign();
  const session = new CoopSession(room, () => engine, () => {}, () => campaign, () => {});
  const snapshot = (time, data = {}) => session.receive({ action: 'snapshot', senderId: 'host', scene: engine.sceneId || 'surface', time, ...data });
  return { engine, room, campaign, session, snapshot };
}

test('v1 saves retain a parked horse and combat preference; legacy offsets cannot bury the horse in a collider', () => {
  const e = world();
  const spawn = e.worldMap.spawnPos;
  let parking;
  for (let i = 0; i < 30 && !parking; i++) {
    const p = { x: spawn.x + 56 * Math.cos(i), y: spawn.y + 56 * Math.sin(i) };
    if (canHorseStand(e, p.x, p.y)) parking = p;
  }
  assert.ok(parking);
  Object.assign(e, { x: -1029, y: -449, yaw: Math.PI, isMounted: false, horseX: parking.x, horseY: parking.y, horseYaw: .8, combatMode: 'action' });
  assert.equal(e._tryMove(e.x, e.y), true);
  assert.equal(e._tryMove(e.x - 20, e.y + 8), false, 'fixture reproduces the old restore offset bug');
  const record = JSON.parse(JSON.stringify(captureGame(e, {}))), r = world();
  assert.equal(record.version, 1); assert.equal(restoreGame(r, record), true);
  assert.equal(r.horseX, parking.x); assert.equal(r.horseY, parking.y);
  assert.equal(r.horseYaw, .8); assert.equal(r.combatMode, 'action');
  assert.ok(r.dirX < -.99); assert.equal(r.facing, 'left');
  delete record.player.horse; delete record.player.combatMode;
  assert.equal(restoreGame(r, record), true);
  assert.equal(canHorseStand(r, r.horseX, r.horseY), true);
  assert.equal(r.combatMode, 'tab');
  record.player.mounted = true; restoreGame(r, record);
  assert.equal(r.horseX, r.x); assert.equal(r.horseY, r.y);
});

test('archive travel preserves stamina, combat controls, cooldowns and ongoing wounds in both directions', () => {
  const surface = world(), dungeon = new ArchiveDungeon();
  Object.assign(surface, { stamina: 3, combatMode: 'action', dashCooldown: 1.1, bashCooldown: 6.7,
    playerBleedTimer: 2.5, playerBleedDps: 4, guardShield: 37 });
  const arena = dungeon.enter(surface);
  for (const key of ['stamina', 'combatMode', 'dashCooldown', 'bashCooldown', 'playerBleedTimer', 'playerBleedDps', 'guardShield']) assert.equal(arena[key], surface[key], key);
  Object.assign(arena, { stamina: 1, dashCooldown: .5, playerBleedTimer: 1.2, guardShield: 12 });
  const save = captureGame({ ...surface, ...dungeon.persistenceState() }, {});
  assert.equal(save.player.stamina, 1); assert.equal(save.player.combatMode, 'action');
  dungeon.leave();
  assert.equal(surface.stamina, 1); assert.equal(surface.dashCooldown, .5);
  assert.equal(surface.playerBleedTimer, 1.2); assert.equal(surface.guardShield, 12);
});

test('archive pursuers can cross their full arena instead of returning at a surface encounter leash', () => {
  const dungeon = new ArchiveDungeon(), arena = dungeon.enter(world()); dungeon.spawnWave();
  const wolf = arena.enemies.find(e => e.kind === 'wolf'); arena.enemies = [wolf];
  arena.x = 230; arena.y = 150; arena.evadeIframeTimer = 100;
  for (let i = 0; i < 180; i++) arena.update(.05, i * .05, { forward: 0, right: 0, sprint: false });
  assert.ok(Math.hypot(wolf.x - arena.x, wolf.y - arena.y) < 75);
  assert.ok(Math.hypot(wolf.x - wolf.homeX, wolf.y - wolf.homeY) > 200);
  assert.equal(wolf.isElite, false);
});

test('malformed host arrays cannot crash patrols, effects or poison valid enemy model state', () => {
  const { engine, snapshot } = guestSession();
  const boss = engine.enemies.find(e => e.isBoss), npc = engine.adventurers[0];
  const name = boss.name, hp = boss.maxHp, phase = boss.bossPhase;
  const invalid = { ...boss, name: null, maxHp: null, dirX: Infinity, windupMax: 0, bossPhase: 99, attackPattern: NaN, homeX: null, speed: NaN, alive: 'false', isBoss: false };
  assert.doesNotThrow(() => snapshot(1000, { enemies: [null, invalid, invalid],
    adventurers: [null, [], 2, { id: npc.id, x: 0, y: 0, hp: NaN }],
    effects: [null, false, { kind: 'ring', x: 0, y: 0, life: 1, dmg: 5, maxRadius: Infinity },
      { kind: 'bolt', x: 0, y: 0, life: 1, dmg: 5, vx: NaN, vy: 0, radius: 10 },
      { kind: 'ring', x: 0, y: 0, life: 1, dmg: 5, maxRadius: 80, delay: .5 }] }));
  assert.equal(engine.enemies.length, 1);
  const remote = engine.enemies[0];
  assert.equal(remote.name, name); assert.equal(remote.maxHp, hp); assert.equal(remote.bossPhase, phase);
  assert.ok(Number.isFinite(remote.dirX + remote.speed + remote.homeX));
  assert.equal(remote.alive, true); assert.ok(remote.windupMax > 0);
  assert.equal(remote.isBoss, true);
  assert.equal(engine.bossEffects.length, 1);
  assert.doesNotThrow(() => engine.update(.03, .03, { forward: 0, right: 0, sprint: false }));
});

test('a later valid snapshot can recover enemies after an empty or discarded frame', () => {
  const { engine, snapshot } = guestSession(), boss = { ...engine.enemies.find(e => e.isBoss) };
  snapshot(1000, { enemies: [null] }); assert.equal(engine.enemies.length, 0);
  snapshot(1100, { enemies: [boss] });
  assert.equal(engine.enemies.length, 1); assert.equal(engine.enemies[0].id, boss.id);
});

test('reconnecting cannot replay an already granted item and stale surface hurts cannot hit inside the archive', () => {
  const { engine, room, session, snapshot } = guestSession(); snapshot(1000);
  const item = { ...structuredClone(engine.build.backpack[0]), id: 'audit_reconnect_drop' };
  const event = { id: 'host:event:1', player: 'guest', kind: 'grant', scene: 'surface', item };
  session.applyHostEvent(event);
  assert.equal(engine.build.backpack.filter(i => i.id === item.id).length, 1);
  engine.build.backpack = engine.build.backpack.filter(i => i.id !== item.id); // Already consumed/salvaged.
  room.roomCode = ''; session.syncRoom(); room.roomCode = 'AUDIT0'; session.syncRoom();
  session.applyHostEvent(event);
  assert.equal(engine.build.backpack.filter(i => i.id === item.id).length, 0);
  engine.rng = () => .99; engine.evadeIframeTimer = 0; engine.sceneId = 'archive'; const hp = engine.hp;
  session.applyHostEvent({ id: 'host:event:2', player: 'guest', kind: 'hurt', damage: 30, scene: 'surface' });
  assert.equal(engine.hp, hp);
  session.applyHostEvent({ id: 'host:event:3', player: 'guest', kind: 'hurt', damage: NaN, scene: 'archive' });
  assert.equal(engine.hp, hp);
  session.applyHostEvent({ id: 'host:event:4', player: 'guest', kind: 'hurt', damage: 30, scene: 'archive' });
  assert.ok(engine.hp < hp);
});

test('guest boss victories survive snapshots and save restoration alongside their prior victories', () => {
  const { engine, snapshot } = guestSession(); engine.defeatedBosses.add('mob_142');
  snapshot(1000, { defeatedBosses: ['mob_141', 'archive_3_0', null, 4, 'not a boss'] });
  assert.deepEqual([...engine.defeatedBosses].sort(), ['archive_3_0', 'mob_141', 'mob_142']);
  const restored = world(); restoreGame(restored, captureGame(engine, {}));
  assert.deepEqual([...restored.defeatedBosses].sort(), [...engine.defeatedBosses].sort());
});

test('host commands reject prototype chest indexes, foreign command IDs, dead actors and returning bosses', () => {
  const engine = world(), chest = engine.chests[0], campaign = new Campaign();
  const peer = { x: chest.x, y: chest.y, scene: 'surface', hp: 100, stats: engine.build.computed };
  const room = { myId: 'host', hostId: 'host', roomCode: 'AUDIT0', isHost: true, remoteMap: new Map([['guest', peer]]), sendGame() {} };
  const session = new CoopSession(room, () => engine, () => {}, () => campaign, () => {});
  const command = data => session.receive({ senderId: 'guest', action: 'command', command: { scene: 'surface', ...data } });
  const gold = engine.build.gold, xp = engine.build.xp;
  command({ id: 'guest:1', kind: 'chest', index: '__proto__' });
  assert.equal(engine.build.gold, gold); assert.equal(engine.build.xp, xp);
  assert.equal(Object.hasOwn(Array.prototype, 'opened'), false);
  command({ id: 'someone_else:1', kind: 'chest', index: 0 }); assert.equal(chest.opened, false);
  command({ id: 'guest:2', kind: 'chest', index: 0 }); assert.equal(chest.opened, true);
  const boss = engine.enemies.find(e => e.isBoss); Object.assign(peer, { x: boss.x, y: boss.y });
  const hp = boss.hp; boss.returningHome = true;
  command({ id: 'guest:3', kind: 'hit', target: boss.id, mult: 3 }); assert.equal(boss.hp, hp);
  boss.returningHome = false; peer.hp = 0;
  command({ id: 'guest:4', kind: 'hit', target: boss.id, mult: 3 }); assert.equal(boss.hp, hp);
});

test('room positions ignore slower duplicate transports, accept legacy clients and reject invalid coordinates', () => {
  const room = new RoomMultiplayer({}); room.roomCode = 'AUDIT0';
  const state = (seq, x, extra = {}) => room._handleIncoming({ type: 'state', senderId: 'peer', seq, state: { id: 'peer', x, y: 20, scene: 'surface', ...extra } });
  state(undefined, 5); assert.equal(room.remoteMap.get('peer').x, 5);
  state(2, 20); state(1, 10); state(2, 12); assert.equal(room.remoteMap.get('peer').x, 20);
  state(3, NaN); assert.equal(room.remoteMap.get('peer').x, 20);
  state(3, 25, { id: 'another_peer' }); assert.equal(room.remoteMap.has('another_peer'), false);
  state(3, 30); assert.equal(room.remoteMap.get('peer').x, 30);
  state(undefined, 10); assert.equal(room.remoteMap.get('peer').x, 30);
});

test('room seed zero synchronizes and invalid metadata cannot replace a valid seed', () => {
  const seeds = [], room = new RoomMultiplayer({ onRealmSync: seed => seeds.push(seed) });
  room._handleIncoming({ type: 'meta', hostId: 'host', seed: 0 });
  assert.equal(room.realmSeed, 0); assert.deepEqual(seeds, [0]);
  for (const seed of [NaN, Infinity, null, '42']) room._handleIncoming({ type: 'meta', hostId: 'host', seed });
  assert.equal(room.realmSeed, 0); assert.deepEqual(seeds, [0]);
});

test('a queued message from a disconnected BroadcastChannel cannot change a new room', () => {
  const original = globalThis.BroadcastChannel, channels = [];
  globalThis.BroadcastChannel = class { constructor() { channels.push(this); } close() {} postMessage() {} };
  try {
    const room = new RoomMultiplayer({}); room.roomCode = 'FIRST0'; room._initBroadcastChannel('FIRST0');
    const staleMessage = channels[0].onmessage;
    room.disconnect(); room.roomCode = 'SECOND0'; room._initBroadcastChannel('SECOND0');
    staleMessage({ data: { type: 'meta', hostId: 'old_host', seed: 42 } });
    assert.equal(room.realmSeed, 842109); assert.equal(room.hostId, null);
    channels[1].onmessage({ data: { type: 'meta', hostId: 'new_host', seed: 1 } });
    assert.equal(room.realmSeed, 1); assert.equal(room.hostId, 'new_host');
    room.disconnect();
  } finally { globalThis.BroadcastChannel = original; }
});
