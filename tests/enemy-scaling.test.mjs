import test from 'node:test';
import assert from 'node:assert/strict';
import { scaleEnemyToLevel, scaleWorldEnemies } from '../src/world/EnemyScaling.js';
import { configureBoss } from '../src/world/BossCombat.js';
import { WorldEngine } from '../src/world/WorldEngine.js';
import { WorldSketchMap } from '../src/world/WorldSketchMap.js';
import { captureGame, restoreGame } from '../src/rpg/SaveGame.js';
import { Campaign } from '../src/rpg/Campaign.js';
const mob = (lv = 1) => ({ lv, maxHp: 100 + lv * 24, hp: 100 + lv * 24, dmg: 16 + lv * 3, armor: lv * 5, speed: 62, xpReward: 50, alive: true, x: 1000, y: 0 });

test('enemy levels, HP, damage, armour and rewards grow from immutable regional baselines', () => {
  const early = mob(1), late = mob(18), base = { ...early };
  assert.ok(scaleEnemyToLevel(early, 12)); scaleEnemyToLevel(late, 12);
  assert.equal(early.lv, 12); assert.equal(late.lv, 29);
  for (const key of ['maxHp', 'dmg', 'armor', 'xpReward']) assert.ok(early[key] > base[key], key);
  const stats = { ...early };
  assert.equal(scaleEnemyToLevel(early, 12), false);
  assert.deepEqual({ ...early }, stats);
  const direct = mob(1); scaleEnemyToLevel(direct, 25); scaleEnemyToLevel(early, 25);
  assert.equal(early.maxHp, direct.maxHp); assert.equal(early.dmg, direct.dmg);
});

test('level ups never heal a wounded opponent, buff a live fight or resurrect the dead', () => {
  const enemy = mob(); enemy.hp = 40;
  assert.equal(scaleEnemyToLevel(enemy, 8), false); assert.equal(enemy.hp, 40);
  enemy.hp = enemy.maxHp; enemy.engaged = true;
  assert.equal(scaleEnemyToLevel(enemy, 8), false);
  enemy.engaged = false; enemy.alive = false; enemy.hp = 0;
  assert.equal(scaleEnemyToLevel(enemy, 8), false); assert.equal(enemy.hp, 0);
  enemy.alive = true; enemy.hp = enemy.maxHp;
  assert.equal(scaleEnemyToLevel(enemy, enemy.pendingScaleLevel), true); assert.equal(enemy.lv, 8);
});

test('scaling preserves boss phase factors without stacking them', () => {
  const boss = { ...mob(5), kind: 'warden_boss', isBoss: true };
  configureBoss(boss); scaleEnemyToLevel(boss, 10);
  const hp = boss.maxHp, dmg = boss.baseDmg, speed = boss.baseSpeed;
  boss.bossPhase = 3; boss.enraged = true; boss.hp = boss.maxHp;
  scaleEnemyToLevel(boss, 11);
  assert.ok(boss.maxHp > hp); assert.ok(boss.baseDmg > dmg);
  assert.equal(boss.dmg, Math.round(boss.baseDmg * 1.48));
  assert.equal(boss.speed, Math.round(boss.baseSpeed * 1.38));
  assert.ok(boss.baseSpeed >= speed);
});

test('nearby encounters defer changes and co-op guests never set authoritative stats', () => {
  const world = { build: { level: 10 }, x: 0, y: 0, enemies: [mob(), { ...mob(), x: 30 }] };
  assert.equal(scaleWorldEnemies(world), 1); assert.equal(world.enemies[1].lv, 1);
  world.x = -1000; assert.equal(scaleWorldEnemies(world), 1);
  world.coopGuest = true; world.build.level = 30;
  assert.equal(scaleWorldEnemies(world), 0); assert.equal(world.enemies[0].lv, 10);
});

test('archive waves already scaled at creation use their creation level as the anchor', () => {
  const enemy = mob(12), originalHp = enemy.maxHp;
  const world = { sceneId: 'archive', build: { level: 12 }, x: 0, y: 0, enemies: [enemy] };
  assert.equal(scaleWorldEnemies(world), 0); assert.equal(enemy.maxHp, originalHp);
  world.build.level = 13; scaleWorldEnemies(world);
  assert.equal(enemy.lv, 13); assert.ok(enemy.maxHp > originalHp);
});

test('the host uses the strongest present party member, not players in another scene', () => {
  const enemy = mob();
  const world = { build: { level: 2 }, x: 0, y: 0, enemies: [enemy], remotePlayers: [{ scene: 'surface', lv: 8 }, { scene: 'archive', lv: 40 }] };
  scaleWorldEnemies(world); assert.equal(enemy.lv, 8);
});

test('actual level ups and save restoration apply the same enemy progression', () => {
  const world = new WorldEngine(new WorldSketchMap(842109));
  const enemy = world.enemies.find(e => !e.isBoss && Math.hypot(e.x - world.x, e.y - world.y) > 500);
  const nativeLevel = enemy.lv;
  world.grantXp(world.build.xpToNext);
  assert.equal(enemy.lv, nativeLevel + 1);
  const restored = new WorldEngine(new WorldSketchMap(842109));
  assert.ok(restoreGame(restored, captureGame(world, new Campaign())));
  const copy = restored.enemies.find(e => e.id === enemy.id);
  assert.equal(copy.lv, enemy.lv); assert.equal(copy.maxHp, enemy.maxHp); assert.equal(copy.dmg, enemy.dmg);
  assert.equal(copy.xpReward, enemy.xpReward);
});
