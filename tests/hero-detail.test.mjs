import test from 'node:test';
import assert from 'node:assert/strict';
import { Ascii3DBuffer, CHARACTER_SURFACE_MATERIALS, flushBakedStaticCells, surfaceCellFootprint } from '../src/engine/Ascii3DRasterizer.js';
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
      grid = { cols: buffer.cols, rows: buffer.rows, stepX: buffer.stepX, stepY: buffer.stepY,
        occupied: Array.from(buffer.depth.subarray(0, buffer.len), depth => depth < 1e8),
        baked: buffer.bakeStaticCells() };
    }
  });
  return { ...record, ...grid };
}

test('hero detail budgets readable, adjacent glyphs before adding samples at closer zoom', () => {
  const normalZoom = sprite({ zoom: 1.38, detail: 1 });
  assert.ok(normalZoom.lit.length > 300, 'normal zoom lost the armor, face and cloth detail');
  assert.ok(normalZoom.lit.every(a => a[2] >= 2.2 && a[2] <= 2.5), 'normal zoom symbols became tiny marks or oversized tiles');
  const near = sprite({ zoom: 3, detail: 1 });
  assert.ok(near.lit.every(a => a[2] >= 2.8 && a[2] <= 3.3), 'closer zoom symbols lost their readable size');
  assert.ok(near.lit.length > normalZoom.lit.length * 2.4, 'closer zoom did not add actual surface samples');
  const torso = sample => sample.lit.filter(a => a[11] > 20 && a[11] < 35 && Math.abs(a[9]) < 6);
  assert.ok(torso(near).length > torso(normalZoom).length * 2.4, 'closer armor only enlarged the same sample grid');
  for (const zoom of [1.38, 3, 8]) {
    const fine = sprite({ zoom, detail: 1 });
    for (const a of fine.lit) {
      // The font's monospace advance is .56 em. Adjacent glyphs cover one
      // horizontal sample, and vertical sample spacing is within one glyph.
      assert.ok(a[2] * .56 >= fine.stepX * zoom, 'detached horizontal armor glyphs');
      assert.ok(a[2] >= fine.stepY * zoom, 'detached vertical armor rows');
      assert.ok(a[2] >= 1.5 && CHARSET.includes(a[3]), 'glyph is unreadable or missing from the atlas');
      assert.ok(a.slice(9).every(Number.isFinite));
    }
    assert.ok(fine.lit.length < 3500 && fine.cols * fine.rows < 40000, 'unbounded hero raster budget');
    assert.ok(fine.masks.length > 20, 'the body lost its opaque silhouette');
    assert.ok(largestSurfaceComponent(fine) >= fine.lit.length * .97, 'larger glyph spacing fragmented the body or its joints');
  }
});

test('fine raster budget follows screen LOD and detail never changes default sprites', () => {
  const far = sprite({ zoom: .45 }), farFine = sprite({ zoom: .45, detail: 1 });
  assert.ok(farFine.cols < far.cols && farFine.rows < far.rows, 'distant model wastes subpixel samples');
  assert.ok(farFine.lit.length >= 50 && farFine.lit.every(a => a[2] >= 1.5), 'distant armor lost its readable silhouette');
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
  assert.deepEqual(new Set(shapes.map(s => s.material.surfaceMaterial)), new Set(Object.values(CHARACTER_SURFACE_MATERIALS)),
    'plate, mail, leather, cloth, face and hair are not distinct surfaces');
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
  assert.deepEqual(new Set(baked.cells.map(c => c.surfaceMaterial)), new Set(Object.values(CHARACTER_SURFACE_MATERIALS)));
  assert.deepEqual(cached.lit.map(a => [a[2], ...a.slice(9)]), live.lit.map(a => [a[2], ...a.slice(9)]));
  const sizes = live.lit.map(a => a[2]);
  assert.ok(Math.max(...sizes) / Math.min(...sizes) < 1.07, 'armor or sword sparkle breaks body coverage');
  for (const cell of baked.cells) {
    assert.equal(cell.footprint, surfaceCellFootprint(buffer.stepX, buffer.stepY, cell.nx, cell.ny, cell.nz));
    assert.ok(cell.wz >= 12 && cell.wz < 60);
  }
  const small = recorder(); buffer.flushToAscii({ ...opts(small.renderer), cellScreenSize: .1 });
  const smallCached = recorder(); flushBakedStaticCells(baked, { ...opts(smallCached.renderer), cellScreenSize: .1 });
  assert.ok(small.lit.every(a => a[2] >= 1.5));
  assert.deepEqual(smallCached.lit.map(a => a[2]), small.lit.map(a => a[2]));
});

test('detail metadata resets with reused raster buffers and reflected characters remain on their own path', () => {
  const buffer = new Ascii3DBuffer(160, 150, 80, 80);
  buildHeroKnight3D(buffer, foot);
  assert.ok(buffer.surfaceStyle.some(s => s === 1));
  buffer.resize(90, 85, 102, 102);
  buildHeroKnight3D(buffer, { showMountBody: true, showRiderBody: false });
  assert.ok(buffer.surfaceStyle.subarray(0, buffer.len).every(s => s === 0), 'reused raster leaked character style into mount');
  assert.ok(buffer.surfaceMaterial.subarray(0, buffer.len).every(s => s === 0), 'reused raster leaked character material into mount');
  const reflected = sprite({ detail: 1, mirror: true });
  assert.ok(reflected.plain.length > 1500);
  assert.equal(reflected.lit.length, 0);
  assert.equal(reflected.masks.length, 0);
  assert.ok(reflected.plain.every(a => a[8] === false && a.slice(0, 3).every(Number.isFinite)));
  assert.ok(reflected.plain.every(a => !' .,:;·∙∷⠶⠁⠂⠄'.includes(a[3])), 'reflection reverted to punctuation noise');
});

