import test from 'node:test';
import assert from 'node:assert/strict';
import { Ascii3DBuffer } from '../src/engine/Ascii3DRasterizer.js';
import { buildHeroKnight3D } from '../src/entities/Ascii3DModels.js';

const modes = [
  { name: 'knight', span: 80, isMounted: false, showMountBody: false, showRiderBody: true },
  { name: 'stallion', span: 102, isMounted: false, showMountBody: true, showRiderBody: false },
  { name: 'rider', span: 108, isMounted: true, showMountBody: true, showRiderBody: true }
];

function geometry(options) {
  const shapes = [];
  const buffer = Object.fromEntries(['addEllipsoid', 'addCapsule', 'addBox', 'addTri'].map(name => [name, (...args) => shapes.push({ name, args })]));
  buildHeroKnight3D(buffer, options);
  return shapes;
}

test('new knight and stallion silhouettes fit their frames through gallop, sword swings and reflections', () => {
  for (const mode of modes) for (const mirror of [false, true]) {
    for (const yaw of [0, Math.PI / 4, Math.PI / 2, Math.PI * .75, Math.PI, Math.PI * 1.25, Math.PI * 1.5, Math.PI * 1.75]) {
      for (const pose of [0, .125, .2, .375, .5, .625, .75, .875]) {
        const span = mode.span;
        const buf = new Ascii3DBuffer(150, 150, span * 2, span * 2, mirror);
        buildHeroKnight3D(buf, { ...mode, headingYaw: yaw, isMoving: true, gaitPhase: pose * Math.PI * 2,
          gallopBlend: 1, turnLean: mirror ? -1 : 1, slashProgress: pose, elapsed: 1.4 });
        const minY = -span * (mirror ? .24 : .72);
        let occupied = 0, clipped = 0, detailed = 0;
        for (let i = 0; i < buf.len; i++) if (buf.depth[i] < 1e8) {
          occupied++;
          if (buf.surfaceStyle[i] === 1) detailed++;
          const x = buf.originX + (i % buf.cols + .5) * buf.stepX;
          const y = buf.originY + (Math.floor(i / buf.cols) + .5) * buf.stepY;
          if (Math.abs(x) > span / 2 || y < minY || y > minY + span) clipped++;
          for (const channel of ['wx', 'wy', 'wz', 'nx', 'ny', 'nz', 'ar', 'ag', 'ab', 'em', 'sz']) assert.ok(Number.isFinite(buf[channel][i]), `${mode.name} has invalid ${channel}`);
          assert.ok(Math.abs(Math.hypot(buf.nx[i], buf.ny[i], buf.nz[i]) - 1) < .001, 'invalid surface normal affects directional lighting');
        }
        assert.ok(occupied > 25, `${mode.name} is empty`);
        if (!mode.showRiderBody) assert.equal(detailed, 0, 'the horse received rider-only materials');
        else assert.ok(detailed > 10, 'armor details disappeared during animation or rotation');
        assert.equal(clipped, 0, `${mode.name} clips: yaw=${yaw}, pose=${pose}, reflection=${mirror}`);
      }
    }
  }
});

test('standing knight retains an adult head scale, a tapered waist and separate long legs', () => {
  const shapes = [];
  const buf = Object.fromEntries(['addEllipsoid', 'addCapsule', 'addBox', 'addTri'].map(name => [name, (...args) => shapes.push({ name, args })]));
  buildHeroKnight3D(buf, { isMounted: false, showMountBody: false, showRiderBody: true });
  const ellipsoids = shapes.filter(s => s.name === 'addEllipsoid');
  const coif = ellipsoids.find(s => s.args[2] > 37 && s.args[3] === 2.9 && s.args[4] === 2.7);
  assert.ok(coif, 'the closed helmet must retain a complete adult head volume');
  const headTop = coif.args[2] + coif.args[5];
  const headBottom = coif.args[2] - coif.args[5];
  assert.ok(headTop / (headTop - headBottom) > 5, 'oversized childlike head');
  const greaves = shapes.filter(s => s.name === 'addCapsule' && s.args[2] > 7 && s.args[2] < 12 && s.args[5] === 2);
  assert.equal(greaves.length, 2, 'two separate lower legs');
  assert.ok(greaves.every(s => Math.abs(s.args[1]) > s.args[6] && s.args[2] - s.args[5] > 5));
  const waist = shapes.find(s => s.name === 'addBox' && s.args[2] > 22 && s.args[2] < 24 && s.args[4] > 3 && s.args[5] < 1);
  const chest = ellipsoids.find(s => s.args[2] > 27 && s.args[2] < 30 && s.args[4] > 5 && s.args[5] > 4);
  assert.ok(waist && chest && waist.args[4] < chest.args[4] * .8, 'the waist must narrow below the chest');
  assert.ok(chest.args[4] * 2 >= 10 && chest.args[4] * 2 <= 12, 'adult athletic chest, neither emaciated nor barrel-shaped');
  assert.ok(headTop > 39 && waist.args[4] * 2 < 8.2, 'retain the tall figure and a defined waist');
  const visor = shapes.find(s => s.name === 'addBox' && s.args[6]?.surfaceMaterial === 5 && s.args[2] > 37);
  assert.ok(visor && Math.max(visor.args[6].r, visor.args[6].g, visor.args[6].b) < .1,
    'a recessed opaque visor must separate the bright helm from its dark face');
});

