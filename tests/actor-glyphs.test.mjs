import test from 'node:test';
import assert from 'node:assert/strict';
import { CHARSET, ACTOR_CHARSET, ACTOR_GLYPH_OFFSET, ATLAS_GLYPHS, createAtlasLayout, glyphAtlasUv } from '../src/engine/GlyphPalette.js';
import { PureAsciiEngine } from '../src/engine/PureAsciiEngine.js';
import { Ascii3DBuffer, flushBakedStaticCells } from '../src/engine/Ascii3DRasterizer.js';
import { buildHeroKnight3D, emitPureAscii3DSprite } from '../src/entities/Ascii3DModels.js';

test('actor ink bank preserves original Unicode indices and fits the GPU atlas', () => {
  assert.equal(ACTOR_GLYPH_OFFSET, CHARSET.length);
  assert.equal(ATLAS_GLYPHS.slice(0, ACTOR_GLYPH_OFFSET), CHARSET);
  assert.equal(new Set(ACTOR_CHARSET).size, ACTOR_CHARSET.length);
  assert.ok(ACTOR_CHARSET.length > 40 && ACTOR_CHARSET.length < 90, 'duplicating an entire world atlas is unnecessary');
  for (const ch of ACTOR_CHARSET) assert.ok(CHARSET.includes(ch), `${ch} missing from the normal bank`);
  for (const limit of [128, 256, 1024, 2048, 4096]) {
    const layout = createAtlasLayout(ATLAS_GLYPHS.length, limit), cells = new Set();
    assert.ok(layout.width <= limit && layout.height <= limit);
    for (let i = 0; i < ATLAS_GLYPHS.length; i++) {
      const [u, v] = glyphAtlasUv(i, .5, .5, layout);
      assert.ok(u > 0 && u < 1 && v > 0 && v < 1);
      cells.add(`${u},${v}`);
    }
    assert.equal(cells.size, ATLAS_GLYPHS.length, 'bold bank overlaps a world or text glyph');
  }
});

function canvasRecorder() {
  const calls = [];
  return { calls, setTransform(){}, fillRect(){}, clearRect(){}, save(){}, restore(){}, beginPath(){}, rect(){}, clip(){},
    fillText(ch, ...args) { calls.push({ ch, font: this.font, args }); } };
}

test('atlas uses heavy ink only in the actor bank and Canvas2D switches weight at equal sizes', () => {
  const atlas = canvasRecorder(), fallback = canvasRecorder(), previous = globalThis.document;
  let e;
  try {
    globalThis.document = { createElement(tag) { assert.equal(tag, 'canvas'); return { getContext() { return atlas; } }; } };
    e = new PureAsciiEngine({ width: 120, height: 80, getContext(type) { return type === '2d' ? fallback : null; } });
  } finally {
    if (previous === undefined) delete globalThis.document; else globalThis.document = previous;
  }
  assert.equal(atlas.calls.length, ATLAS_GLYPHS.length - 1);
  atlas.calls.forEach((call, i) => {
    assert.equal(call.ch, ATLAS_GLYPHS[i + 1]);
    assert.ok(call.font.startsWith(i + 1 < ACTOR_GLYPH_OFFSET ? '400 ' : '700 '));
  });
  const captured = [];
  e.directionalLight = { capture(...args) { captured.push(args); } };
  e.drawGlyph(20, 30, 8, 'o', .8, .8, .8);
  e.drawLitGlyph(40, 30, 8, 'o', .8, .8, .8, 1, false, 7, 11, 24, .2, 1.8, 1);
  e.drawGlyph(60, 30, 8, 'Ж', .8, .8, .8);
  assert.equal(e.normalBuf[3], CHARSET.indexOf('o'));
  assert.equal(e.normalBuf[15], ACTOR_GLYPH_OFFSET + ACTOR_CHARSET.indexOf('o'));
  assert.equal(e.normalBuf[27], CHARSET.indexOf('Ж'));
  assert.deepEqual([...e.normalBuf.slice(20, 23)], [7, 11, 24]);
  assert.ok(Math.abs(e.normalBuf[23] - .2) < 1e-6);
  assert.deepEqual(captured, [[7, 11, 24, 1.8]]);
  e.render();
  assert.deepEqual(fallback.calls.map(c => c.ch), ['o', 'o', 'Ж']);
  assert.deepEqual(fallback.calls.map(c => c.font.slice(0, 3)), ['400', '700', '400']);
});

test('only explicit actor surfaces request heavier ink and close focus keeps a bounded letter size', () => {
  for (const style of [0, 1, 2]) for (const family of [0, 2, 7]) {
    const b = new Ascii3DBuffer(12, 12, 10, 10), calls = [];
    const material = { r: .7, g: .75, b: .8, typeId: 2, surfaceStyle: style, surfaceMaterial: family };
    b.addEllipsoid(0, 0, 3, 3, 3, 3, material);
    const options = { renderer: { drawLitGlyph(...a) { calls.push(a); }, drawOccluder() {} },
      toScreenX: x => x * 3, toScreenY: y => y * 3, cellScreenSize: 4 };
    b.flushToAscii(options);
    const liveCount = calls.length;
    flushBakedStaticCells(b.bakeStaticCells(), options);
    assert.ok(liveCount > 10 && calls.length > liveCount);
    const actor = style > 0 && family > 0;
    assert.ok(calls.every(a => actor ? a[14] === 1 : a.length === 14), 'unrelated mineral/foliage/text became bold');
  }
  const sizes = [];
  emitPureAscii3DSprite({ renderer: { drawLitGlyph(...a) { sizes.push(a[2]); }, drawOccluder() {} },
    toScreenX: x => x * 20, toScreenY: y => y * 20, surfaceDetail: 1,
    cols: 68, rows: 68, worldSpan: 28,
    buildModel(b) { b.originY = -10; buildHeroKnight3D(b, { isMounted: false, showMountBody: false }); } });
  assert.ok(sizes.length > 100, 'close-focus armor is just a few oversized glyph rows');
  assert.ok(Math.min(...sizes) >= 9.7 && Math.max(...sizes) < 10.6);
});
