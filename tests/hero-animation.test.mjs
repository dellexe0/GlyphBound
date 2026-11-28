import test from 'node:test';
import assert from 'node:assert/strict';
import { HERO_ANIMATIONS, sampleHeroAnimation, HeroAnimator } from '../src/entities/HeroAnimation.js';

const vectors = ['root', 'torso', 'head', 'leftHand', 'rightHand', 'sword', 'leftFoot', 'rightFoot'];
const angular = new Set(['torso', 'head', 'sword']);
const wrap = n => ((n + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
const channels = p => [...vectors.flatMap(k => p[k]), p.grip, p.cape];
const difference = (a, b) => vectors.flatMap(k => a[k].map((v, i) => angular.has(k) ? wrap(v - b[k][i]) : v - b[k][i]))
  .concat(a.grip - b.grip, a.cape - b.cape);
const distance = (a, b) => Math.hypot(...difference(a, b));
const near = (a, b, epsilon = 1e-8) => assert.ok(Math.abs(a - b) <= epsilon, `${a} differs from ${b}`);
const footBase = sampleHeroAnimation('idle', 0);
const mountedBase = sampleHeroAnimation('mountedIdle', 0);

test('the curated library has over sixty complete, immutable motion sheets', () => {
  assert.ok(Object.keys(HERO_ANIMATIONS).length >= 60);
  assert.ok(Object.isFrozen(HERO_ANIMATIONS));
  for (const [id, clip] of Object.entries(HERO_ANIMATIONS)) {
    assert.equal(id, clip.id);
    assert.ok(clip.label.length > 5, `${id} needs a readable label`);
    assert.ok(clip.duration >= .35 && clip.duration <= 5, id);
    assert.ok(clip.keys.length >= 4, `${id} is an empty gesture`);
    assert.ok(Object.isFrozen(clip) && Object.isFrozen(clip.keys));
    near(clip.keys[0].time, 0); near(clip.keys.at(-1).time, 1);
    for (let i = 0; i < clip.keys.length; i++) {
      const key = clip.keys[i];
      if (i) assert.ok(key.time > clip.keys[i - 1].time, id);
      for (const channel of vectors) assert.equal(key[channel].length, 3, `${id} ${channel}`);
      assert.ok(Object.isFrozen(key.rightHand), id);
    }
    if (clip.hitPhase !== undefined) assert.ok(clip.hitPhase > .15 && clip.hitPhase < .8, id);
  }
});

test('every one-shot returns exactly to the same shield-free rest pose', () => {
  for (const [id, clip] of Object.entries(HERO_ANIMATIONS)) if (!clip.loop) {
    assert.deepEqual(sampleHeroAnimation(id, 0), clip.mounted ? mountedBase : footBase, `${id} starts displaced`);
    assert.deepEqual(sampleHeroAnimation(id, 1), clip.mounted ? mountedBase : footBase, `${id} finishes displaced`);
    assert.deepEqual(sampleHeroAnimation(id, -2), sampleHeroAnimation(id, 0), id);
    assert.deepEqual(sampleHeroAnimation(id, 9), sampleHeroAnimation(id, 1), id);
    assert.deepEqual(sampleHeroAnimation(id, 1, { mounted: true }), mountedBase, `${id} mounted recovery`);
  }
  assert.deepEqual(footBase.rightHand, [7.0067, 6.5422, -8.2]);
  assert.deepEqual(footBase.leftHand, [4, -7.2, -8.5]);
  assert.deepEqual(footBase.sword, [.8, -.168, 0]);
  assert.deepEqual(mountedBase.sword, [1.2, -.327, 0]);
});

test('every interpolated pose respects reach, grounded feet, adult root and torso limits', () => {
  for (const [id, clip] of Object.entries(HERO_ANIMATIONS)) for (const mounted of [false, true]) {
    for (let i = 0; i <= 240; i++) {
      const pose = sampleHeroAnimation(id, i / 240, { mounted });
      assert.ok(channels(pose).every(Number.isFinite), `${id} has a nonfinite channel`);
      for (const [key, side] of [['rightHand', 1], ['leftHand', -1]]) {
        const v = pose[key], reach = Math.hypot(v[0], v[1] - side * 5.9, v[2] + 1.2);
        assert.ok(reach <= 11.8, `${id} ${key} reaches ${reach}`);
      }
      assert.ok(Math.abs(pose.root[0]) <= 2.5 && Math.abs(pose.root[1]) <= 2.5, id);
      assert.ok(pose.root[2] >= -5 && pose.root[2] <= .2, `${id} leaves the hip envelope`);
      assert.ok(Math.abs(pose.torso[0]) <= .6 && Math.abs(pose.torso[1]) <= .180001 && Math.abs(pose.torso[2]) <= .15, id);
      assert.ok(Math.abs(pose.head[0]) <= .7 && Math.abs(pose.head[1]) <= .45 && Math.abs(pose.head[2]) <= .2, id);
      assert.ok(pose.leftFoot[2] >= 0 && pose.rightFoot[2] >= 0, `${id} sinks a foot`);
      assert.ok(pose.grip >= -1e-9 && pose.grip <= 1 + 1e-9, `${id} grip exceeds its range`);
      if (mounted || clip.mounted) {
        assert.deepEqual(pose.leftFoot, [0, 0, 0], `${id} pulls a foot out of its stirrup`);
        assert.deepEqual(pose.rightFoot, [0, 0, 0], `${id} pulls a foot out of its stirrup`);
        assert.ok(Math.abs(pose.root[0]) <= 1.1 && Math.abs(pose.root[1]) <= .8 && pose.root[2] >= -.8, `${id} unseats the rider`);
      }
    }
  }
});

test('cubic motion is C1 at authored keys and cyclic boundaries, with shortest angular joins', () => {
  const h = 1e-6;
  for (const [id, clip] of Object.entries(HERO_ANIMATIONS)) {
    for (const key of clip.keys.slice(1, -1)) {
      const p = key.time, mid = sampleHeroAnimation(id, p);
      const left = difference(mid, sampleHeroAnimation(id, p - h));
      const right = difference(sampleHeroAnimation(id, p + h), mid);
      for (let i = 0; i < left.length; i++) assert.ok(Math.abs((left[i] - right[i]) / h) < .03, `${id} velocity snaps at ${p}, channel ${i}`);
    }
    const first = sampleHeroAnimation(id, 0), last = sampleHeroAnimation(id, 1);
    assert.ok(distance(first, last) < 1e-9, `${id} is not closed`);
    const startVelocity = difference(sampleHeroAnimation(id, h), first).map(v => v / h);
    const endVelocity = difference(last, sampleHeroAnimation(id, 1 - h)).map(v => v / h);
    for (let i = 0; i < startVelocity.length; i++) {
      if (clip.loop) assert.ok(Math.abs(startVelocity[i] - endVelocity[i]) < .03, `${id} loop join channel ${i}`);
      else assert.ok(Math.abs(startVelocity[i]) < .02 && Math.abs(endVelocity[i]) < .02, `${id} does not settle channel ${i}`);
    }
    // Angular comparison is intentional: a full blade revolution has identical
    // orientations at ±pi even though its numeric representation wraps there.
    for (let i = 1; i <= 200; i++) assert.ok(distance(sampleHeroAnimation(id, i / 200), sampleHeroAnimation(id, (i - 1) / 200)) < 2.2, `${id} teleports`);
  }
});

test('clip counts represent different gestures, not copies or tiny phase-shifted breathing', () => {
  const fingerprints = new Set();
  for (const [id, clip] of Object.entries(HERO_ANIMATIONS)) {
    const samples = [.13, .27, .43, .59, .76, .89].map(p => sampleHeroAnimation(id, p));
    const signature = samples.flatMap(channels).map(v => v.toFixed(3)).join(',');
    assert.ok(!fingerprints.has(signature), `${id} duplicates another clip`);
    fingerprints.add(signature);
    assert.ok(Math.max(...samples.map(p => distance(p, sampleHeroAnimation(id, 0)))) > .1, `${id} has no readable gesture`);
    if (clip.group === 'attack') assert.ok(Math.max(...samples.map(p => distance(p, footBase))) > 8, `${id} is not an attack`);
  }
  const attacks = Object.values(HERO_ANIMATIONS).filter(c => c.group === 'attack' && !c.mounted);
  assert.equal(attacks.length, 10);
  for (let a = 0; a < attacks.length; a++) for (let b = a + 1; b < attacks.length; b++) {
    // Read the whole gesture, including early preparation: fast heavy attacks
    // intentionally strike before .3 seconds and have a long settling tail.
    const separation = Array.from({ length: 17 }, (_, i) => (i + 1) / 18)
      .reduce((sum, p) => sum + distance(sampleHeroAnimation(attacks[a].id, p), sampleHeroAnimation(attacks[b].id, p)), 0) / 17;
    assert.ok(separation > 2.5, `${attacks[a].id} merely relabels ${attacks[b].id}`);
  }
  assert.equal(Object.values(HERO_ANIMATIONS).filter(c => c.group === 'ambient').length, 10);
});

test('each regular sword strike makes contact before the next accepted attack can restart it', () => {
  for (const clip of Object.values(HERO_ANIMATIONS).filter(c => c.group === 'attack')) {
    assert.ok(clip.duration * clip.hitPhase <= .3, `${clip.id} winds up past the regular attack cooldown`);
    assert.ok(clip.keys.some(k => Math.abs(k.time - clip.hitPhase) < 1e-9), `${clip.id} has stale contact metadata`);
  }
});

test('sampling cannot mutate the catalog or advance an animator, even in two render passes', () => {
  const animator = new HeroAnimator();
  animator.play('attackSlashRight'); animator.update(.23);
  const state = animator.state(), a = animator.sample(), b = animator.sample();
  assert.deepEqual(a, b); assert.notEqual(a, b); assert.notEqual(a.rightHand, b.rightHand);
  assert.deepEqual(animator.state(), state);
  const clean = sampleHeroAnimation('attackSlashRight', .5);
  const corrupted = sampleHeroAnimation('attackSlashRight', .5);
  corrupted.rightHand[0] = 999; corrupted.root[2] = -999;
  assert.deepEqual(sampleHeroAnimation('attackSlashRight', .5), clean);
  a.root[0] = 999;
  assert.deepEqual(animator.sample(), b);
});

test('events finish before locomotion, respect priority, and accept consecutive same-priority combos', () => {
  const animator = new HeroAnimator();
  assert.equal(animator.play('not-a-motion'), false);
  assert.equal(animator.play('attackSlashRight', { priority: 40 }), true);
  animator.update(.2, { moving: true, speed: 104 });
  assert.equal(animator.id, 'attackSlashRight');
  assert.equal(animator.play('idle', { priority: 0 }), false);
  assert.equal(animator.play('attackSlashLeft', { priority: 40 }), true);
  assert.equal(animator.time, 0);
  assert.equal(animator.play('attackSlashLeft', { restart: false, priority: 40 }), false);
  assert.equal(animator.play('hitFront', { priority: 70 }), true);
  assert.equal(animator.play('attackThrust', { priority: 40 }), false);
  animator.update(HERO_ANIMATIONS.hitFront.duration + .05, { moving: true, speed: 104 });
  assert.equal(animator.id, 'run');
  assert.ok(animator.time > 0);
});

test('crossfades preserve the exact outgoing pose and keep moving it during the blend', () => {
  const animator = new HeroAnimator();
  animator.play('attackSlashRight'); animator.update(.24);
  const outgoing = animator.sample();
  animator.play('hitLeft', { priority: 70 });
  assert.ok(distance(animator.sample(), outgoing) < 1e-12, 'event interrupt snaps on its first frame');
  animator.update(.001);
  assert.ok(distance(animator.sample(), outgoing) < .3, 'crossfade starts discontinuously');
  animator.update(.14);
  assert.equal(animator.state().blend, 1);
  assert.ok(distance(animator.sample(), sampleHeroAnimation('hitLeft', animator.progress)) < 1e-9);
});

test('elapsed simulation time, not rendering or update partition, drives playback', () => {
  const coarse = new HeroAnimator(), fine = new HeroAnimator();
  coarse.play('attackHeavyCleave'); fine.play('attackHeavyCleave');
  coarse.update(.93, { moving: true, speed: 104 });
  for (let i = 0; i < 93; i++) { fine.update(.01, { moving: true, speed: 104 }); fine.sample(); fine.sample(); }
  near(coarse.time, fine.time); assert.equal(coarse.id, fine.id);
  assert.ok(distance(coarse.sample(), fine.sample()) < 1e-9);
  // The comparison also crosses an event end and its outgoing fade.
  coarse.update(.8); for (let i = 0; i < 80; i++) fine.update(.01);
  assert.equal(coarse.id, fine.id); near(coarse.time, fine.time);
  assert.ok(distance(coarse.sample(), fine.sample()) < 1e-8);
});

test('locomotion selects start, walk, run, sprint, stop, combat guard and directional turns', () => {
  const animator = new HeroAnimator();
  animator.update(.1, { moving: true, speed: 20 }); assert.equal(animator.id, 'start');
  animator.update(.4); assert.equal(animator.id, 'walk');
  animator.update(.2, { speed: 104 }); assert.equal(animator.id, 'run');
  animator.update(.2, { speed: 148 }); assert.equal(animator.id, 'sprint');
  animator.update(.1, { moving: false, speed: 0 }); assert.equal(animator.id, 'stop');
  animator.update(.5, { combat: true }); assert.equal(animator.id, 'combatIdle');
  animator.update(.1, { combat: false, turnRate: -1 }); assert.equal(animator.id, 'turnLeft');
  animator.update(1.8, { turnRate: 0 });
  animator.update(.1, { turnRate: 1 }); assert.equal(animator.id, 'turnRight');
});

test('quiet idles rotate through ten vignettes with several seconds between gestures', () => {
  const animator = new HeroAnimator(), seen = new Set();
  let previous = 'idle', lastAmbientEnd = -100, starts = 0;
  for (let frame = 0; frame < 2200; frame++) {
    animator.update(.1);
    const current = HERO_ANIMATIONS[animator.id];
    if (current.group === 'ambient') {
      seen.add(animator.id);
      if (previous === 'idle') { assert.ok(frame * .1 - lastAmbientEnd >= 6, 'ambient gestures spam every frame'); starts++; }
    } else if (HERO_ANIMATIONS[previous].group === 'ambient') lastAmbientEnd = frame * .1;
    previous = animator.id;
  }
  assert.equal(seen.size, 10); assert.ok(starts >= 10);
  animator.update(.1, { combat: true });
  assert.equal(animator.id, 'combatIdle');
});

test('rest has a deliberate kneel handoff, held breathing and a separate rise', () => {
  const animator = new HeroAnimator();
  animator.update(.1, { resting: true }); assert.equal(animator.id, 'restKneel');
  animator.update(1); assert.equal(animator.id, 'restIdle');
  animator.update(5); assert.equal(animator.id, 'restIdle');
  assert.ok(animator.sample().root[2] < -4, 'rest should hold its kneeling pose');
  animator.update(.1, { resting: false }); assert.equal(animator.id, 'restRise');
  animator.update(1); assert.equal(animator.id, 'idle');
});

test('parries chain into a guard recovery without suppressing a fresh attack', () => {
  const animator = new HeroAnimator();
  animator.play('parryHigh');
  animator.update(HERO_ANIMATIONS.parryHigh.duration + .04, { combat: true });
  assert.equal(animator.id, 'guardRecover');
  assert.equal(animator.play('attackRiposte', { priority: 40 }), true);
  assert.equal(animator.id, 'attackRiposte');
});

test('mounted locomotion, actions and state serialization preserve the seated contract', () => {
  const animator = new HeroAnimator();
  animator.update(0, { mounted: true }); assert.equal(animator.id, 'mountedIdle');
  for (const [speed, gallopBlend, expected] of [[40, 0, 'mountedWalk'], [148, 0, 'mountedTrot'], [175, .4, 'mountedCanter'], [225, 1, 'mountedGallop']]) {
    animator.update(.3, { moving: true, speed, gallopBlend }); assert.equal(animator.id, expected);
  }
  animator.play('attackSlashRight', { priority: 40 }); assert.equal(animator.id, 'mountedSlashRight');
  animator.update(.3);
  const state = animator.serialize(); assert.equal(state.id, animator.id); near(state.progress, state.time / HERO_ANIMATIONS[state.id].duration);
  assert.ok(distance(animator.sample(), sampleHeroAnimation(state.id, state.progress, { mounted: true })) < 1e-9);
  animator.play('flask', { priority: 50 }); assert.equal(animator.id, 'mountedFlask');
  animator.update(.3); assert.deepEqual(animator.sample().leftFoot, [0, 0, 0]);
  animator.play('hitBack', { priority: 70 }); animator.update(.3);
  assert.deepEqual(animator.sample().rightFoot, [0, 0, 0]);
  assert.ok(animator.sample().root[2] >= -.8);
});

test('invalid progress and time cannot contaminate a pose with NaNs', () => {
  for (const p of [NaN, Infinity, -Infinity, undefined]) assert.ok(channels(sampleHeroAnimation('attackThrust', p)).every(Number.isFinite));
  assert.deepEqual(sampleHeroAnimation('unknown', .5), sampleHeroAnimation('idle', .5));
  const animator = new HeroAnimator();
  animator.update(NaN); animator.update(-3); animator.update(Infinity);
  assert.ok(channels(animator.sample()).every(Number.isFinite)); near(animator.time, 0);
});

test('moving loops phase-lock to the grounded gait without changing controller time', () => {
  const moving = ['walk', 'run', 'sprint', 'mountedWalk', 'mountedTrot', 'mountedCanter', 'mountedGallop'];
  const tau = Math.PI * 2;
  for (const id of moving) {
    for (const phase of [-2.3, 0, .8, 3.1, tau, tau * 4 + 1.3]) {
      const p = ((phase / tau) % 1 + 1) % 1;
      assert.deepEqual(sampleHeroAnimation(id, .87, { gaitPhase: phase }), sampleHeroAnimation(id, p), `${id} drifts from its leg cycle`);
    }
    for (const gaitPhase of [undefined, NaN, Infinity, -Infinity]) {
      assert.deepEqual(sampleHeroAnimation(id, .37, { gaitPhase }), sampleHeroAnimation(id, .37), `${id} changed its legacy timing`);
    }
  }
  const animator = new HeroAnimator();
  animator.update(1, { moving: true, speed: 104 });
  assert.equal(animator.id, 'run');
  const state = animator.serialize(), normal = animator.sample();
  assert.ok(distance(animator.sample({ gaitPhase: tau * .23 }), sampleHeroAnimation('run', .23)) < 1e-12);
  assert.deepEqual(animator.serialize(), state);
  assert.deepEqual(animator.sample(), normal);
});

test('gait phase propagates through an outgoing gait fade while event timing stays independent', () => {
  const tau = Math.PI * 2;
  for (const [id, clip] of Object.entries(HERO_ANIMATIONS)) {
    if (['walk', 'run', 'sprint', 'mountedWalk', 'mountedTrot', 'mountedCanter', 'mountedGallop'].includes(id)) continue;
    assert.deepEqual(sampleHeroAnimation(id, .37, { gaitPhase: tau * .8 }), sampleHeroAnimation(id, .37), `${clip.id} lost its independent timing`);
  }
  const animator = new HeroAnimator();
  animator.update(1, { moving: true, speed: 104 });
  const gaitA = animator.sample({ gaitPhase: tau * .17 }), gaitB = animator.sample({ gaitPhase: tau * .68 });
  animator.play('attackThrust');
  assert.deepEqual(animator.sample({ gaitPhase: tau * .17 }), gaitA, 'outgoing gait ignores the supplied phase');
  assert.deepEqual(animator.sample({ gaitPhase: tau * .68 }), gaitB);
  animator.update(.06);
  const state = animator.serialize();
  assert.ok(distance(animator.sample({ gaitPhase: tau * .17 }), animator.sample({ gaitPhase: tau * .68 })) > .1, 'outgoing gait froze during its fade');
  assert.deepEqual(animator.serialize(), state);
  animator.update(.07);
  assert.deepEqual(animator.sample({ gaitPhase: tau * .17 }), animator.sample({ gaitPhase: tau * .68 }), 'event follows gait after its transition');
});

test('rapid movement taps smoothly reverse start, stop and turn transitions before they finish', () => {
  const animator = new HeroAnimator();
  animator.update(.05, { moving: true, speed: 100 });
  assert.equal(animator.id, 'start');
  const beforeStop = animator.sample();
  animator.update(0, { moving: false, speed: 0 });
  assert.equal(animator.id, 'stop'); near(animator.time, 0);
  assert.ok(distance(animator.sample(), beforeStop) < 1e-12, 'short-tap stop snaps');
  animator.update(.05);
  const beforeRestart = animator.sample();
  animator.update(0, { moving: true, speed: 100 });
  assert.equal(animator.id, 'start'); near(animator.time, 0);
  assert.ok(distance(animator.sample(), beforeRestart) < 1e-12, 'rapid restart snaps');
  const state = animator.serialize();
  animator.sample(); animator.sample();
  assert.deepEqual(animator.serialize(), state);
  animator.update(.05); assert.equal(animator.id, 'start');
  animator.update(.5); assert.equal(animator.id, 'run');

  for (const turnRate of [-1, 1]) {
    const turn = new HeroAnimator();
    turn.update(.05, { turnRate });
    assert.equal(turn.id, turnRate < 0 ? 'turnLeft' : 'turnRight');
    const beforeMove = turn.sample();
    turn.update(0, { moving: true, speed: 100 });
    assert.equal(turn.id, 'start');
    assert.ok(distance(turn.sample(), beforeMove) < 1e-12, 'turn cancellation snaps');
  }
});

test('rapid movement changes cannot cancel attacks, reactions or mount transitions', () => {
  for (const id of ['attackSlashRight', 'hitFront', 'mount', 'dismount']) {
    const animator = new HeroAnimator();
    animator.play(id);
    for (const moving of [true, false, true, false]) {
      animator.update(.05, { moving, speed: moving ? 100 : 0 });
      assert.equal(animator.id, id, `${id} was interrupted by movement`);
    }
    near(animator.time, .2);
  }
});
