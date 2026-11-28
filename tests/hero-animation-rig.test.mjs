import test from 'node:test';
import assert from 'node:assert/strict';
import { Ascii3DBuffer, flushBakedStaticCells } from '../src/engine/Ascii3DRasterizer.js';
import { buildHeroKnight3D, emitPureAscii3DSprite } from '../src/entities/Ascii3DModels.js';
import { HERO_ANIMATIONS, sampleHeroAnimation } from '../src/entities/HeroAnimation.js';
import { HERO_MODEL_FRAMES } from '../src/entities/ModelCatalog.js';
import { normalizeHeroPose, solveHeroLimb, rotateHeroPoint } from '../src/entities/HeroRig.js';

const foot = { isMounted: false, showMountBody: false, showRiderBody: true };
const clips = Object.values(HERO_ANIMATIONS);
const phases = [0, .125, .25, .375, .5, .625, .75, .875, 1];
const distance = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
const close = (a, b, label, epsilon = 1e-8) => assert.ok(Math.abs(a - b) < epsilon, `${label}: ${a} versus ${b}`);

function geometry(options = {}) {
  const shapes = [];
  const buffer = Object.fromEntries(['addEllipsoid', 'addCapsule', 'addBox', 'addTri']
    .map(name => [name, (...args) => shapes.push({ name, args })]));
  buildHeroKnight3D(buffer, { ...foot, ...options });
  return shapes;
}

function optionsFor(clip, phase, extra = {}) {
  const mounted = Boolean(clip.mounted);
  return { ...foot, isMounted: mounted, showMountBody: mounted,
    animationPose: sampleHeroAnimation(clip.id, phase, { mounted }), ...extra };
}

function numericGeometry(shapes) {
  return shapes.flatMap(shape => shape.args.filter(value => typeof value === 'number'));
}

function bones(shapes, upperRadius, lowerRadius) {
  return shapes.filter(shape => shape.name === 'addCapsule'
    && shape.args[6] === upperRadius && shape.args[7] === lowerRadius)
    .map(shape => ({ start: shape.args.slice(0, 3), end: shape.args.slice(3, 6) }));
}

function boots(shapes) {
  return shapes.filter(shape => shape.name === 'addEllipsoid'
    && shape.args[3] === 2.2 && shape.args[4] === 1.28 && shape.args[5] === .95);
}

test('the protagonist is shield-free in ordinary, equipment-preview and explicit animation poses', () => {
  for (const mounted of [false, true]) {
    for (const animationPose of [null, sampleHeroAnimation(mounted ? 'mountedIdle' : 'idle', .37, { mounted })]) {
      const options = { isMounted: mounted, showMountBody: mounted, animationPose };
      const ordinary = geometry(options);
      const weaponPreview = geometry({ ...options, previewFocusSlot: 'Weapon' });
      // Weapon focus previously hid the kite shield while retaining this same
      // sword. The complete hero must now have exactly that unobstructed rig.
      assert.deepEqual(ordinary, weaponPreview, 'a shield remains on the ordinary protagonist');
      assert.ok(!ordinary.some(shape => shape.name === 'addBox'
        && shape.args[3] === .7 && shape.args[4] === 3 && shape.args[5] === 4.2), 'old kite-shield slab remains');
      assert.equal(bones(ordinary, 1.75, 1.3).length, 2, 'the shield removal also removed an upper arm');
      assert.equal(bones(ordinary, 1.45, 1.1).length, 2, 'the shield removal also removed a forearm');
    }
  }
});

