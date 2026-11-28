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
function sprite({ detail = 0, zoom = 3, mirror = false, mounted = false, elapsed = 0,
  pose = {}, beforeBuild = null, afterBuild = null } = {}) {
  const record = recorder();
  let grid;
  const frame = mounted ? HERO_MODEL_FRAMES.mounted : HERO_MODEL_FRAMES.foot;
  emitPureAscii3DSprite({ renderer: record.renderer, toScreenX: x => x * zoom, toScreenY: y => y * zoom,
    cols: frame.cols, rows: frame.rows, worldSpan: frame.span, samplingSpan: frame.samplingSpan, enableMultiSize: true,
    surfaceDetail: detail, isReflection: mirror, elapsed,
    buildModel(buffer) {
      beforeBuild?.(buffer);
      buildHeroKnight3D(buffer, { ...foot, isMounted: mounted, showMountBody: mounted, elapsed, ...pose });
      afterBuild?.(buffer);
      grid = { cols: buffer.cols, rows: buffer.rows, stepX: buffer.stepX, stepY: buffer.stepY,
        span: frame.span, spanX: buffer.worldSpanX, spanY: buffer.worldSpanY, originX: buffer.originX, originY: buffer.originY,
        occupied: Array.from(buffer.depth.subarray(0, buffer.len), depth => depth < 1e8),
        baked: buffer.bakeStaticCells() };
    }
  });
  return { ...record, ...grid };
}

test('hero detail enlarges the actual glyphs at normal camera scales', () => {
  const normalZoom = sprite({ zoom: 1.38, detail: 1 });
  assert.ok(normalZoom.lit.length > 15, 'normal zoom lost the armor and cloth silhouette');
  assert.ok(normalZoom.lit.every(a => a[2] >= 7.7 && a[2] <= 8.6), 'normal zoom still renders point-sized symbols');
  const near = sprite({ zoom: 3, detail: 1 });
  assert.ok(near.lit.every(a => a[2] >= 7.7 && a[2] <= 8.6), 'gameplay camera still renders point-sized symbols');
  assert.ok(near.lit.length > normalZoom.lit.length * 2.4, 'closer zoom did not add actual surface samples');
  const torso = sample => sample.lit.filter(a => a[11] > 20 && a[11] < 35 && Math.abs(a[9]) < 6);
  assert.ok(torso(near).length > torso(normalZoom).length * 2.4, 'closer armor only enlarged the same sample grid');
  const enlarged = sprite({ zoom: 6, detail: 1 });
  assert.ok(enlarged.cols > near.cols && enlarged.rows > near.rows, 'closer camera lost actual surface samples');
  assert.ok(enlarged.lit.every(a => a[2] >= 7.7 && a[2] <= 8.6), 'closer camera shrank letters while adding samples');
  for (const zoom of [1.38, 3, 8]) {
    const fine = sprite({ zoom, detail: 1 });
    for (const a of fine.lit) {
      // The font's monospace advance is .56 em. Adjacent glyphs cover one
      // horizontal sample, and vertical sample spacing is within one glyph.
      assert.ok(a[2] * .56 >= fine.stepX * zoom, 'detached horizontal armor glyphs');
      assert.ok(a[2] >= fine.stepY * zoom, 'detached vertical armor rows');
      assert.ok(a[2] >= 7.7 && a[2] < 10.6 && CHARSET.includes(a[3]), 'glyph is unreadable, oversized or missing from the atlas');
      assert.ok(a.slice(9).every(Number.isFinite));
    }
    assert.ok(fine.lit.length < 2200 && fine.cols * fine.rows < 20000, 'unbounded hero raster budget');
    assert.ok(fine.masks.length > 0, 'the body lost its opaque silhouette');
    assert.ok(fine.lit.every(a => fine.masks.some(m => Math.abs(a[0] - m[0]) <= m[2] * .5
      && Math.abs(a[1] - m[1]) <= m[3] * .5)), 'some body samples have no opaque silhouette mask');
    assert.ok(largestSurfaceComponent(fine) >= fine.lit.length * .90, 'larger glyph spacing fragmented the body or its joints');
  }
});

