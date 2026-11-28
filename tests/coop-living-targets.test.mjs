import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldEngine } from '../src/world/WorldEngine.js';
import { WorldSketchMap } from '../src/world/WorldSketchMap.js';

test('dead remote players neither keep a boss fight active nor attract a fresh attack', () => {
  const world = new WorldEngine(new WorldSketchMap(842109));
  const boss = world.enemies.find(e => e.kind === 'warden_boss');
  world.enemies = [boss]; world.adventurers = [];
  world.x = boss.x + 1000; world.y = boss.y;
  world.remotePlayers = [{ id: 'dead', hp: 0, x: boss.x + 40, y: boss.y, scene: 'surface' }];
  boss.specialCooldown = 0;
  for (let i = 0; i < 30; i++) world.update(.05, i * .05, { forward: 0, right: 0, sprint: false });
  assert.equal(boss.engaged, false); assert.equal(boss.windup, 0); assert.equal(world.bossEffects.length, 0);
});

test('shared projectiles skip dead peers but retain compatibility with older peers lacking HP', () => {
  const world = new WorldEngine(new WorldSketchMap(842109));
  world.x = 1000; world.y = 1000; world.adventurers = [];
  world.remotePlayers = [{ id: 'dead', hp: 0, x: 0, y: 0, scene: 'surface' }, { id: 'legacy', x: 0, y: 0, scene: 'surface' }];
  world.bossEffects = [{ kind: 'bolt', x: 0, y: 0, vx: 0, vy: 0, age: 0, life: 1, radius: 20, dmg: 25 }];
  world._updateBossEffects(.02, { damageToPlayer: 0 }, world.build.computed);
  assert.deepEqual(world.coopEvents.filter(e => e.kind === 'hurt').map(e => e.player), ['legacy']);
});