test('larger animation bounds pad empty cells without resampling the original glyph surfaces', () => {
  const rounded = value => typeof value === 'number' ? Math.round(value * 1e6) / 1e6 : value;
  const capture = (frame, zoom, mounted, mirror, padded) => {
    const glyphs = [], bakedGlyphs = [];
    const rendererFor = calls => ({
      drawLitGlyph(...args) { calls.push(['lit', ...args.map(rounded)]); },
      drawGlyph(...args) { calls.push(['plain', ...args.map(rounded)]); },
      drawOccluder() {}
    });
    let grid, baked;
    emitPureAscii3DSprite({ renderer: rendererFor(glyphs),
    toScreenX: x => x * zoom, toScreenY: y => y * zoom,
    cols: frame.cols, rows: frame.rows, worldSpan: padded ? frame.span : frame.samplingSpan,
    samplingSpan: frame.samplingSpan, surfaceDetail: 1, enableMultiSize: true, isReflection: mirror,
    buildModel(buffer) {
      buildHeroKnight3D(buffer, { ...foot, isMounted: mounted, showMountBody: mounted });
      baked = buffer.bakeStaticCells();
      grid = { cols: buffer.cols, rows: buffer.rows, stepX: buffer.stepX, stepY: buffer.stepY,
        originX: buffer.originX, originY: buffer.originY,
        surfaces: baked.cells.map(cell => [
          cell.lxLocal, cell.ly, cell.wx, cell.wy, cell.wz, cell.nx, cell.ny, cell.nz,
          cell.surfaceStyle, cell.surfaceMaterial, cell.ch, cell.footprint
        ].map(rounded)) };
    } });
    flushBakedStaticCells(baked, { renderer: rendererFor(bakedGlyphs),
      toScreenX: x => x * zoom, toScreenY: y => y * zoom,
      cellScreenSize: grid.stepX * 1.92 * zoom });
    return { ...grid, glyphs, bakedGlyphs };
  };
  for (const mounted of [false, true]) for (const mirror of [false, true]) for (const zoom of [1.38, 3]) {
    const frame = mounted ? HERO_MODEL_FRAMES.mounted : HERO_MODEL_FRAMES.foot;
    const base = capture(frame, zoom, mounted, mirror, false), padded = capture(frame, zoom, mounted, mirror, true);
    const label = `mounted=${mounted}, reflection=${mirror}, zoom=${zoom}`;
    assert.ok(padded.cols > base.cols && padded.rows > base.rows, `${label}: animation bounds have no added room`);
    close(padded.stepX, base.stepX, `${label}: changed horizontal pitch`);
    close(padded.stepY, base.stepY, `${label}: changed vertical pitch`);
    const padX = (base.originX - padded.originX) / base.stepX;
    const padY = (base.originY - padded.originY) / base.stepY;
    close(padX, Math.round(padX), `${label}: shifted horizontal grid phase`);
    close(padY, Math.round(padY), `${label}: shifted vertical grid phase`);
    assert.equal(padded.surfaces.length, base.surfaces.length, `${label}: padding added or removed idle surface hits`);
    for (let i = 0; i < base.surfaces.length; i++) {
      assert.deepEqual(padded.surfaces[i], base.surfaces[i], `${label}: padding changed surface hit ${i}`);
    }
    // Include font-bank flag, letters, size, color, world-space lighting data
    // and projected positions. Only the surrounding empty raster may grow.
    assert.equal(padded.glyphs.length, base.glyphs.length, `${label}: padding added or removed rendered glyphs`);
    for (let i = 0; i < base.glyphs.length; i++) {
      assert.deepEqual(padded.glyphs[i], base.glyphs[i], `${label}: padding changed rendered glyph ${i}`);
    }
    assert.equal(padded.bakedGlyphs.length, base.bakedGlyphs.length, `${label}: padding changed cached glyph coverage`);
    for (let i = 0; i < base.bakedGlyphs.length; i++) {
      assert.deepEqual(padded.bakedGlyphs[i], base.bakedGlyphs[i], `${label}: padding changed cached glyph ${i}`);
    }
  }
});

