import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldEngine } from '../src/world/WorldEngine.js';
import { WorldSketchMap } from '../src/world/WorldSketchMap.js';
import { CREATURE_CATALOG } from '../src/entities/ModelCatalog.js';

const world = seed => new WorldEngine(new WorldSketchMap(seed || 842109));
const idle = { forward: 0, right: 0, sprint: false };

test('all fourteen creature species actually spawn, safely and deterministically', () => {
  for (const seed of [1, 42, 842109]) {
    const e = world(seed), kinds = new Set(e.enemies.filter(m => !m.isBoss).map(m => m.kind));
    for (const kind of Object.keys(CREATURE_CATALOG)) assert.ok(kinds.has(kind), `${seed}: ${kind} never spawns`);
    for (const m of e.enemies.filter(m => !m.isBoss)) {
      assert.ok(!e.worldMap.isWater(m.homeX, m.homeY));
      assert.ok(!e.worldMap.isCliffBlocked(m.homeX, m.homeY));
      assert.ok(Math.hypot(m.homeX - e.x, m.homeY - e.y) >= 230);
    }
    assert.deepEqual(e.enemies.map(m => [m.kind, m.x, m.y]), world(seed).enemies.map(m => [m.kind, m.x, m.y]));
  }
});

test('bleed boss kills grant gold, guaranteed relic, XP and flask exactly once', () => {
  const e = world(), boss = e.enemies.find(m => m.isBoss);
  e.enemies = [boss]; boss.hp = .01; boss.bleedTimer = 2; boss.bleedDps = 10;
  e.flasks = 0;
  const gold = e.build.gold, result = e.update(.05, .05, idle);
  assert.equal(boss.alive, false); assert.equal(result.xpGained, boss.xpReward);
  assert.equal(e.build.gold - gold, 12 + boss.lv * 8 + 120);
  assert.equal(e.lootDrops.length, 1); assert.equal(e.lootDrops[0].item.rarity, 'relic');
  assert.equal(e.flasks, 1); assert.equal(e.kills, 1); assert.ok(e.defeatedBosses.has(boss.id));
  e._defeatEnemy(boss); e._applyHeroHit(boss, 2);
  assert.equal(e.lootDrops.length, 1); assert.equal(e.kills, 1);
});

test('boss rage is reversible across wipes and respawns', () => {
  const e = world(), boss = e.enemies.find(m => m.isBoss);
  e.enemies = [boss]; const speed = boss.speed, dmg = boss.dmg;
  for (let i = 0; i < 3; i++) {
    boss.hp = boss.maxHp * .49; e._applyHeroHit(boss, .01);
    assert.equal(boss.speed, Math.round(speed * 1.24)); assert.equal(boss.dmg, Math.round(dmg * 1.25));
    boss.bleedTimer = 3; e.handlePlayerDeath();
    assert.equal(boss.speed, speed); assert.equal(boss.dmg, dmg); assert.equal(boss.bleedTimer, 0);
    assert.equal(boss.hp, boss.maxHp); assert.equal(e.vx, 0); assert.ok(e.evadeIframeTimer > 0);
  }
});

test('ranged creatures launch avoidable projectiles instead of instant remote damage', () => {
  for (const kind of ['skeleton_archer', 'ash_wraith', 'ember_imp', 'cultist']) {
    const e = world(), enemy = e.enemies.find(m => m.kind === kind);
    assert.ok(enemy, kind);
    e.enemies = [enemy]; enemy.x = e.x + 110; enemy.y = e.y;
    enemy.windup = .01; const hp = e.hp;
    e.update(.02, .02, idle);
    assert.equal(e.hp, hp, kind + ' hits instantly');
    assert.equal(e.bossEffects.length, 1); assert.equal(e.bossEffects[0].kind, 'bolt');
    assert.ok(Math.hypot(e.bossEffects[0].vx, e.bossEffects[0].vy) > 150);
    e.y += 150;
    for (let i = 0; i < 35; i++) e._updateBossEffects(.05, { damageToPlayer: 0 }, e.build.computed);
    assert.equal(e.hp, hp, kind + ' projectile cannot be dodged');
  }
});

test('boss specials aimed at a guest still create shared projectiles', () => {
  const e = world(), boss = e.enemies.find(m => m.kind === 'dragon');
  e.enemies = [boss]; e.x = boss.x + 300; e.y = boss.y;
  e.remotePlayers = [{ id: 'guest', x: boss.x + 40, y: boss.y + 20, scene: 'surface' }];
  boss.windup = .01; boss.specialWindup = true;
  e.update(.02, .02, idle);
  assert.ok(e.bossEffects.length > 0);
  assert.equal(e.coopEvents.filter(x => x.kind === 'hurt').length, 0);
});
