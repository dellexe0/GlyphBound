import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { WorldEngine } from '../src/world/WorldEngine.js';
import { WorldSketchMap } from '../src/world/WorldSketchMap.js';
import { HERO_ANIMATIONS, sampleHeroAnimation } from '../src/entities/HeroAnimation.js';
import { RoomMultiplayer, sanitizeHeroAnimationState } from '../src/net/RoomMultiplayer.js';
import { captureGame, restoreGame } from '../src/rpg/SaveGame.js';

const idle = { forward: 0, right: 0, sprint: false };
function world(mounted = false) {
  const e = new WorldEngine(new WorldSketchMap(842109));
  e.enemies = []; e.adventurers = []; e.colliders = [];
  e.worldMap.isWater = e.worldMap.isCliffBlocked = () => false;
  e.isMounted = mounted; e.resetHeroAnimation();
  return e;
}
function step(e, seconds, input = idle) {
  for (let left = seconds; left > 1e-8; left -= .025) e.update(Math.min(left, .025), e.simTime, input);
}
function sourceAt(e, x, y, kind = 'skeleton') {
  return { id: 'animation_target', alive: true, kind, x: e.x + x, y: e.y + y, hp: 9999, maxHp: 9999, armor: 0 };
}

// These exercise the shipped abilities, rather than playing catalog names directly.
test('accepted Cleaves cycle ten foot strikes and four mounted strikes without changing immediate damage', () => {
  for (const moving of [false, true]) {
    const e = world(), seen = new Set();
    for (let i = 0; i < 11; i++) {
      e.isMoving = moving;
      assert.equal(e.triggerCleave().fired, true);
      seen.add(e.heroAnimator.state().id);
      const before = e.heroAnimator.state();
      assert.equal(e.triggerCleave().fired, false);
      assert.deepEqual(e.heroAnimator.state(), before, 'a rejected repeat restarted the animation');
      step(e, .4);
    }
    assert.equal(seen.size, 10);
    assert.ok(seen.has('attackHeavyCleave')); assert.ok(seen.has('attackPommel'));
  }
  const mounted = world(true), seen = new Set();
  for (let i = 0; i < 4; i++) {
    assert.equal(mounted.triggerCleave().fired, true); seen.add(mounted.heroAnimator.state().id); step(mounted, .4);
  }
  assert.deepEqual([...seen], ['mountedSlashRight', 'mountedSlashLeft', 'mountedOverhead', 'mountedThrust']);
  const e = world(), target = sourceAt(e, 28, 0); e.enemies = [target]; e.combatMode = 'action';
  assert.equal(e.triggerCleave().fired, true);
  assert.ok(target.hp < target.maxHp, 'animation must not defer established hit timing');
});

test('real abilities and mounted flask select their clips, while cooldown failures preserve time', () => {
  for (const [method, id] of [['triggerShieldBash', 'parryHigh'], ['triggerRend', 'rend'], ['triggerBloodthirst', 'warcry'], ['triggerDash', 'dash'], ['useHealingFlask', 'flask']]) {
    const e = world(); e.hp /= 2;
    assert.equal(e[method]().fired, true, method);
    assert.equal(e.heroAnimator.state().id, id, method);
    step(e, .03);
    const before = e.heroAnimator.state();
    assert.equal(e[method]().fired, false, method);
    assert.deepEqual(e.heroAnimator.state(), before, method);
  }
  const e = world(true); e.hp /= 2; e.useHealingFlask(); assert.equal(e.heroAnimator.state().id, 'mountedFlask');
  const full = world(), before = full.heroAnimator.state();
  assert.equal(full.useHealingFlask().fired, false); assert.deepEqual(full.heroAnimator.state(), before);
});

test('accepted deliberate actions interrupt other gestures so buffs never hide follow-up attacks or dashes', () => {
  const e = world();
  assert.equal(e.triggerBloodthirst().fired, true); step(e, .03);
  assert.equal(e.triggerCleave().fired, true); assert.equal(e.heroAnimator.state().id, 'attackSlashRight');
  assert.equal(e.triggerShieldBash().fired, true); assert.equal(e.heroAnimator.state().id, 'parryHigh');
  assert.equal(e.triggerDash().fired, true); assert.equal(e.heroAnimator.state().id, 'dash');
  assert.equal(e.triggerRend().fired, true); assert.equal(e.heroAnimator.state().id, 'rend');
});

