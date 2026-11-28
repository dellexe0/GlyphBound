import test from 'node:test';
import assert from 'node:assert/strict';
import { drawBossEffect } from '../src/entities/BossTelegraphs.js';

function render(fx, groundZ = () => 0) {
  const points = [];
  drawBossEffect({ drawGlyph: (...args) => points.push(args) }, fx,
    { toScreenX: x => x, toScreenY: (y, z) => y - z, elapsed: 0, groundZ });
  return points;
}

test('boss shockwave marks the actual circular collision front in world space', () => {
  const fx = { kind: 'ring', x: 20, y: -15, age: .5, life: 2, maxRadius: 180, ch: '✧' };
  for (const [x, y] of render(fx)) assert.ok(Math.abs(Math.hypot(x - fx.x, y - fx.y) - 45) < 1e-8);
});

test('delayed attacks display ground warnings instead of an already active projectile', () => {
  const fx = { kind: 'bolt', x: 20, y: 30, vx: 100, vy: 0, delay: .8, warningRadius: 36, age: 0, life: 2, ch: '@' };
  const points = render(fx);
  assert.ok(points.length >= 25);
  assert.ok(points.every(p => p[3] !== '@' && p[8] === false));
  assert.equal(points.at(-1)[3], '╳');
  for (const [x, y] of points.slice(0, -1)) assert.ok(Math.abs(Math.hypot(x - fx.x, y - fx.y) - 36) < 1e-8);
});

test('boss effects follow elevated ground and retain projectile trails', () => {
  const fx = { kind: 'bolt', x: 5, y: 30, vx: 100, vy: 0, age: .5, life: 2, ch: '✦' };
  const points = render(fx, () => 12);
  assert.equal(points.length, 2);
  assert.deepEqual(points[0].slice(0, 2), [5, 18]);
  assert.deepEqual(points[1].slice(0, 2), [2, 18]);
});
