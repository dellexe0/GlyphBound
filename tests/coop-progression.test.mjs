import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldSketchMap } from '../src/world/WorldSketchMap.js';
import { WorldEngine } from '../src/world/WorldEngine.js';
import { Campaign } from '../src/rpg/Campaign.js';
import { CoopSession } from '../src/net/CoopSession.js';

function connectedPair() {
  const host = new WorldEngine(new WorldSketchMap(842109)), guest = new WorldEngine(new WorldSketchMap(842109));
  const hostCampaign = new Campaign(), guestCampaign = new Campaign(), rooms = [];
  const makeRoom = (myId, isHost) => ({ myId, isHost, roomCode: 'REGRESS0', hostId: 'host', remoteMap: new Map(),
    sendGame(data) { const other = rooms.find(room => room.myId !== myId); other?.onGame({ ...structuredClone(data), senderId: myId }); } });
  const hostRoom = makeRoom('host', true), guestRoom = makeRoom('guest', false); rooms.push(hostRoom, guestRoom);
  const hc = new CoopSession(hostRoom, () => host, () => {}, () => hostCampaign, () => {});
  const gc = new CoopSession(guestRoom, () => guest, () => {}, () => guestCampaign, () => {});
  return { host, guest, hostCampaign, guestCampaign, hostRoom, guestRoom, hc, gc };
}

test('shared kills and lore advance guest campaign with one reward per quest across repeated snapshots', () => {
  const { host, guest, hostCampaign, guestCampaign, hc, gc } = connectedPair();
  host.kills = 3; host.loreTomes[0].read = true; host.loreDiscovered = 1; hostCampaign.rested = true;
  const gold = guest.build.gold, completed = [];
  // A room may deliver its first snapshot before the guest's first animation frame.
  hc.tick(1000); gc.tick(1000);
  guestCampaign.update(guest, quest => completed.push(quest.id));
  assert.deepEqual(completed, ['hearth', 'hunt', 'lore']);
  assert.equal(guest.kills, 3); assert.equal(guest.loreTomes[0].read, true);
  assert.equal(guest.build.gold, gold + 30 + 65 + 40);
  hc.tick(1250); hc.tick(1500); guestCampaign.update(guest, quest => completed.push(quest.id));
  assert.deepEqual(completed, ['hearth', 'hunt', 'lore']);
  assert.equal(guest.build.gold, gold + 135);
  const restoredCampaign = new Campaign(guestCampaign.serialize());
  restoredCampaign.update(guest, () => assert.fail('Saved quest must not pay a second time'));
});

test('a guest tome command is authoritative, distance checked and rewarded once', () => {
  const { host, guest, hostRoom, guestRoom, hc, gc } = connectedPair();
  hc.tick(1000); gc.tick(1000);
  const tome = host.loreTomes[0];
  hostRoom.remoteMap.set('guest', { x: tome.x + 1000, y: tome.y, scene: 'surface' });
  gc.command({ kind: 'lore', index: 0 });
  assert.equal(tome.read, false);
  hostRoom.remoteMap.set('guest', { x: tome.x, y: tome.y, scene: 'surface' });
  gc.command({ kind: 'lore', index: 0 });
  const xp = host.build.xp;
  assert.equal(xp, 45); assert.equal(host.loreDiscovered, 1);
  guestRoom.sendGame({ action: 'command', command: { id: 'guest:2', kind: 'lore', index: 0, scene: 'surface' } });
  hc.tick(1250); gc.tick(1250);
  assert.equal(guest.loreTomes[0].read, true); assert.equal(guest.loreDiscovered, 1);
  assert.equal(guest.build.xp, xp); assert.equal(host.build.xp, xp);
  hc.tick(1500); assert.equal(guest.build.xp, xp);
});

test('rollback or malformed reward counters cannot duplicate gold or poison guest stats', () => {
  const { guest, gc } = connectedPair();
  const snapshot = (time, xp, gold) => gc.receive({ senderId: 'host', action: 'snapshot', scene: 'surface', time, xp, gold });
  const initialGold = guest.build.gold;
  snapshot(1000, 100, 100); snapshot(1100, 120, 120);
  assert.equal(guest.build.xp, 20); assert.equal(guest.build.gold, initialGold + 20);
  snapshot(1200, 90, 90); snapshot(1300, 120, 120);
  snapshot(1400, NaN, 'bad'); snapshot(1500, 120, 120);
  assert.equal(guest.build.xp, 20); assert.equal(guest.build.gold, initialGold + 20);
  snapshot(900, 9999, 9999);
  assert.equal(guest.build.xp, 20); assert.equal(guest.build.gold, initialGold + 20);
});

test('shared discoveries preserve prior guest progress and archive relic is granted once', () => {
  const { host, guest, hostCampaign, guestCampaign, hc } = connectedPair();
  guest.loreTomes[1].read = true; guest.kills = 8;
  hostCampaign.archiveCleared = true; host.kills = 2;
  hc.tick(1000); hc.tick(1250);
  assert.equal(guest.kills, 8); assert.equal(guest.loreTomes[1].read, true);
  assert.equal(guestCampaign.archiveCleared, true);
  assert.equal(guest.build.backpack.filter(item => item.id === 'archive_moonblade').length, 1);
});

test('host snapshots preserve boss phases, retreat state, patterns and delayed warnings', () => {
  const { host, guest, hc } = connectedPair();
  const boss = host.enemies.find(e => e.isBoss);
  Object.assign(boss, { bossPhase: 3, attackPattern: 1, returningHome: true, attackAimX: 120, attackAimY: 80 });
  host.bossEffects = [{ kind: 'ring', x: 120, y: 80, age: 0, life: .8, maxRadius: 90, delay: .7, warningRadius: 90, dmg: 100 }];
  hc.tick(1000);
  const remote = guest.enemies.find(e => e.id === boss.id);
  assert.equal(remote.bossPhase, 3); assert.equal(remote.attackPattern, 1); assert.equal(remote.returningHome, true);
  assert.equal(remote.attackAimX, 120); assert.equal(guest.bossEffects[0].delay, .7);
  assert.equal(guest.bossEffects[0].warningRadius, 90);
});