test('sword parries choose guard side and height from the actual targeted opponent', () => {
  for (const [x, y, kind, id] of [[40, 0, 'skeleton', 'parryHigh'], [40, 0, 'wolf', 'parryLow'], [0, -40, 'skeleton', 'parryLeft'], [0, 40, 'skeleton', 'parryRight']]) {
    const e = world(), enemy = sourceAt(e, x, y, kind); e.enemies = [enemy]; e.targetEnemyId = enemy.id;
    assert.equal(e.triggerShieldBash().fired, true); assert.equal(e.heroAnimator.state().id, id);
    assert.ok(enemy.hp < enemy.maxHp); assert.ok(e.guardShield > 0); assert.equal(e.build.parryBuffTimer, 2.8);
  }
  for (const [y, id] of [[-40, 'mountedParryLeft'], [40, 'mountedParryRight']]) {
    const e = world(true), enemy = sourceAt(e, 0, y); e.enemies = [enemy]; e.targetEnemyId = enemy.id;
    e.triggerShieldBash(); assert.equal(e.heroAnimator.state().id, id);
  }
});

test('incoming hits, random evasions and automatic blocks drive directional reactions', () => {
  for (const [x, y, id] of [[40, 0, 'hitFront'], [-40, 0, 'hitBack'], [0, -40, 'hitLeft'], [0, 40, 'hitRight']]) {
    const e = world(); e.rng = () => .99;
    const damage = e._resolvePlayerDamage(sourceAt(e, x, y), 8, { damageToPlayer: 0 }, { ...e.build.computed, evasion: 0, blockChance: 0 });
    assert.ok(damage > 0); assert.equal(e.heroAnimator.state().id, id);
  }
  const heavy = world(); heavy.rng = () => .99;
  heavy._resolvePlayerDamage(sourceAt(heavy, 40, 0), heavy.build.computed.maxHp * .3, { damageToPlayer: 0 }, { ...heavy.build.computed, evasion: 0, blockChance: 0 });
  assert.equal(heavy.heroAnimator.state().id, 'stagger');
  for (const [side, id] of [[40, 'dodgeLeft'], [-40, 'dodgeRight']]) {
    const e = world(); e.rng = () => .5; const hp = e.hp;
    assert.equal(e._resolvePlayerDamage(sourceAt(e, 0, side), 10, { damageToPlayer: 0 }, { ...e.build.computed, evasion: 100 }), 0);
    assert.equal(e.heroAnimator.state().id, id); assert.equal(e.hp, hp);
  }
  const block = world(); block.rng = () => .5;
  const full = { ...block.build.computed, blockChance: 100, evasion: 0 };
  block._resolvePlayerDamage(sourceAt(block, 0, -40), 10, { damageToPlayer: 0 }, full);
  assert.equal(block.heroAnimator.state().id, 'parryLeft');
  step(block, HERO_ANIMATIONS.parryLeft.duration + .04); assert.equal(block.heroAnimator.state().id, 'guardRecover');
});

test('mount, loot and camp rest use utility animations, and movement leaves rest', () => {
  const e = world(true);
  e.toggleMount(); assert.equal(e.isMounted, false); assert.equal(e.heroAnimator.state().id, 'dismount');
  step(e, HERO_ANIMATIONS.dismount.duration + .1);
  e.toggleMount(); assert.equal(e.isMounted, true); assert.equal(e.heroAnimator.state().id, 'mount');
  const foot = world();
  assert.equal(foot.triggerLootAnimation(), true); assert.equal(foot.heroAnimator.state().id, 'loot');
  step(foot, HERO_ANIMATIONS.loot.duration + .1);
  foot.triggerRestAnimation(); step(foot, .1); assert.equal(foot.heroAnimator.state().id, 'restKneel');
  step(foot, HERO_ANIMATIONS.restKneel.duration + .1); assert.equal(foot.heroAnimator.state().id, 'restIdle');
  step(foot, .15, { ...idle, right: 1 }); assert.equal(foot.heroRestTimer, 0); assert.equal(foot.heroAnimator.state().id, 'restRise');
});