test('rig helpers preserve anatomical lengths, handle unreachable targets and rotate rigidly', () => {
  for (const start of [[0, 0, 0], [3, -4, 17]]) {
    for (const target of [start, [100, -100, 40], [2, 1, -5], [-1, -3, 3]]) {
      for (const pole of [start, [0, 0, -1], [-3, 10, 0]]) {
        const limb = solveHeroLimb(start, target, 6.2, 5.7, pole);
        assert.ok([...limb.start, ...limb.joint, ...limb.end].every(Number.isFinite));
        close(distance(limb.start, limb.joint), 6.2, 'helper upper arm');
        close(distance(limb.joint, limb.end), 5.7, 'helper forearm');
        assert.ok(distance(limb.start, limb.end) <= 11.9, 'an unreachable hand stretches the bones');
      }
    }
  }
  const a = [3, -2, 9], b = [-4, 6, 3];
  close(distance(rotateHeroPoint(a, [.4, -.18, .15], [1, 3, 8]),
    rotateHeroPoint(b, [.4, -.18, .15], [1, 3, 8])), distance(a, b), 'rigid torso rotation');
  const invalid = normalizeHeroPose({ root: [Infinity, -Infinity, NaN], head: [NaN], leftHand: [NaN],
    rightFoot: [0, 0, -9], grip: Infinity });
  assert.ok(Object.values(invalid).flat().every(Number.isFinite), 'untrusted pose fields corrupt the raster');
  assert.equal(invalid.rightFoot[2], 0, 'a malformed pose sinks the foot beneath the ground');
  assert.deepEqual(normalizeHeroPose({ leftFoot: [2, 1, 3], rightFoot: [-2, 1, 2] }, true).leftFoot, [0, 0, 0]);
});

test('every catalog clip animates real geometry with finite distinct trajectories', () => {
  assert.ok(clips.length > 20, 'the catalog regressed to a small set of animations');
  const trajectories = new Map();
  for (const clip of clips) {
    const samples = phases.map(phase => numericGeometry(geometry(optionsFor(clip, phase))));
    assert.ok(samples.every(sample => sample.length > 200), `${clip.id}: missing body geometry`);
    assert.ok(samples.flat().every(Number.isFinite), `${clip.id}: non-finite model coordinates`);
    assert.ok(samples.every(sample => sample.length === samples[0].length), `${clip.id}: body topology changes mid-clip`);
    const travel = Math.max(...samples.map(sample => Math.max(...sample.map((v, i) => Math.abs(v - samples[0][i])))));
    assert.ok(travel > .03, `${clip.id}: pose metadata never moves the rendered rig`);
    const fingerprint = samples.map(sample => sample.map(v => v.toFixed(5)).join(',')).join('|');
    assert.ok(!trajectories.has(fingerprint), `${clip.id} is a duplicate of ${trajectories.get(fingerprint)}`);
    trajectories.set(fingerprint, clip.id);
  }
});

test('every animated arm retains connected 6.2/5.7 bones through turns and body lean', () => {
  for (const clip of clips) for (const phase of phases) for (const headingYaw of [0, .79, 2.4]) {
    const shapes = geometry(optionsFor(clip, phase, { headingYaw, isMoving: true, moveBlend: .85,
      turnLean: -.65, gaitPhase: phase * Math.PI * 2, elapsed: phase * 2 }));
    const upper = bones(shapes, 1.75, 1.3), lower = bones(shapes, 1.45, 1.1);
    assert.equal(upper.length, 2, `${clip.id}: missing shoulder chain`);
    assert.equal(lower.length, 2, `${clip.id}: missing wrist chain`);
    for (let side = 0; side < 2; side++) {
      close(distance(upper[side].start, upper[side].end), 6.2, `${clip.id}/${phase}: upper arm`);
      close(distance(lower[side].start, lower[side].end), 5.7, `${clip.id}/${phase}: forearm`);
      close(distance(upper[side].end, lower[side].start), 0, `${clip.id}/${phase}: disconnected elbow`);
    }
  }
});

test('a fully engaged supporting hand reaches the real sword hilt without stretched arms', () => {
  for (const clip of clips) for (let step = 0; step <= 200; step++) {
    const phase = step / 200, options = optionsFor(clip, phase);
    if (options.animationPose.grip < 1 - 1e-8) continue;
    const shapes = geometry(options), lower = bones(shapes, 1.45, 1.1);
    const blade = shapes.find(shape => shape.name === 'addCapsule'
      && shape.args[6] === 1.05 && shape.args[7] === .12);
    assert.ok(blade, `${clip.id}: missing physical blade`);
    const hand = blade.args.slice(0, 3), tip = blade.args.slice(3, 6), length = distance(hand, tip);
    const support = hand.map((v, i) => v - (tip[i] - v) / length * 3.15);
    close(distance(lower[0].end, support), 0, `${clip.id}/${phase}: free hand misses the hilt`, 1e-5);
  }
});

