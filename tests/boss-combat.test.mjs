import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldEngine } from '../src/world/WorldEngine.js';
import { WorldSketchMap } from '../src/world/WorldSketchMap.js';
import { ArchiveDungeon } from '../src/world/ArchiveDungeon.js';
import { getBossCombatProfile, createBossSpecialEffects, advanceBossPhase, bossAttackWindup } from '../src/world/BossCombat.js';

const idle = { forward: 0, right: 0, sprint: false };
const world = () => new WorldEngine(new WorldSketchMap(842109));
const outcome = () => ({ damageToPlayer: 0, xpGained: 0, messages: [] });

function arena(kind = 'warden_boss') {
  const engine = world(), boss = engine.enemies.find(e => e.kind === kind);
  engine.enemies = [boss]; engine.adventurers = []; engine.remotePlayers = [];
  engine.colliders = []; engine.cobwebs = []; engine.campfires = [];
  Object.assign(engine.worldMap, { isWater: () => false, isCliffBlocked: () => false,
    getWalkZ: () => 0, getTerrainZ: () => 0, settlements: [] });
  Object.assign(boss, { x: 0, y: 0, homeX: 0, homeY: 0, specialCooldown: 0 });
  Object.assign(engine, { x: 56, y: 0, z: 0, hp: 10000, combatTimer: 1000, evadeIframeTimer: 0 });
  engine.rng = () => .99; // deterministic: no random player evasion/block.
  return { engine, boss };
}

test('all world bosses have substantial fixed profiles and retain existing save identities', () => {
  const e = world(), bosses = e.enemies.filter(e => e.isBoss);
  assert.deepEqual(bosses.map(b => b.id), Array.from({ length: 8 }, (_, i) => `mob_${141 + i}`));
  const oldHp = [420, 820, 980, 890, 1480, 1340, 1820, 2450];
  for (const [i, boss] of bosses.entries()) {
    assert.ok(boss.maxHp >= oldHp[i] * 3, boss.kind);
    assert.equal(boss.dmg, getBossCombatProfile(boss).damage);
    assert.equal(boss.bossPhase, 1);
    assert.ok(boss.armor >= 62 && boss.dmg >= 58);
  }
  const regular = e.enemies.find(e => !e.isBoss);
  assert.equal(regular.bossPhase, undefined, 'ordinary encounter balance is unaffected');
});

test('every world boss actually starts a telegraphed special and damages a stationary hero through AI', () => {
  for (const kind of ['warden_boss', 'dragon', 'spider_boss', 'lich_boss', 'golem_boss', 'hydra_boss', 'reaper_boss', 'behemoth_boss']) {
    const { engine, boss } = arena(kind);
    const hp = engine.hp;
    engine.update(.04, .04, idle);
    assert.equal(boss.specialWindup, true, kind + ' never starts special');
    assert.ok(boss.windup >= 1.0, kind + ' has no dodge cue');
    assert.equal(engine.bossEffects.length, 0, kind + ' fires before cue');
    for (let i = 1; i < 64; i++) engine.update(.04, i * .04, idle);
    assert.ok(boss.bossCastCount >= 1, kind + ' never releases special');
    assert.ok(engine.hp < hp, kind + ' is only a cosmetic attack');
    assert.ok(boss.atkCooldown >= 0);
  }
});

test('bosses alternate distinct attacks and later phases add pressure without erasing cues', () => {
  for (const boss of world().enemies.filter(e => e.isBoss)) {
    const target = { x: boss.x + 100, y: boss.y + 15 };
    const first = createBossSpecialEffects(boss, target);
    boss.attackPattern = 1;
    const alternate = createBossSpecialEffects(boss, target);
    assert.notDeepEqual(alternate, first, boss.kind + ' has no alternate pattern');
    boss.attackPattern = 0; boss.bossPhase = 3; boss.enraged = true;
    const final = createBossSpecialEffects(boss, target);
    assert.ok(final.length > first.length, boss.kind + ' does not escalate');
    assert.ok(bossAttackWindup(boss, true) >= 1.0);
    assert.ok(bossAttackWindup(boss, false, true) >= .58);
    for (const effect of final) {
      assert.ok(['bolt', 'ring'].includes(effect.kind));
      assert.ok(Number.isFinite(effect.dmg) && effect.dmg > 0);
      if (effect.delay > 0) assert.ok(effect.warningRadius > 0 || effect.radius > 0);
    }
  }
});

