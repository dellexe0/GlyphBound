import test from 'node:test';
import assert from 'node:assert/strict';
import { horseGaitSpec, sampleHorseFoot, sampleHorseGait, getHorseStride } from '../src/entities/HorseGait.js';
import { VisualMotion } from '../src/engine/VisualMotion.js';
import { buildHeroKnight3D } from '../src/entities/Ascii3DModels.js';

const TAU = Math.PI * 2;
const almost = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) < eps, `${a} != ${b}`);
const phases = Array.from({ length: 160 }, (_, i) => i / 160 * TAU);

test('horse gaits distinguish four-beat walking, diagonal trotting and a leading gallop with suspension', () => {
  const touches = spec => spec.offsets.map(p => ((-p % 1) + 1) % 1);
  const walk = horseGaitSpec(.3, 0), trot = horseGaitSpec(.82, 0), run = horseGaitSpec(1, 1);
  assert.deepEqual(touches(walk), [0, .5, .25, .75]);
  assert.deepEqual(touches(trot), [0, .5, .5, 0]);
  const order = touches(run).map((p, i) => [p, i]).sort((a, b) => a[0] - b[0]);
  assert.deepEqual(order.map(p => p[1]), [1, 0, 3, 2], 'hind pair leads and the near foreleg lands last');
  assert.equal(run.weights[3], 1);
  assert.ok(40 / getHorseStride(40 / 180, 0) > 1 && 40 / getHorseStride(40 / 180, 0) < 1.6, 'walking should not shuffle at running cadence');
  assert.ok(148 / trot.stride > 2 && 148 / trot.stride < 2.6, 'a normal mounted trot needs a readable, unhurried cycle');
  assert.ok(225 / run.stride > 2 && 225 / run.stride < 2.7, 'gallop speed comes from a longer stride instead of frenetic feet');
  for (const activity of [.16, .3, .55, .82, 1]) for (const gallop of [0, .3, .6, 1]) {
    const s = horseGaitSpec(activity, gallop);
    almost(s.weights.reduce((a, b) => a + b, 0), 1);
    assert.ok(s.duty >= .28 && s.duty <= .70);
  }
  let flight = 0;
  for (const phase of phases) {
    const p = sampleHorseGait(phase, { activity: 1, gallop: 1 });
    if (p.legs.every(l => !l.foot.contact)) { flight++; assert.ok(p.bodyBob > .4, 'the body should rise in suspension'); }
  }
  assert.ok(flight > 10, 'gallop needs a visible suspension interval');
});

test('a planted hoof travels backwards exactly one stride per phase and returns on a C1 lifted arc', () => {
  for (const [activity, gallop] of [[.3, 0], [.82, 0], [1, .5], [1, 1]]) {
    const s = horseGaitSpec(activity, gallop), f = p => sampleHorseFoot(p, s.duty, s.stride, s.lift);
    const h = 1e-6;
    for (const p of [.01, s.duty * .3, s.duty * .8]) {
      almost((f(p + h).x - f(p - h).x) / (2 * h), -s.stride, 1e-5);
      assert.equal(f(p).lift, 0);
    }
    for (const join of [0, s.duty, 1]) for (const key of ['x', 'lift']) {
      const left = (f(join)[key] - f(join - h)[key]) / h;
      const right = (f(join + h)[key] - f(join)[key]) / h;
      assert.ok(Math.abs(left - right) < .02, `${key} snaps at ${join}`);
    }
    almost(f(0).x, f(1).x); almost(f(0).lift, f(1).lift);
    almost(f((1 + s.duty) * .5).lift, s.lift);
    for (let i = 0; i < 100; i++) assert.ok(f(i / 100).lift >= 0);
  }
});

test('four anatomical limbs keep lower bone lengths, opposing carpus/hock folds and ground contact', () => {
  for (const activity of [0, .25, .82, 1]) for (const gallop of [0, .5, 1]) for (const phase of phases) {
    const p = sampleHorseGait(phase, { activity, gallop, turnLean: .7, elapsed: .4 });
    assert.equal(p.legs.length, 4);
    for (const l of p.legs) {
      almost(Math.hypot(l.top.x - l.joint.x, l.top.z - l.joint.z), l.rear ? 9.2 : 8.8);
      almost(Math.hypot(l.fetlock.x - l.joint.x, l.fetlock.z - l.joint.z), l.rear ? 8.2 : 8.0);
      const dx = l.fetlock.x - l.top.x, dz = l.fetlock.z - l.top.z;
      const bend = dx * (l.joint.z - l.top.z) - dz * (l.joint.x - l.top.x);
      assert.ok(l.rear ? bend < 0 : bend > 0, 'fore and hind knees must not invert');
      assert.ok(l.hoof.z >= 1.05);
      if (l.foot.contact || activity === 0) almost(l.hoof.z, 1.05);
      for (const joint of [l.root, l.top, l.joint, l.fetlock, l.hoof]) assert.ok(Object.values(joint).every(Number.isFinite));
    }
  }
});