const MATERIAL_ALPHABETS = {
  plate: '╱╲│─[≡]◊+#▰', mail: 'oc∩∪⊙8∞&', leather: 'vx/\\X<>V+',
  cloth: 'nu/\\mwMW', face: '()cuCnUO', hair: 'sz/\\SZ≋⌁'
};

test('each visible hero material retains a varied, substantial alphabet in live and baked paths', () => {
  for (const zoom of [1.38, 3]) {
  const fine = sprite({ zoom, detail: 1 });
  assert.equal(fine.lit.length, fine.baked.cells.length);
  const counts = new Map();
  for (let i = 0; i < fine.lit.length; i++) {
    const ch = fine.lit[i][3], cell = fine.baked.cells[i];
    counts.set(ch, (counts.get(ch) || 0) + 1);
    const family = Object.keys(CHARACTER_SURFACE_MATERIALS).find(name => CHARACTER_SURFACE_MATERIALS[name] === cell.surfaceMaterial);
    assert.ok(MATERIAL_ALPHABETS[family]?.includes(ch), `${family} lost its live alphabet: ${ch}`);
    assert.ok(MATERIAL_ALPHABETS[family]?.includes(cell.ch), `${family} lost its baked alphabet: ${cell.ch}`);
  }
  for (const [family, id] of Object.entries(CHARACTER_SURFACE_MATERIALS)) {
    const cells = fine.baked.cells.filter(c => c.surfaceMaterial === id);
    const minSamples = family === 'face' ? 10 : family === 'hair' ? 12 : 20;
    assert.ok(cells.length >= minSamples, `${family} geometry disappeared at normal zoom`);
    // The normal-zoom face occupies eleven samples; four visibly different
    // curved strokes preserve its features without forcing noisy micro-cells.
    const minSymbols = family === 'face' && zoom === 1.38 ? 4 : 5;
    const liveChars = fine.lit.filter((_, i) => fine.baked.cells[i].surfaceMaterial === id).map(a => a[3]);
    const bakedChars = cells.map(c => c.ch);
    assert.ok(new Set(bakedChars).size >= minSymbols, `${family} collapsed to a repeating mark`);
    assert.ok(new Set(liveChars).size >= minSymbols,
      `${family} live shading lost material variation`);
    for (const chars of [liveChars, bakedChars]) {
      const frequency = new Map();
      for (const ch of chars) frequency.set(ch, (frequency.get(ch) || 0) + 1);
      assert.ok(Math.max(...frequency.values()) / chars.length < .5, `${family} is dominated by one symbol`);
    }
  }
  assert.ok(counts.size >= 30, 'the whole rider uses a tiny shared alphabet');
  assert.ok(Math.max(...counts.values()) / fine.lit.length < .18, 'one glyph dominates the body');
  assert.ok(fine.lit.every(a => !' .,:;·∙∷⠶⠁⠂⠄'.includes(a[3])), 'tiny punctuation replaced the material strokes');
  assert.ok(fine.lit.filter(a => '▰▓█'.includes(a[3])).length / fine.lit.length < .06, 'dense blocks conceal the body');
  }
});

function largestSurfaceComponent({ cols, rows, occupied }) {
  const pending = new Set(occupied.flatMap((filled, index) => filled ? [index] : []));
  let largest = 0;
  while (pending.size) {
    const seed = pending.values().next().value, stack = [seed];
    pending.delete(seed);
    let count = 0;
    while (stack.length) {
      const index = stack.pop(), x = index % cols, y = Math.floor(index / cols);
      count++;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (x + dx < 0 || x + dx >= cols || y + dy < 0 || y + dy >= rows) continue;
        const neighbor = (y + dy) * cols + x + dx;
        if (pending.delete(neighbor)) stack.push(neighbor);
      }
    }
    largest = Math.max(largest, count);
  }
  return largest;
}

function singleSurface({ family = 'plate', normal = [0, 1, 0], emissive = 0, local = [.3, .6, 3],
  column = 0, style = 1, anchorX = 0, elapsed = 0 } = {}) {
  const buffer = new Ascii3DBuffer(2, 2, 2, 2);
  buffer._writePixel(column, 1, ...local, ...normal,
    { r: .7, g: .6, b: .5, typeId: 2, emissive, surfaceStyle: style, surfaceMaterial: CHARACTER_SURFACE_MATERIALS[family] });
  const record = recorder();
  buffer.flushToAscii({ renderer: record.renderer, toScreenX: x => x * 2, toScreenY: y => y * 2,
    anchorX, elapsed, cellScreenSize: 2, enableMultiSize: true });
  return record.lit[0];
}

test('character texture follows surface orientation and brightness without screen-grid or time flicker', () => {
  for (const family of Object.keys(CHARACTER_SURFACE_MATERIALS)) {
    const base = singleSurface({ family });
    assert.equal(singleSurface({ family, column: 1, anchorX: 75, elapsed: 19 })[3], base[3], `${family} reshuffled with the camera/grid/time`);
    assert.notEqual(singleSurface({ family, emissive: .8 })[3], base[3], `${family} ignored brightness`);
    const normals = [[0, 1, 0], [1, 0, 0], [-.6, .8, 0], [.6, .8, 0]];
    assert.ok(new Set(normals.map(normal => singleSurface({ family, normal, emissive: .8 })[3])).size >= 3,
      `${family} ignored surface orientation`);
  }
  // Family tags only affect an explicitly opted-in character. Shared metal,
  // cloth and fur keep their original glyphs, colors, sizes and shadow data.
  assert.deepEqual(singleSurface({ style: 0, family: 'cloth' }), singleSurface({ style: 0, family: 'plate' }));
});