test('simulation advances animation once, captures dash poses, and travel clears obsolete actions', () => {
  const e = world(); const update = e.heroAnimator.update.bind(e.heroAnimator); let updates = 0;
  e.heroAnimator.update = (...args) => { updates++; return update(...args); };
  e.triggerDash(); e.update(.05, .05, idle);
  assert.equal(updates, 1); assert.ok(e.dashGhosts.length > 0);
  assert.equal(e.dashGhosts[0].animation.id, 'dash');
  const captured = e.dashGhosts[0].animation.progress;
  e.update(.02, .07, idle); assert.equal(e.dashGhosts[0].animation.progress, captured);
  e.x += 500; e.update(.02, .09, idle);
  assert.notEqual(e.heroAnimator.state().id, 'dash'); assert.equal(e.dashGhosts.length, 0);
  e.triggerRend(); const save = captureGame(e, {}); assert.equal(save.version, 1);
  assert.equal(restoreGame(e, save), true); assert.notEqual(e.heroAnimator.state().id, 'rend');
  assert.equal(save.player.heroAnimation, undefined, 'transient presentation is not save state');
});

test('real movement, combat and quiet simulation reach every automatic locomotion and ambient group', () => {
  const foot = world(), seen = new Set([foot.heroAnimator.state().id]);
  const record = (e, seconds, input = idle) => {
    for (let left = seconds; left > 1e-8; left -= .016) {
      e.update(Math.min(left, .016), e.simTime, input); seen.add(e.heroAnimator.state().id);
    }
  };
  record(foot, 1.5, { ...idle, right: 1 }); record(foot, .8);
  foot.worldMap.isWater = () => true; record(foot, 1.5, { ...idle, right: 1 });
  foot.worldMap.isWater = () => false; record(foot, 1.5, { ...idle, right: 1, sprint: true });
  record(foot, 1); foot.combatTimer = 2; record(foot, .1);
  for (const id of ['idle', 'start', 'run', 'stop', 'walk', 'sprint', 'combatIdle']) assert.ok(seen.has(id), id);
  for (const [forward, id] of [[1, 'turnLeft'], [-1, 'turnRight']]) {
    const e = world(); e.update(.016, .016, { ...idle, forward }); assert.equal(e.heroAnimator.state().id, id);
  }
  const horse = world(true); seen.add(horse.heroAnimator.state().id);
  record(horse, 1.2, { ...idle, right: 1 }); record(horse, 1.2, { ...idle, right: 1, sprint: true });
  for (const id of ['mountedIdle', 'mountedWalk', 'mountedTrot', 'mountedCanter', 'mountedGallop']) assert.ok(seen.has(id), id);
  const quiet = world(), ambient = new Set();
  for (let i = 0; i < 1800; i++) {
    quiet.update(.1, i * .1, idle);
    const id = quiet.heroAnimator.state().id;
    if (HERO_ANIMATIONS[id].group === 'ambient') ambient.add(id);
  }
  assert.equal(ambient.size, 10, 'quiet variation must be selected by the actual world simulation');
});

