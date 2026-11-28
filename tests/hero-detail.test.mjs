import test from 'node:test';
import assert from 'node:assert/strict';
import { Ascii3DBuffer, flushBakedStaticCells, surfaceCellFootprint } from '../src/engine/Ascii3DRasterizer.js';
import { buildHeroKnight3D, buildAdventurer3D, emitPureAscii3DSprite, matRgb } from '../src/entities/Ascii3DModels.js';
import { CHARSET } from '../src/engine/GlyphPalette.js';
import { HERO_MODEL_FRAMES } from '../src/entities/ModelCatalog.js';

const foot = { isMounted: false, showMountBody: false, showRiderBody: true };
function recorder() {
  const lit = [], plain = [], masks = [];
  return { lit, plain, masks, renderer: {
    drawLitGlyph(...args) { lit.push(args); },
    drawGlyph(...args) { plain.push(args); },
    drawOccluder(...args) { masks.push(args); }
  } };
}
function sprite({ detail = 0, zoom = 3, mirror = false, mounted = false, elapsed = 0 } = {}) {
  const record = recorder();
  let grid;
  const frame = mounted ? HERO_MODEL_FRAMES.mounted : HERO_MODEL_FRAMES.foot;
  emitPureAscii3DSprite({ renderer: record.renderer, toScreenX: x => x * zoom, toScreenY: y => y * zoom,
    cols: frame.cols, rows: frame.rows, worldSpan: frame.span, enableMultiSize: true,
    surfaceDetail: detail, isReflection: mirror, elapsed,
    buildModel(buffer) {
      buildHeroKnight3D(buffer, { ...foot, isMounted: mounted, showMountBody: mounted, elapsed });
      grid = { cols: buffer.cols, rows: buffer.rows, stepX: buffer.stepX, stepY: buffer.stepY };
    }
  });
  return { ...record, ...grid };
}

test('fine hero sampling adds real occupied armor cells while using smaller, tightly spaced glyphs', () => {
  for (const zoom of [1.38, 3, 8]) {
    const coarse = sprite({ zoom }), fine = sprite({ zoom, detail: 1 });
    const torso = sample => sample.lit.filter(a => a[11] > 20 && a[11] < 35 && Math.abs(a[9]) < 6);
    assert.ok(fine.lit.length > coarse.lit.length * 1.9, 'the detail switch only enlarged glyphs');
    assert.ok(torso(fine).length > torso(coarse).length * 2, 'armor did not gain actual surface samples');
    assert.ok(Math.max(...fine.lit.map(a => a[2])) < Math.min(...coarse.lit.map(a => a[2])), 'fine symbols must be smaller');
    for (const a of fine.lit) {
      // The font's monospace advance is .56 em. Adjacent glyphs cover one
      // horizontal sample, and vertical sample spacing is within one glyph.
      assert.ok(a[2] * .56 >= fine.stepX * zoom, 'detached horizontal armor glyphs');
      assert.ok(a[2] >= fine.stepY * zoom, 'detached vertical armor rows');
      assert.ok(a[2] >= .8 && CHARSET.includes(a[3]), 'glyph is culled or missing from the atlas');
      assert.ok(a.slice(9).every(Number.isFinite));
    }
    assert.ok(fine.lit.length < 3500 && fine.cols * fine.rows < 40000, 'unbounded hero raster budget');
    assert.ok(fine.masks.length > 20, 'the body lost its opaque silhouette');
  }
});

test('fine raster budget follows screen LOD and detail never changes default sprites', () => {
  const far = sprite({ zoom: .45 }), farFine = sprite({ zoom: .45, detail: 1 });
  assert.deepEqual([farFine.cols, farFine.rows], [far.cols, far.rows], 'distant model wastes subpixel samples');
  assert.ok(farFine.lit.every(a => a[2] >= .8), 'small armor glyphs disappear below the renderer cutoff');
  const max = sprite({ detail: 1 }), over = sprite({ detail: 100 });
  assert.deepEqual([over.cols, over.rows, over.lit.length], [max.cols, max.rows, max.lit.length]);
  const normal = sprite(), invalid = sprite({ detail: NaN });
  assert.deepEqual([invalid.cols, invalid.rows, invalid.lit.length], [normal.cols, normal.rows, normal.lit.length]);
  assert.deepEqual([normal.cols, normal.rows], [Math.round(92 * 1.8), Math.round(82 * 1.18)]);
  const rider = sprite({ mounted: true, detail: 1 });
  assert.ok(rider.cols * rider.rows < 70000 && rider.lit.length < 7000, 'mounted detail is not bounded');
});