test('joint poses close over a full cycle and change continuously across the gait blend', () => {
  const points = pose => pose.legs.flatMap(l => ['root', 'top', 'joint', 'fetlock', 'hoof'].flatMap(k => [l[k].x, l[k].y, l[k].z]));
  for (const activity of [.16, .4, .82, 1]) for (const gallop of [0, .4, .6, 1]) {
    const a = points(sampleHorseGait(0, { activity, gallop })), b = points(sampleHorseGait(TAU, { activity, gallop }));
    a.forEach((v, i) => almost(v, b[i]));
    for (const phase of phases) {
      const before = points(sampleHorseGait(phase - 1e-5, { activity, gallop }));
      const after = points(sampleHorseGait(phase + 1e-5, { activity, gallop }));
      before.forEach((v, i) => assert.ok(Math.abs(v - after[i]) < .01, 'a joint jumps between neighbouring poses'));
    }
  }
  for (const phase of [0, .7, 2.1, 4.3]) for (let i = 1; i <= 1000; i++) {
    const before = points(sampleHorseGait(phase, { activity: .82, gallop: (i - 1) / 1000 }));
    const after = points(sampleHorseGait(phase, { activity: .82, gallop: i / 1000 }));
    assert.ok(Math.max(...before.map((v, n) => Math.abs(v - after[n]))) < 1, 'gait transition rephases a hoof abruptly');
  }
});

test('distance-driven horse cadence locks stance feet to the ground at real walking, trotting and galloping speeds', () => {
  for (const [speed, gallopBlend] of [[40, 0], [148, 0], [225, 1]]) {
    const motion = new VisualMotion(), actor = { x: 0, y: 0, moving: true, mounted: true, gallopBlend };
    let time = 0, state = motion.sample(actor, time, { referenceSpeed: 180 });
    for (let i = 1; i <= 250; i++) {
      actor.x += speed / 60; time = i / 60;
      state = motion.sample(actor, time, { referenceSpeed: 180 });
    }
    let locked = 0;
    for (let i = 0; i < 160; i++) {
      const oldX = actor.x, old = sampleHorseGait(state.visualGaitPhase, { activity: state.visualMove, gallop: gallopBlend });
      actor.x += speed / 240; time += 1 / 240;
      state = motion.sample(actor, time, { referenceSpeed: 180 });
      const pose = sampleHorseGait(state.visualGaitPhase, { activity: state.visualMove, gallop: gallopBlend });
      old.legs.forEach((l, n) => {
        if (l.foot.contact && pose.legs[n].foot.contact && Math.abs(l.foot.phase - pose.legs[n].foot.phase) < .1) {
          almost(oldX + l.hoof.x, actor.x + pose.legs[n].hoof.x, 1e-5); locked++;
        }
      });
      assert.deepEqual(motion.sample(actor, time, { referenceSpeed: 180 }), state, 'reflection sampling advances the horse twice');
      almost(getHorseStride(state.visualMove, gallopBlend), pose.spec.stride);
    }
    assert.ok(locked > 100);
  }
});

test('horse material treatment remains separate from rider materials and follows animated joints', () => {
  const shapes = [], b = Object.fromEntries(['addEllipsoid', 'addBox', 'addCapsule', 'addTri'].map(name => [name, (...args) => shapes.push({ name, args })]));
  buildHeroKnight3D(b, { showMountBody: true, showRiderBody: false, isMoving: true, moveBlend: .82, gaitPhase: 1.3 });
  const mats = shapes.map(s => s.args.find(a => a && typeof a === 'object'));
  assert.ok(mats.every(m => m.surfaceStyle === 2));
  for (const family of [1, 3, 4, 7, 8]) assert.ok(mats.some(m => m.surfaceMaterial === family));
  assert.ok(shapes.length < 150, 'the articulated horse should stay within a small primitive budget');
});