test('fine raster budget follows screen LOD and detail never changes default sprites', () => {
  const far = sprite({ zoom: .45 }), farFine = sprite({ zoom: .45, detail: 1 });
  assert.ok(farFine.cols < far.cols && farFine.rows < far.rows, 'distant model wastes subpixel samples');
  assert.ok(farFine.lit.length >= 5 && farFine.lit.every(a => a[2] >= 3.8), 'distant silhouette became subpixel stipple');
  const max = sprite({ detail: 1 }), over = sprite({ detail: 100 });
  assert.deepEqual([over.cols, over.rows, over.lit.length], [max.cols, max.rows, max.lit.length]);
  const normal = sprite(), invalid = sprite({ detail: NaN });
  assert.deepEqual([invalid.cols, invalid.rows, invalid.lit.length], [normal.cols, normal.rows, normal.lit.length]);
  const frame = HERO_MODEL_FRAMES.foot;
  assert.equal(normal.stepX, frame.samplingSpan / Math.round(frame.cols * 1.8));
  assert.equal(normal.stepY, frame.samplingSpan / Math.round(frame.rows * 1.18));
  assert.ok(normal.cols >= Math.round(frame.cols * 1.8) && normal.rows >= Math.round(frame.rows * 1.18),
    'raised-blade padding must retain every original body sampling ray');
  const rider = sprite({ mounted: true, detail: 1 });
  assert.ok(rider.cols * rider.rows < 25000 && rider.lit.length < 3500, 'mounted detail is not bounded');
});

test('larger gameplay glyphs still sample the helmet, grounded feet and exposed blade', () => {
  for (const mounted of [false, true]) {
    const sample = sprite({ detail: 1, zoom: 3, mounted });
    const cells = sample.baked.cells;
    assert.ok(cells.some(c => c.wz > (mounted ? 49 : 35)), 'helmet vanished between enlarged sample rows');
    assert.ok(cells.filter(c => c.wz < 5).length >= 2, 'sabatons or hooves vanished between enlarged sample rows');
    const exposedBlade = cells.filter(c => c.surfaceMaterial === CHARACTER_SURFACE_MATERIALS.plate
      && c.wx > 11 && c.wy > 10 && c.wz > 15);
    assert.ok(exposedBlade.length >= 2, 'the exposed blade is no longer sampled at gameplay zoom');
    assert.ok(largestSurfaceComponent(sample) >= cells.length * .90, 'the main figure fragmented at gameplay zoom');
  }
});

test('coarse detail preserves real visible blade hits through all foot and mounted rotations', () => {
  const isBlade = cell => cell.surfaceMaterial === CHARACTER_SURFACE_MATERIALS.plate
    && [.12, .25].some(emissive => Math.abs(cell.emissive - emissive) < 1e-6);
  for (const mounted of [false, true]) for (let rotation = 0; rotation < 24; rotation++) {
    const pose = { headingYaw: rotation * Math.PI / 12 };
    const sample = sprite({ detail: 1, zoom: 1.38, mounted, pose });
    const options = { ...foot, isMounted: mounted, showMountBody: mounted, ...pose };
    const reference = new Ascii3DBuffer(sample.cols * 8, sample.rows * 8, sample.spanX, sample.spanY);
    const centreSamples = new Ascii3DBuffer(sample.cols, sample.rows, sample.spanX, sample.spanY);
    reference.originX = centreSamples.originX = sample.originX;
    reference.originY = centreSamples.originY = sample.originY;
    buildHeroKnight3D(reference, options);
    buildHeroKnight3D(centreSamples, options);
    const visibleBlade = reference.bakeStaticCells().cells.filter(isBlade);
    const keptBlade = sample.baked.cells.filter(isBlade);
    const exposed = visibleBlade.some(cell => {
      const col = Math.floor((cell.lxLocal - sample.originX) / sample.stepX);
      const row = Math.floor((cell.ly - sample.originY) / sample.stepY);
      return centreSamples.depth[row * sample.cols + col] >= 1e8;
    });
    if (exposed) assert.ok(keptBlade.length > 0, `exposed blade vanished: mounted=${mounted}, yaw=${rotation}`);
    // Preserved points must be actual unoccluded fine-ray hits, not a line
    // drawn over the figure or a thickened replacement for the sword mesh.
    for (const cell of keptBlade.filter(cell => Math.abs(cell.wx - cell.lxLocal) > 1e-5)) {
      assert.ok(visibleBlade.some(hit => Math.hypot(hit.wx - cell.wx, hit.wy - cell.wy, hit.wz - cell.wz) < 1e-3),
        `blade pierced the body or horse: mounted=${mounted}, yaw=${rotation}`);
      assert.equal(cell.footprint, surfaceCellFootprint(sample.stepX, sample.stepY, cell.nx, cell.ny, cell.nz));
    }
    assert.ok(sample.lit.every(a => a[2] >= 7.7 && a[2] <= 8.6 && a[14] === 1 && a.slice(9).every(Number.isFinite)),
      'blade coverage changed large actor ink or world-space shadow metadata');
    assert.ok(sample.lit.every(a => sample.masks.some(m => Math.abs(a[0] - m[0]) <= m[2] * .5
      && Math.abs(a[1] - m[1]) <= m[3] * .5)), 'preserved blade glyph has no opaque silhouette mask');
  }
});