test('rider detail is isolated from shared horse and equipment materials', () => {
  const original = { id: 'silver', hex: '#9dabbc', trim: '#d8c690' };
  const cloak = { dark: matRgb(.1, .2, .3), bright: matRgb(.2, .4, .6), barding: matRgb(.12, .3, .4) };
  const snapshot = JSON.stringify({ original, cloak });
  const shapes = [];
  const buffer = Object.fromEntries(['addEllipsoid', 'addCapsule', 'addBox', 'addTri'].map(name => [name,
    (...args) => shapes.push({ name, material: args.find(value => value && typeof value === 'object') })]));
  buildHeroKnight3D(buffer, { ...foot, armorMaterial: original, cloakTone: cloak });
  assert.ok(shapes.length >= 160, 'missing layered armor, face, cloth or joint detail');
  assert.ok(shapes.every(s => s.material.surfaceStyle === 1), 'part of the rider uses scattered oversized symbols');
  shapes.length = 0;
  buildHeroKnight3D(buffer, { showMountBody: true, showRiderBody: false, armorMaterial: original, cloakTone: cloak });
  assert.ok(shapes.length > 40 && shapes.every(s => !s.material.surfaceStyle), 'horse inherited the rider treatment');
  assert.equal(JSON.stringify({ original, cloak }), snapshot, 'shared equipment colors were mutated');
  shapes.length = 0;
  buildAdventurer3D(buffer, { mounted: false, dirX: 1, dirY: 0, styleIdx: 2 }, .5);
  assert.ok(shapes.length >= 160 && shapes.every(s => s.material.surfaceStyle === 1), 'shared adventurer mesh lost character detail');
});

test('compact armor sizing and world-space shadow metadata survive live and baked emission', () => {
  const buffer = new Ascii3DBuffer(232, 165, 80, 80);
  buildHeroKnight3D(buffer, { ...foot, swordFx: 'ember', elapsed: .2 });
  const live = recorder(), cached = recorder();
  const opts = r => ({ renderer: r, toScreenX: x => x * 3, toScreenY: y => y * 3,
    anchorX: 154, anchorY: -67, anchorZ: 12, cellScreenSize: 2, enableMultiSize: true });
  buffer.flushToAscii(opts(live.renderer));
  const baked = buffer.bakeStaticCells(154, -67, 12);
  flushBakedStaticCells(baked, opts(cached.renderer));
  assert.equal(live.lit.length, baked.cells.length);
  assert.ok(baked.cells.every(c => c.surfaceStyle === 1));
  assert.deepEqual(cached.lit.map(a => [a[2], ...a.slice(9)]), live.lit.map(a => [a[2], ...a.slice(9)]));
  const sizes = live.lit.map(a => a[2]);
  assert.ok(Math.max(...sizes) / Math.min(...sizes) < 1.07, 'armor or sword sparkle breaks body coverage');
  for (const cell of baked.cells) {
    assert.equal(cell.footprint, surfaceCellFootprint(buffer.stepX, buffer.stepY, cell.nx, cell.ny, cell.nz));
    assert.ok(cell.wz >= 12 && cell.wz < 60);
  }
  const small = recorder(); buffer.flushToAscii({ ...opts(small.renderer), cellScreenSize: .1 });
  const smallCached = recorder(); flushBakedStaticCells(baked, { ...opts(smallCached.renderer), cellScreenSize: .1 });
  assert.ok(small.lit.every(a => a[2] >= .8));
  assert.deepEqual(smallCached.lit.map(a => a[2]), small.lit.map(a => a[2]));
});

test('detail metadata resets with reused raster buffers and reflected characters remain on their own path', () => {
  const buffer = new Ascii3DBuffer(160, 150, 80, 80);
  buildHeroKnight3D(buffer, foot);
  assert.ok(buffer.surfaceStyle.some(s => s === 1));
  buffer.resize(90, 85, 102, 102);
  buildHeroKnight3D(buffer, { showMountBody: true, showRiderBody: false });
  assert.ok(buffer.surfaceStyle.subarray(0, buffer.len).every(s => s === 0), 'reused raster leaked character style into mount');
  const reflected = sprite({ detail: 1, mirror: true });
  assert.ok(reflected.plain.length > 1500);
  assert.equal(reflected.lit.length, 0);
  assert.equal(reflected.masks.length, 0);
  assert.ok(reflected.plain.every(a => a[8] === false && a.slice(0, 3).every(Number.isFinite)));
});
