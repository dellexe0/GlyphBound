import test from 'node:test';
import assert from 'node:assert/strict';
import { Ascii3DBuffer } from '../src/engine/Ascii3DRasterizer.js';
import { buildHeroKnight3D, buildBaseMob3D, buildBoss3D, hexToRgb } from '../src/entities/Ascii3DModels.js';
import { CREATURE_CATALOG, BOSS_MODEL_FRAMES, getEntityModelFrame } from '../src/entities/ModelCatalog.js';

const kinds = [...Object.keys(CREATURE_CATALOG), ...Object.keys(BOSS_MODEL_FRAMES), 'archivist'];
function creature(kind, angle, state = 'idle') {
  return { id: kind === 'archivist' ? 'archive_3_0' : kind, kind: kind === 'archivist' ? 'lich_boss' : kind,
    dirX: Math.cos(angle), dirY: Math.sin(angle), phase: 0.7, alive: true, moving: true,
    animState: state, windup: state.includes('windup') ? 0.5 : 0, strikeTimer: 0.2, isElite: false };
}
function draw(buffer, entity, time = 1.7) {
  (BOSS_MODEL_FRAMES[entity.kind] ? buildBoss3D : buildBaseMob3D)(buffer, entity, time);
}

function recorder() {
  const shapes = [];
  const buffer = Object.fromEntries(['addEllipsoid', 'addCapsule', 'addBox', 'addTri'].map(name => [name, (...args) => {
    for (const value of args) {
      if (typeof value === 'number') assert.ok(Number.isFinite(value), `${name}: non-finite coordinate`);
      else if (value && typeof value === 'object') {
        for (const channel of ['r', 'g', 'b', 'typeId', 'emissive', 'sizeBias']) assert.ok(Number.isFinite(value[channel]), `${name}: invalid ${channel}`);
      }
    }
    shapes.push({ name, args });
  }]));
  return { buffer, shapes };
}

test('all creature and boss poses emit finite geometry with distinct species skeletons', () => {
  const signatures = new Set();
  for (const kind of kinds) {
    for (const state of ['idle', 'walk', 'windup', 'special_windup', 'strike', 'special', 'stagger']) {
      for (const angle of [0, Math.PI / 2, Math.PI]) {
        const { buffer, shapes } = recorder();
        draw(buffer, creature(kind, angle, state));
        assert.ok(shapes.length >= 12, `${kind} has no complete model`);
        if (state === 'idle' && angle === 0) signatures.add(JSON.stringify(shapes));
      }
    }
  }
  assert.equal(signatures.size, kinds.length, 'every species, including the Archivist, needs its own geometry');
});

test('model frames retain complete silhouettes through attacks, rotations and water reflections', () => {
  for (const kind of kinds) for (const mirror of [false, true]) {
    const entity = creature(kind, 0), frame = getEntityModelFrame(entity);
    const span = frame.span;
    for (const state of ['idle', 'special_windup', 'special']) for (const angle of [0, Math.PI / 4, Math.PI / 2, Math.PI * 1.5]) {
      Object.assign(entity, creature(kind, angle, state));
      const buffer = new Ascii3DBuffer(100, 100, span * 2, span * 2, mirror);
      draw(buffer, entity);
      const minY = -span * (mirror ? 0.24 : 0.72), maxY = minY + span;
      let pixels = 0, cropped = 0;
      for (let i = 0; i < buffer.len; i++) if (buffer.depth[i] < 1e8) {
        pixels++;
        const x = buffer.originX + (i % buffer.cols + 0.5) * buffer.stepX;
        const y = buffer.originY + (Math.floor(i / buffer.cols) + 0.5) * buffer.stepY;
        if (x < -span / 2 || x > span / 2 || y < minY || y > maxY) cropped++;
        for (const array of ['nx', 'ny', 'nz', 'ar', 'ag', 'ab', 'wz']) assert.ok(Number.isFinite(buffer[array][i]));
      }
      assert.ok(pixels > 12, `${kind} rasterized empty`);
      assert.equal(cropped, 0, `${kind} clips at ${angle} in ${state}, mirror=${mirror}`);
    }
  }
});

test('north-facing creatures rotate exactly north instead of northeast', () => {
  const { buffer, shapes } = recorder();
  buildBaseMob3D(buffer, { kind: 'skeleton', dirX: 0, dirY: 1, alive: true, phase: 0 }, 0);
  assert.ok(Math.abs(shapes[0].args[0]) < 1e-8);
  assert.ok(Math.abs(shapes[0].args[1] + 1.5) < 1e-8);
});

test('hero, rider and horse support independent previews, gallop and every equipment material', () => {
  for (const [isMounted, showMountBody, showRiderBody] of [[true, true, true], [false, false, true], [true, true, false]]) {
    for (const id of ['iron', 'silver', 'emberstone', 'blooderon']) {
      const { buffer, shapes } = recorder();
      buildHeroKnight3D(buffer, { isMounted, showMountBody, showRiderBody, armorMaterial: { id, hex: '#8c979a' },
        isMoving: true, headingYaw: Math.PI / 2, elapsed: 1, gaitPhase: 0.7, gallopBlend: 1, slashProgress: 0.4 });
      assert.ok(shapes.length > 40);
    }
  }
});

test('invalid material colours fall back to a finite, usable metal', () => {
  for (const value of [undefined, null, '', '#nope!!', 24, {}, '#12345g']) assert.ok(hexToRgb(value).every(Number.isFinite));
  assert.deepEqual(hexToRgb('#ff8040'), [1, 128 / 255, 64 / 255]);
});
