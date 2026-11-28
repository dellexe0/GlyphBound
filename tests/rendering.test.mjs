import test from 'node:test';
import assert from 'node:assert/strict';
import { CHARSET, DENSITY_RAMP, createAtlasLayout, glyphAtlasUv } from '../src/engine/GlyphPalette.js';
import { SURFACES, bakeTerrainTile, TerrainField } from '../src/engine/TerrainField.js';
import { Ascii3DBuffer, flushBakedStaticCells } from '../src/engine/Ascii3DRasterizer.js';
import { PureAsciiEngine } from '../src/engine/PureAsciiEngine.js';
import { HALF_WORLD } from '../src/world/WorldSketchMap.js';

test('Unicode atlas stays within GPU limits and every cell has separate UV bounds', () => {
  assert.equal(new Set(CHARSET).size, CHARSET.length);
  assert.ok(CHARSET.length > 300);
  for (const limit of [128, 256, 1024, 2048, 4096]) {
    const layout = createAtlasLayout(CHARSET.length, limit);
    assert.ok(layout.rows > 1); assert.ok(layout.width <= limit && layout.height <= limit);
    const occupied = new Set();
    for (let i = 0; i < CHARSET.length; i++) {
      const [u0, v0] = glyphAtlasUv(i, .03, .03, layout);
      const [u1, v1] = glyphAtlasUv(i, .97, .97, layout);
      assert.ok(u0 >= 0 && v0 >= 0 && u1 <= 1 && v1 <= 1 && u1 > u0 && v1 > v0);
      occupied.add([u0.toFixed(8), v0.toFixed(8)].join(','));
    }
    assert.equal(occupied.size, CHARSET.length);
  }
  assert.throws(() => createAtlasLayout(0), RangeError);
  assert.throws(() => createAtlasLayout(CHARSET.length, 4), RangeError);
});

test('all material and surface texture alphabets exist in the shared atlas', () => {
  for (const ch of DENSITY_RAMP) assert.ok(CHARSET.includes(ch), ch);
  const palettes = ['│═─╱╲◦∷∘⠶⊙✧▰·∙▱≡▓◆❧♧☘♣╵▐⌁()⋄◇◊⟐'];
  for (const p of Object.values(SURFACES)) palettes.push(p.glyphs, p.accents);
  for (const text of palettes) for (const ch of text) assert.ok(CHARSET.includes(ch), `${ch} is missing`);
  for (const biome of Object.keys(SURFACES)) {
    const data = bakeTerrainTile({ seed: 111, getElevation: () => .2, getTerrainZ: () => 0,
      isOnBridge: () => false, getRoadFactor: () => 0, getBiomeId: () => biome }, 0, 0, ch => CHARSET.indexOf(ch));
    const glyphs = new Set();
    for (let i = 0; i < data.length; i += 12) {
      assert.ok(data[i + 5] > 0 && data[i + 5] < CHARSET.length);
      glyphs.add(CHARSET[data[i + 5]]);
    }
    assert.ok([...glyphs].some(ch => ch.charCodeAt(0) > 127), biome + ' does not use Unicode');
  }
});

test('luminous solid models remain in opaque order instead of glowing through occluders', () => {
  const b = new Ascii3DBuffer(40, 40, 60, 60);
  b.addEllipsoid(0, 0, 18, 10, 10, 13, { r: .3, g: .8, b: 1, typeId: 2, emissive: .9 });
  const calls = [], renderer = { drawGlyph(...args) { calls.push(args); }, drawOccluder() {} };
  b.flushToAscii({ renderer, toScreenX: x => x * 2 + 50, toScreenY: (y, z = 0) => y - z + 50, cellScreenSize: 4 });
  assert.ok(calls.length > 30);
  assert.ok(calls.every(args => args[8] === false));
  calls.length = 0;
  flushBakedStaticCells(b.bakeStaticCells(), { renderer, toScreenX: x => x + 50, toScreenY: (y, z = 0) => y - z + 50, cellScreenSize: 4 });
  assert.ok(calls.length > 30 && calls.every(args => args[8] === false));
});

test('glyph batching rejects non-finite geometry and substitutes unknown symbols', () => {
  const e = Object.create(PureAsciiEngine.prototype);
  Object.assign(e, { width: 100, height: 100, normalCount: 0, glowCount: 0,
    normalBuf: new Float32Array(256), glowBuf: new Float32Array(256) });
  e.drawGlyph(NaN, 30, 8, '✦', 1, 1, 1);
  e.drawGlyph(30, 30, Infinity, '✦', 1, 1, 1);
  e.drawGlyph(30, 30, 8, '✦', NaN, 1, 1);
  assert.equal(e.normalCount, 0);
  e.drawGlyph(30, 30, 8, '🪐', 1, 1, 1);
  assert.equal(e.normalCount, 1); assert.equal(e.normalBuf[3], CHARSET.indexOf('?'));
  e.drawText(50, 50, 8, 'Лунный ⟡', .5, 1, .8);
  assert.ok(e.normalCount > 5);
  e.drawOccluder(1, 2, NaN, 8); assert.ok([...e.normalBuf].every(Number.isFinite));
});

test('terrain loads tiles beyond the old boundary without generating the entire expanded world', () => {
  const map = { seed: 111, getElevation: () => .2, getTerrainZ: () => 0, isOnBridge: () => false,
    getRoadFactor: () => 0, getBiomeId: () => 'frost_march' };
  const f = new TerrainField(map, ch => CHARSET.indexOf(ch));
  f.prepare({ x: HALF_WORLD - 250, y: 0, vw: 900, vh: 600, zoom: 2 });
  assert.ok(f.visible.length > 0 && f.visible.length < 100);
  assert.ok(f.visible.some(tile => tile.data[0] > HALF_WORLD - 600));
  assert.ok(f.tiles.size < 100);
});