test('foot animations keep both 9.2/9.2 leg bones and stationary idle feet on the ground', () => {
  for (const clip of clips.filter(clip => !clip.mounted)) for (const phase of phases) {
    const shapes = geometry(optionsFor(clip, phase, { isMoving: true, moveBlend: 1, gaitPhase: phase * Math.PI * 2 }));
    const upper = bones(shapes, 2.25, 1.8), lower = bones(shapes, 1.65, 1.15);
    assert.equal(upper.length, 2); assert.equal(lower.length, 2);
    for (let side = 0; side < 2; side++) {
      close(distance(upper[side].start, upper[side].end), 9.2, `${clip.id}/${phase}: upper leg`);
      close(distance(lower[side].start, lower[side].end), 9.2, `${clip.id}/${phase}: lower leg`);
      close(distance(upper[side].end, lower[side].start), 0, `${clip.id}/${phase}: disconnected knee`);
    }
  }
  for (const id of ['idle', 'combatIdle', 'restIdle']) for (const phase of phases) for (const elapsed of [0, .7, 2.6]) {
    const posedBoots = boots(geometry({ animationPose: sampleHeroAnimation(id, phase), elapsed }));
    assert.equal(posedBoots.length, 2);
    for (const [side, boot] of posedBoots.entries()) {
      close(boot.args[0], 1, `${id}: idle boot slides forward`);
      close(boot.args[1], side ? 3 : -3, `${id}: idle boot slides sideways`);
      close(boot.args[2] - boot.args[5], .25, `${id}: idle sole floats or sinks`);
    }
  }
});

test('every clip retains its complete silhouette in catalog frames through rotations and reflections', () => {
  const failures = [];
  for (const clip of clips) {
    const frame = clip.mounted ? HERO_MODEL_FRAMES.mounted : HERO_MODEL_FRAMES.foot;
    const samplePhases = [...new Set([.15, .35, .5, .65, .85, ...clip.keys.map(key => key.time)])];
    for (const phase of samplePhases) for (let angle = 0; angle < 8; angle++) for (const mirror of [false, true]) for (const activity of [0, 1]) {
      const buf = new Ascii3DBuffer(196, 196, frame.span * 2, frame.span * 2, mirror);
      buildHeroKnight3D(buf, optionsFor(clip, phase, { headingYaw: angle * Math.PI / 4,
        isMoving: Boolean(activity), moveBlend: activity, gallopBlend: clip.mounted ? activity : 0,
        turnLean: activity ? (angle % 2 ? -1 : 1) : 0, gaitPhase: phase * Math.PI * 2 }));
      const top = -frame.span * (mirror ? .24 : .72);
      let occupied = 0, clipped = 0;
      for (let i = 0; i < buf.len; i++) if (buf.depth[i] < 1e8) {
        occupied++;
        const x = buf.originX + (i % buf.cols + .5) * buf.stepX;
        const y = buf.originY + (Math.floor(i / buf.cols) + .5) * buf.stepY;
        if (Math.abs(x) > frame.span / 2 || y < top || y > top + frame.span) clipped++;
        for (const channel of ['wx', 'wy', 'wz', 'nx', 'ny', 'nz']) {
          assert.ok(Number.isFinite(buf[channel][i]), `${clip.id}: invalid raster ${channel}`);
        }
      }
      assert.ok(occupied > 30, `${clip.id}: empty rendered silhouette`);
      if (clipped) failures.push(`${clip.id} phase=${phase} yaw=${angle}/4pi mirror=${mirror} activity=${activity} hits=${clipped}`);
    }
  }
  assert.equal(failures.length, 0, `actual raster hits escaped a catalog frame:\n${failures.slice(0, 30).join('\n')}`);
});