test('bleed enters phase II, final wrath derives once from baseline, and wipe clears all combat state', () => {
  const { engine, boss } = arena();
  boss.hp = boss.maxHp * .5 + .1;
  boss.bleedTimer = 2; boss.bleedDps = 12;
  const speed = boss.baseSpeed, damage = boss.baseDmg;
  engine.update(.05, .05, idle);
  assert.equal(boss.bossPhase, 2);
  assert.equal(boss.speed, Math.round(speed * 1.24));
  boss.hp = boss.maxHp * .21;
  engine._updateBossPhase(boss);
  for (let i = 0; i < 10; i++) assert.equal(advanceBossPhase(boss), false);
  assert.equal(boss.bossPhase, 3);
  assert.equal(boss.speed, Math.round(speed * 1.38));
  assert.equal(boss.dmg, Math.round(damage * 1.48));
  boss.comboRemaining = 2; boss.bossCastCount = 4; boss.stunImmuneTimer = 4;
  engine.bossEffects = createBossSpecialEffects(boss, { x: 100, y: 0 });
  engine.handlePlayerDeath();
  assert.equal(boss.hp, boss.maxHp); assert.equal(boss.bossPhase, 1);
  assert.equal(boss.speed, speed); assert.equal(boss.dmg, damage);
  assert.equal(boss.comboRemaining, 0); assert.equal(boss.bossCastCount, 0);
  assert.equal(boss.stunImmuneTimer, 0); assert.equal(boss.engaged, false);
  assert.equal(engine.bossEffects.length, 0);
});

test('final melee aim is locked, allowing a sidestep rather than an omnidirectional instant hit', () => {
  const { engine, boss } = arena();
  engine.x = 40; engine._startBossAttack(boss, false, null);
  boss.windup = .2;
  const hp = engine.hp;
  engine.x = -40;
  engine.update(.21, .21, idle);
  assert.equal(boss.dirX, 1);
  assert.equal(engine.hp, hp, 'cleave tracks through the hero at release');
  engine.x = 40; engine._startBossAttack(boss, false, null); boss.windup = .2;
  engine.update(.21, .42, idle);
  assert.ok(engine.hp < hp, 'a player who stays in the cleave takes real damage');
});

test('boss poise prevents repeated full-length stun locks without changing ordinary stuns', () => {
  const { engine, boss } = arena();
  engine._applyHeroHit(boss, .01, 0, 2);
  assert.ok(boss.stunTimer > 0 && boss.stunTimer <= .4);
  assert.equal(boss.stunImmuneTimer, 4.5);
  boss.stunTimer = 0; boss.windup = .8;
  engine._applyHeroHit(boss, .01, 0, 2);
  assert.equal(boss.stunTimer, 0); assert.equal(boss.windup, .8);
  const regular = world().enemies.find(e => !e.isBoss);
  engine._applyHeroHit(regular, .01, 0, 2);
  assert.ok(regular.stunTimer >= 2);
});

test('a remaining coop participant keeps the arena active; leaving resets phases and pending strikes', () => {
  const { engine, boss } = arena();
  boss.hp = boss.maxHp * .4; boss.engaged = true; boss.x = 80;
  engine.x = 1300;
  engine.remotePlayers = [{ id: 'guest', x: 100, y: 0, scene: 'surface' }];
  for (let i = 0; i < 10; i++) engine.update(.4, i * .4, idle);
  assert.equal(boss.bossPhase, 2); assert.ok(boss.hp < boss.maxHp);
  engine.remotePlayers = [];
  for (let i = 0; i < 12; i++) engine.update(.4, 4 + i * .4, idle);
  assert.equal(boss.bossPhase, 1); assert.equal(boss.hp, boss.maxHp);
  assert.equal(boss.x, boss.homeX); assert.equal(boss.y, boss.homeY);
  assert.equal(boss.engaged, false);
  assert.ok(engine.bossEffects.every(fx => fx.owner !== boss || fx.life <= 0));
});

test('ground warnings cannot hurt during their delay and stepping outside avoids the impact', () => {
  const { engine, boss } = arena();
  boss.attackPattern = 1; engine.x = 120;
  const marker = () => createBossSpecialEffects(boss, engine).find(fx => fx.kind === 'ring' && fx.delay > 0);
  engine.bossEffects = [marker()]; const hp = engine.hp;
  engine._updateBossEffects(.4, outcome(), engine.build.computed);
  engine._updateBossEffects(.4, outcome(), engine.build.computed);
  assert.equal(engine.hp, hp);
  engine.x += 150;
  engine._updateBossEffects(.8, outcome(), engine.build.computed);
  assert.equal(engine.hp, hp, 'escaping a clearly marked strike must work');
  engine.x = 120; engine.bossEffects = [marker()];
  engine._updateBossEffects(1.5, outcome(), engine.build.computed);
  assert.ok(engine.hp < hp, 'remaining inside the marker must hurt');
});

