import test from 'node:test';
import assert from 'node:assert/strict';
import { VisualMotion } from '../src/engine/VisualMotion.js';

test('locomotion fades in and out without resetting the gait at every stop', () => {
  const motion = new VisualMotion(), actor = { x: 0, y: 0, dirX: 1, moving: false };
  motion.sample(actor, 0);
  actor.moving = true;
  let s;
  for (let i = 1; i <= 20; i++) { actor.x += 1.5; s = motion.sample(actor, i / 60); }
  assert.ok(s.visualMove > .9 && s.visualMove < 1);
  const phase = s.visualGaitPhase;
  actor.moving = false;
  const stop = motion.sample(actor, 21 / 60);
  assert.ok(stop.visualMove > .5 && stop.visualMove < s.visualMove);
  assert.ok(stop.visualGaitPhase >= phase);
  for (let i = 22; i <= 75; i++) s = motion.sample(actor, i / 60);
  assert.ok(s.visualMove < .001);
});

test('heading takes the short path around the angle seam and reflections do not double step', () => {
  const motion = new VisualMotion(), actor = { x: 0, y: 0, moving: true };
  motion.sample(actor, 0, { yaw: Math.PI - .02 });
  actor.x = 1;
  const s = motion.sample(actor, 1 / 60, { yaw: -Math.PI + .02 });
  assert.ok(Math.abs(s.visualYaw - Math.PI) < .04);
  assert.deepEqual(motion.sample(actor, 1 / 60, { yaw: -Math.PI + .02 }), s);
});

test('teleports do not create giant strides and attack recovery blends rather than snapping', () => {
  const motion = new VisualMotion(), actor = { x: 0, y: 0, dirX: 1, animState: 'idle' };
  motion.sample(actor, 0); actor.x = 5000;
  assert.equal(motion.sample(actor, .02).visualGaitPhase, 0);
  actor.animState = 'windup'; actor.windup = 1;
  for (let i = 2; i <= 15; i++) motion.sample(actor, i * .02);
  actor.animState = 'strike'; actor.windup = 0; actor.strikeTimer = .22;
  const strike = motion.sample(actor, .32);
  assert.equal(strike.visualAttackProgress, .5);
  actor.animState = 'idle'; actor.strikeTimer = 0;
  const recovery = motion.sample(actor, .34);
  assert.ok(recovery.visualStrike > 0 && recovery.visualStrike < strike.visualStrike);
  assert.ok(recovery.visualAttackProgress > strike.visualAttackProgress);
});