test('room packets carry bounded known animation state and old peers keep the legacy fallback', () => {
  assert.equal(sanitizeHeroAnimationState({ id: '__proto__', time: 0, progress: .5 }), null);
  assert.equal(sanitizeHeroAnimationState({ id: 'rend', time: Infinity, progress: .5 }), null);
  assert.equal(sanitizeHeroAnimationState({ id: 'rend', time: .1, progress: '0.5' }), null);
  assert.deepEqual(sanitizeHeroAnimationState({ id: 'rend', time: 1e9, progress: -1, unexpected: {} }), { id: 'rend', time: HERO_ANIMATIONS.rend.duration, progress: 0 });
  const room = new RoomMultiplayer({}), sent = []; room.roomCode = 'TEST'; room.bc = { postMessage: value => sent.push(value) };
  const animation = { id: 'attackThrust', time: .1, progress: .2 };
  room.tick(100, { x: 1, y: 2, heroAnimation: animation }); assert.deepEqual(sent[0].state.heroAnimation, animation);
  room._handleIncoming({ type: 'state', seq: 1, senderId: 'other', state: { id: 'other', x: 3, y: 4, heroAnimation: animation } });
  assert.deepEqual(room.remoteMap.get('other').heroAnimation, animation);
  room._handleIncoming({ type: 'state', seq: 2, senderId: 'other', state: { id: 'other', x: 3, y: 4, heroAnimation: { id: 'bad', time: 0, progress: 0 } } });
  assert.equal(room.remoteMap.get('other').heroAnimation, undefined);
  room._handleIncoming({ type: 'state', seq: 3, senderId: 'other', state: { id: 'other', x: 3, y: 4 } });
  assert.equal(room.remoteMap.get('other').heroAnimation, undefined);
});

test('the real render path shares one local and one remote pose across actors and water reflections', async () => {
  // Replace only the final model builder, keeping real WorldEngine render queues,
  // culling and reflection branches. This observes the pose object actually passed.
  const worldUrl = new URL('../src/world/WorldEngine.js', import.meta.url), modelsUrl = new URL('../src/entities/Ascii3DModels.js', import.meta.url).href;
  const stub = `export {emitPureAscii3DSprite, buildBaseMob3D, buildBoss3D, buildAdventurer3D} from '${modelsUrl}'; export function buildHeroKnight3D(buffer, options) { globalThis.__heroAnimationRenderOptions.push(options); }`;
  const stubUrl = 'data:text/javascript;base64,' + Buffer.from(stub).toString('base64');
  const source = readFileSync(worldUrl, 'utf8').replace(/from '(\.{1,2}\/[^']+)'/g, (_, path) => `from '${new URL(path, worldUrl).href}'`).replace(modelsUrl, stubUrl);
  const { WorldEngine: ObservedEngine } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
  const e = new ObservedEngine(new WorldSketchMap(842109)); e.isMounted = false; e.resetHeroAnimation();
  for (const key of ['enemies', 'adventurers', 'trees', 'boulders', 'campfires', 'destructibles', 'chests', 'loreTomes', 'lootDrops', 'waterfallBoulders', 'autumnCliffs', 'ambientMotifs']) e[key] = [];
  e.worldMap.isRenderWater = () => true;
  e.remotePlayers = [{ id: 'peer', scene: 'surface', x: e.x + 20, y: e.y, mounted: false, moving: false, armorId: 'remote_test', heroAnimation: { id: 'attackUppercut', time: .1, progress: .3 }, _seenAt: performance.now() - 10_000 }];
  e.triggerRend(); let samples = 0; const sample = e.heroAnimator.sample.bind(e.heroAnimator);
  e.heroAnimator.sample = () => { samples++; return sample(); };
  const before = e.heroAnimator.state(); globalThis.__heroAnimationRenderOptions = [];
  const renderer = { width: 640, height: 360, beginFrame() {}, setTerrain() {}, drawGlyph() {}, drawLitGlyph() {}, drawText() {}, drawOccluder() {} };
  try {
    e.render(renderer, { x: e.x, y: e.y - 34, vw: 640, vh: 360, zoom: 1.38, glyphScale: 1 }, 1);
    const options = globalThis.__heroAnimationRenderOptions;
    const local = options.filter(o => o.showRiderBody && o.armorMaterial?.id !== 'remote_test');
    const remote = options.filter(o => o.armorMaterial?.id === 'remote_test');
    assert.equal(samples, 1); assert.deepEqual(e.heroAnimator.state(), before);
    assert.equal(local.length, 2); assert.equal(remote.length, 2);
    assert.strictEqual(local[0].animationPose, local[1].animationPose);
    assert.strictEqual(remote[0].animationPose, remote[1].animationPose);
    assert.deepEqual(remote[0].animationPose, sampleHeroAnimation('attackUppercut', Math.min(1, .3 + .25 / HERO_ANIMATIONS.attackUppercut.duration), { mounted: false }));
  } finally { delete globalThis.__heroAnimationRenderOptions; }
});