test('swept projectiles hit between frames, stop at lifetime, and overlapping boss fans do not one-shot', () => {
  const { engine, boss } = arena(); engine.x = 50;
  const fx = () => ({ kind: 'bolt', owner: boss, x: 0, y: 0, vx: 500, vy: 0, age: 0, life: .1, radius: 4, dmg: 25 });
  const hp = engine.hp; engine.bossEffects = [fx(), fx(), fx()];
  engine._updateBossEffects(.2, outcome(), engine.build.computed);
  const damage = hp - engine.hp;
  assert.ok(damage > 0 && damage <= 25, 'one fan must not apply three simultaneous overlapping impacts');
  engine.x = 75; engine.bossEffects = [fx()]; const after = engine.hp;
  engine._updateBossEffects(.4, outcome(), engine.build.computed);
  assert.equal(engine.hp, after, 'a projectile cannot move past its expired endpoint');
  engine.x = 1000; engine.remotePlayers = [{ id: 'guest', scene: 'surface', x: 50, y: 0 }];
  engine.bossEffects = [fx(), fx(), fx()]; engine.coopEvents = [];
  engine._updateBossEffects(.2, outcome(), engine.build.computed);
  assert.equal(engine.coopEvents.filter(e => e.player === 'guest').length, 1);
});

test('the Archivist has its own scaling, patterns and working phase reset', () => {
  const e = world(), dungeon = new ArchiveDungeon();
  dungeon.enter(e); dungeon.spawnWave(); dungeon.spawnWave(); dungeon.spawnWave();
  const boss = dungeon.engine.enemies[0];
  assert.equal(boss.id, 'archive_3_0'); assert.equal(boss.visualVariant, 'archivist');
  assert.equal(boss.maxHp, 1250 + boss.lv * 90);
  assert.equal(getBossCombatProfile(boss).label, 'THE FINAL SENTENCE');
  const first = createBossSpecialEffects(boss, { x: 0, y: 80 });
  boss.attackPattern = 1;
  const second = createBossSpecialEffects(boss, { x: 0, y: 80 });
  assert.notDeepEqual(first, second);
  assert.ok(second.filter(fx => fx.delay > 0).length >= 3);
  boss.hp = 1; dungeon.engine._updateBossPhase(boss);
  assert.equal(boss.bossPhase, 3);
  dungeon.engine._resetEnemy(boss);
  assert.equal(boss.bossPhase, 1); assert.equal(boss.hp, boss.maxHp);
});

test('all bosses patrol real seeded arenas on dry ground before combat', () => {
  for (const seed of [1, 42, 842109]) {
    const e = new WorldEngine(new WorldSketchMap(seed));
    e.enemies = e.enemies.filter(m => m.isBoss); e.adventurers = [];
    const positions = e.enemies.map(m => ({ x: m.x, y: m.y }));
    for (let i = 0; i < 100; i++) e.update(.05, i * .05, idle);
    for (const [i, boss] of e.enemies.entries()) {
      assert.ok(Math.hypot(boss.x - positions[i].x, boss.y - positions[i].y) > 12, `${seed}: ${boss.kind} stays rooted`);
      assert.ok(Math.hypot(boss.x - boss.homeX, boss.y - boss.homeY) < 80);
      assert.equal(e.worldMap.isWater(boss.x, boss.y), false);
      assert.equal(e.worldMap.isCliffBlocked(boss.x, boss.y), false);
    }
  }
});

test('bosses strafe between attacks but keep their feet planted during the cue and release', () => {
  for (const kind of ['warden_boss', 'dragon', 'spider_boss', 'lich_boss', 'golem_boss', 'hydra_boss', 'reaper_boss', 'behemoth_boss']) {
    const { engine, boss } = arena(kind);
    boss.atkCooldown = 10; boss.specialCooldown = 10; boss.engaged = true;
    for (let i = 0; i < 40; i++) engine.update(.05, i * .05, idle);
    assert.ok(Math.hypot(boss.x, boss.y) > 10, kind + ' does not reposition');
    assert.ok(Math.hypot(boss.x - boss.homeX, boss.y - boss.homeY) < getBossCombatProfile(boss).leash);
    engine._startBossAttack(boss, true, null);
    const x = boss.x, y = boss.y;
    for (let i = 0; i < 10; i++) engine.update(.05, 2 + i * .05, idle);
    assert.equal(boss.x, x); assert.equal(boss.y, y);
    assert.equal(boss.specialWindup, true);
  }
});

test('abandoned bosses physically return home and guests never simulate arena movement', () => {
  const { engine, boss } = arena(); boss.x = 100;
  engine._returnBossToArena(boss);
  assert.equal(boss.x, 100, 'reset teleports immediately');
  engine.x = 1300;
  engine.update(.05, .05, idle);
  assert.ok(boss.x < 100 && boss.x > 95, 'return must be a bounded walking step');
  for (let i = 0; i < 100 && boss.returningHome; i++) engine.update(.05, i * .05, idle);
  assert.equal(boss.returningHome, false);
  assert.ok(Math.hypot(boss.x - boss.homeX, boss.y - boss.homeY) < 2);
  engine.coopGuest = true;
  const x = boss.x, y = boss.y;
  engine.update(1, 10, idle);
  assert.equal(boss.x, x); assert.equal(boss.y, y);
});