test('a complete foreground surface still hides every large blade glyph in either draw order', () => {
  const occluder = buffer => buffer.addBox(0, 0, 80, 200, 200, 1, matRgb(.2, .25, .3));
  for (const mounted of [false, true]) for (const swordFx of ['steel', 'ember', 'frost', 'crimson']) {
    for (const stage of ['beforeBuild', 'afterBuild']) {
      const sample = sprite({ detail: 1, zoom: 1.38, mounted, pose: { swordFx }, [stage]: occluder });
      assert.ok(sample.baked.cells.length > 0);
      assert.ok(sample.baked.cells.every(cell => cell.surfaceStyle === 0 && cell.wz >= 79),
        `blade escaped foreground depth: mounted=${mounted}, effect=${swordFx}, stage=${stage}`);
    }
  }
});

test('rider detail is isolated from shared horse and equipment materials', () => {
  const original = { id: 'silver', hex: '#9dabbc', trim: '#d8c690' };
  const cloak = { dark: matRgb(.1, .2, .3), bright: matRgb(.2, .4, .6), barding: matRgb(.12, .3, .4) };
  const snapshot = JSON.stringify({ original, cloak });
  const shapes = [];
  const buffer = Object.fromEntries(['addEllipsoid', 'addCapsule', 'addBox', 'addTri'].map(name => [name,
    (...args) => shapes.push({ name, material: args.find(value => value && typeof value === 'object') })]));
  buildHeroKnight3D(buffer, { ...foot, armorMaterial: original, cloakTone: cloak });
  assert.ok(shapes.length >= 100, 'missing armor, cloth or articulated joints');
  assert.ok(shapes.every(s => s.material.surfaceStyle === 1), 'part of the rider uses scattered oversized symbols');
  for (const family of ['plate', 'mail', 'leather', 'cloth']) assert.ok(shapes.some(s => s.material.surfaceMaterial === CHARACTER_SURFACE_MATERIALS[family]), `${family} is not a distinct surface`);
  shapes.length = 0;
  buildHeroKnight3D(buffer, { showMountBody: true, showRiderBody: false, armorMaterial: original, cloakTone: cloak });
  assert.ok(shapes.length > 40 && shapes.every(s => s.material.surfaceStyle === 2), 'horse lost its separate coherent coat treatment');
  assert.ok(shapes.some(s => s.material.surfaceMaterial === 7) && shapes.some(s => s.material.surfaceMaterial === 8), 'coat and mane use the same rider texture');
  assert.equal(JSON.stringify({ original, cloak }), snapshot, 'shared equipment colors were mutated');
  shapes.length = 0;
  buildAdventurer3D(buffer, { mounted: false, dirX: 1, dirY: 0, styleIdx: 2 }, .5);
  assert.ok(shapes.length >= 100 && shapes.every(s => s.material.surfaceStyle === 1), 'shared adventurer mesh lost character detail');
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
  for (const family of ['plate', 'mail', 'leather', 'cloth']) assert.ok(baked.cells.some(c => c.surfaceMaterial === CHARACTER_SURFACE_MATERIALS[family]), `closed-helm knight lost ${family}`);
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
  assert.ok(buffer.surfaceStyle.subarray(0, buffer.len).every(s => s === 0), 'resize did not reset the rider style');
  assert.ok(buffer.surfaceMaterial.subarray(0, buffer.len).every(s => s === 0), 'resize did not reset material families');
  buildHeroKnight3D(buffer, { showMountBody: true, showRiderBody: false });
  assert.ok(buffer.surfaceStyle.subarray(0, buffer.len).every(s => s === 0 || s === 2), 'reused raster leaked rider style into mount');
  assert.ok(buffer.surfaceMaterial.subarray(0, buffer.len).some(s => s === 7), 'mount lost its own coat family');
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

test('visible armor, mail, leather and cloth retain substantial material alphabets', () => {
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
  for (const family of ['plate', 'mail', 'leather', 'cloth']) {
    const id = CHARACTER_SURFACE_MATERIALS[family];
    const cells = fine.baked.cells.filter(c => c.surfaceMaterial === id);
    const minSamples = zoom < 2 ? 1 : family === 'leather' ? 4 : 10;
    assert.ok(cells.length >= minSamples, `${family} geometry disappeared at normal zoom`);
    // A small belt needs a few clear crosses, not a quota of random glyphs.
    // Face and hair families remain available but need not pierce a closed helm.
    const minSymbols = cells.length < 4 ? 1 : 2;
    const liveChars = fine.lit.filter((_, i) => fine.baked.cells[i].surfaceMaterial === id).map(a => a[3]);
    const bakedChars = cells.map(c => c.ch);
    assert.ok(new Set(bakedChars).size >= minSymbols, `${family} collapsed to a repeating mark`);
    assert.ok(new Set(liveChars).size >= minSymbols,
      `${family} live shading lost material variation`);
    for (const chars of [liveChars, bakedChars]) {
      const frequency = new Map();
      for (const ch of chars) frequency.set(ch, (frequency.get(ch) || 0) + 1);
      if (cells.length >= 4) assert.ok(Math.max(...frequency.values()) / chars.length < .8, `${family} collapsed to one mark`);
    }
  }
  assert.ok(counts.size >= (zoom < 2 ? 8 : 14), 'the whole rider uses a tiny shared alphabet');
  assert.ok(Math.max(...counts.values()) / fine.lit.length < .4, 'one glyph dominates the body');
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

test('mount coat and mane use a uniform, non-sparkling material weave', () => {
  for (const family of [7, 8]) {
    const buffer = new Ascii3DBuffer(44, 38, 30, 30);
    buffer.addEllipsoid(0, 0, 6, 10, 5, 7,
      { ...matRgb(.7, .76, .8, 4), surfaceStyle: 2, surfaceMaterial: family });
    const live = recorder(), cache = recorder();
    const options = renderer => ({ renderer, toScreenX: x => x * 2, toScreenY: y => y * 2,
      cellScreenSize: 3.6, elapsed: 12.3, enableMultiSize: true });
    buffer.flushToAscii(options(live.renderer));
    const baked = buffer.bakeStaticCells();
    flushBakedStaticCells(baked, options(cache.renderer));
    assert.ok(live.lit.length > 100);
    assert.equal(live.plain.length, 0);
    assert.ok(live.masks.length > 15);
    for (const calls of [live.lit, cache.lit]) {
      assert.ok(calls.every(a => a[2] === 3.6), 'fur reverted to random glyph sizes');
      assert.ok(calls.every(a => !' .,:;·∙∷⠶⠁⠂⠄*✦✧'.includes(a[3])), 'coat contains stipple or star glints');
      assert.ok(calls.every(a => a[8] === false && a.slice(9).every(Number.isFinite)));
    }
    assert.deepEqual(cache.lit.map(a => [a[2], ...a.slice(9)]), live.lit.map(a => [a[2], ...a.slice(9)]));
  }
});

test('elevated reflected actors project and clip around the real water plane', () => {
  const buffer = new Ascii3DBuffer(70, 70, 90, 90, true);
  buffer.addEllipsoid(0, 0, 10, 7, 5, 8,
    { ...matRgb(.7, .76, .8, 2), surfaceStyle: 1, surfaceMaterial: CHARACTER_SURFACE_MATERIALS.plate });
  const scale = 3, expectedShift = 20 * .86 * .92 * scale;
  for (const tilt of [1, .62]) for (const cached of [false, true]) {
    const samples = [];
    for (const height of [0, 20]) {
      const record = recorder(), clippedAt = [];
      const options = { renderer: record.renderer, toScreenX: x => x * scale,
        toScreenY: (y, z = 0) => (y * tilt - z * .92) * scale,
        anchorZ: height, worldTiltY: tilt, cellScreenSize: 3,
        mirrorClipCheck(x, y) { clippedAt.push([x, y]); return true; } };
      if (cached) flushBakedStaticCells(buffer.bakeStaticCells(0, 0, height), options);
      else buffer.flushToAscii(options);
      assert.equal(record.lit.length, 0, 'reflections became light receivers/casters');
      assert.equal(record.masks.length, 0, 'reflections masked real world objects');
      assert.ok(record.plain.every(a => a[8] === false));
      record.plain.forEach((a, i) => assert.ok(Math.abs(a[1] - clippedAt[i][1] * tilt * scale) < 1e-8,
        'reflection clipping tests an unshifted water coordinate'));
      samples.push(record.plain);
    }
    assert.ok(samples[0].length > 50);
    assert.equal(samples[0].length, samples[1].length);
    samples[0].forEach((a, i) => assert.ok(Math.abs(samples[1][i][1] - a[1] - expectedShift) < 1e-8));
  }
});