test('stallion has four independent hooves, long shins and an elevated head', () => {
  const shapes = [];
  const buf = Object.fromEntries(['addEllipsoid', 'addCapsule', 'addBox', 'addTri'].map(name => [name, (...args) => shapes.push({ name, args })]));
  buildHeroKnight3D(buf, { isMounted: false, showMountBody: true, showRiderBody: false });
  const feet = shapes.filter(s => s.name === 'addEllipsoid' && s.args[2] < 2 && s.args[5] === 1.05);
  assert.equal(feet.length, 4);
  assert.equal(new Set(feet.map(s => `${s.args[0]}:${s.args[1]}`)).size, 4, 'hooves overlap in model space');
  const shins = shapes.filter(s => s.name === 'addCapsule' && s.args[2] >= 12 && s.args[2] <= 16 && s.args[5] === 4.4);
  assert.equal(shins.length, 4);
  assert.ok(shins.every(s => s.args[2] - s.args[5] > s.args[6] * 5));
  const muzzle = shapes.find(s => s.name === 'addEllipsoid' && s.args[3] === 2 && s.args[4] === 2.05);
  const barrel = shapes.find(s => s.name === 'addEllipsoid' && s.args[3] === 13.5);
  assert.ok(muzzle && barrel && muzzle.args[2] > barrel.args[2] + 10, 'the head must sit proudly above the back');
});

test('a full sword attack returns to rest continuously, including the preparation and follow-through boundaries', () => {
  const vertices = progress => geometry({ isMounted: false, showMountBody: false, showRiderBody: true, slashProgress: progress })
    .flatMap(s => s.args.filter(v => typeof v === 'number'));
  const idle = vertices(0), recovered = vertices(1);
  assert.equal(idle.length, recovered.length);
  assert.ok(idle.every((v, i) => Math.abs(v - recovered[i]) < 1e-8), 'sword teleports when its timer expires');
  for (const progress of [.2, .57, .76]) {
    const epsilon = 1e-5, left = vertices(progress - epsilon), mid = vertices(progress), right = vertices(progress + epsilon);
    for (let i = 0; i < mid.length; i++) {
      const inVelocity = (mid[i] - left[i]) / epsilon;
      const outVelocity = (right[i] - mid[i]) / epsilon;
      assert.ok(Math.abs(inVelocity - outVelocity) < .2, `joint ${i} snaps at attack progress ${progress}`);
    }
  }
});

test('hooves have continuous contact-to-swing motion, full-cycle continuity and a distinct gallop', () => {
  const hooves = (phase, gallopBlend, moveBlend = 1) => geometry({ isMounted: false, showMountBody: true, showRiderBody: false,
    gaitPhase: phase, moveBlend, gallopBlend, elapsed: 0 }).filter(s => s.name === 'addEllipsoid'
      && s.args[3] === 1.8 && s.args[4] === 1.25 && s.args[5] === 1.05).flatMap(s => s.args.slice(0, 3));
  for (const gallop of [0, .4, 1]) {
    const first = hooves(0, gallop), last = hooves(Math.PI * 2, gallop);
    assert.ok(first.every((v, i) => Math.abs(v - last[i]) < 1e-8));
    let previous = first;
    for (let step = 1; step <= 240; step++) {
      const next = hooves(step * Math.PI / 120, gallop);
      assert.ok(next.every((v, i) => Math.abs(v - previous[i]) < 1.3), 'a hoof jumps between poses');
      previous = next;
    }
  }
  const walk = hooves(1, 0), gallop = hooves(1, 1);
  assert.ok(walk.some((v, i) => Math.abs(v - gallop[i]) > 2), 'walk and gallop have the same gait');
  const still = hooves(0, 1, 0), otherPhase = hooves(2.6, 1, 0);
  assert.ok(still.every((v, i) => Math.abs(v - otherPhase[i]) < 1e-8), 'a stopped horse keeps stepping');
});
