import test from 'node:test';
import assert from 'node:assert/strict';
import { GRASS_SEGMENTS, grassBendWeight, sampleGrassBend, terrainGlyphMesh, terrainVertexShader } from '../src/engine/TerrainField.js';
import { PureAsciiEngine, CHARSET } from '../src/engine/PureAsciiEngine.js';
import { WorldSketchMap } from '../src/world/WorldSketchMap.js';
import { WorldEngine } from '../src/world/WorldEngine.js';

const close = (actual, expected, tolerance = 1e-5) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} != ${expected}`);
const farHero = { x: 10000, y: 10000, radius: 17 };

test('grass mesh has intermediate bending rows and its root weight is exactly zero', () => {
  assert.equal(GRASS_SEGMENTS, 4);
  assert.equal(terrainGlyphMesh.length, GRASS_SEGMENTS * 6 * 2);
  const rows = new Set();
  for (let i = 0; i < terrainGlyphMesh.length; i += 2) {
    assert.ok(terrainGlyphMesh[i] === -.5 || terrainGlyphMesh[i] === .5);
    rows.add(terrainGlyphMesh[i + 1]);
  }
  assert.deepEqual([...rows].sort((a, b) => a - b), [-.5, -.25, 0, .25, .5]);
  assert.equal(grassBendWeight(0), 0); assert.equal(grassBendWeight(.2), 0);
  assert.equal(grassBendWeight(1), 1);
  assert.ok(grassBendWeight(.5) > 0 && grassBendWeight(.5) < .5, 'the middle bends less than the free tip');
  assert.match(terrainVertexShader, /weight = smoothstep\(\.2, 1\., t\)/);
  assert.match(terrainVertexShader, /world\.z = aWorld\.z - aGlyph\.w \+ t \* height/,
    'the lower vertices must start at the ground rather than the old floating billboard center');
  assert.match(terrainVertexShader, /world\.xy \+= tip \* weight/);
});

test('zero wind is still and a prevailing wind bends tips downwind rather than sweeping both ways', () => {
  for (const phase of [.03, .31, .74]) {
    for (const time of [0, .7, 2.3, 7.8, 31]) {
      const still = sampleGrassBend(20, 30, 8, phase, time, { windX: 0, windY: 0 }, farHero);
      close(still.tipX, 0); close(still.tipY, 0); close(still.tipDrop, 0);
      const wind = { windX: -24, windY: 7 };
      const bend = sampleGrassBend(20, 30, 8, phase, time, wind, farHero);
      assert.ok(bend.tipX < 0 && bend.tipY > 0);
      close(bend.tipX * wind.windY - bend.tipY * wind.windX, 0);
      assert.ok(bend.tipDrop >= 0 && bend.tipDrop < 8 * .1);
    }
  }
  const first = sampleGrassBend(20, 30, 8, .31, 0, { windX: -24, windY: 7 }, farHero);
  const later = sampleGrassBend(20, 30, 8, .31, .7, { windX: -24, windY: 7 }, farHero);
  assert.notEqual(first.tipX, later.tipX, 'the free tip should retain a small local flutter');
});

test('contact bends radially from the original root and leaves the planted edge fixed', () => {
  const root = { x: 20, y: 30 }, hero = { x: 18, y: 30, radius: 17 };
  const wind = { windX: 0, windY: 0 };
  const bend = sampleGrassBend(root.x, root.y, 8, .3, 0, wind, hero);
  assert.ok(bend.tipX > 0 && bend.tipDrop > 0); close(bend.tipY, 0);
  assert.deepEqual(bend, sampleGrassBend(root.x, root.y, 8, .3, 20, wind, hero));
  for (const corner of [-.5, .5]) {
    close(root.x + corner * 8 + bend.tipX * grassBendWeight(0), root.x + corner * 8);
    close(root.y + bend.tipY * grassBendWeight(0), root.y);
  }
  const out = {};
  assert.equal(sampleGrassBend(root.x, root.y, 8, .3, 0, wind, hero, out), out, 'sampling can reuse storage per tile');
});

function canvasRecorder() {
  let matrix = [1, 0, 0, 1, 0, 0], rect = null;
  const stack = [], calls = [];
  const point = (x, y) => [matrix[0] * x + matrix[2] * y + matrix[4], matrix[1] * x + matrix[3] * y + matrix[5]];
  const ctx = { calls,
    setTransform(...m) { matrix = m; },
    save() { stack.push({ matrix: matrix.slice(), rect }); },
    restore() { ({ matrix, rect } = stack.pop()); },
    transform(a, b, c, d, e, f) {
      const [ma, mb, mc, md, me, mf] = matrix;
      matrix = [ma * a + mc * b, mb * a + md * b, ma * c + mc * d, mb * c + md * d,
        ma * e + mc * f + me, mb * e + md * f + mf];
    },
    translate(x, y) { this.transform(1, 0, 0, 1, x, y); },
    beginPath() { rect = null; },
    rect(x, y, width, height) { rect = { x, y, width, height }; },
    clip() {}, fillRect() {},
    fillText(ch, x, y) {
      calls.push({ ch, matrix: matrix.slice(), position: point(x, y), color: this.fillStyle,
        top: rect ? point(rect.x + rect.width / 2, rect.y) : null,
        bottom: rect ? point(rect.x + rect.width / 2, rect.y + rect.height) : null });
    }
  };
  return ctx;
}

function fallbackRenderer() {
  const renderer = Object.create(PureAsciiEngine.prototype);
  Object.assign(renderer, { width: 240, height: 180, gl: null, dpr: 1, quality: 'high',
    ctx2d: canvasRecorder(), normalBuf: new Float32Array(1024), glowBuf: new Float32Array(1024), normalCount: 0, glowCount: 0 });
  return renderer;
}

function drawBentBlade(time, wind, hero = farHero) {
  const renderer = fallbackRenderer();
  renderer.atmosphereOverride = wind;
  const map = { seed: 111, getBiomeId: () => 'waterfall_glade' };
  // A planted blade and a separate flower head have the same stable atlas cells
  // at every time; the head is deliberately not clipped into rooted bands.
  const data = new Float32Array([
    20, 30, 14, 1, 10, CHARSET.indexOf('╲'), .3, 8, .2, .6, .3, .94,
    20, 30, 15, 3, 4, CHARSET.indexOf('✿'), .3, 9, .8, .5, .6, .9
  ]);
  renderer.terrainField = { map, visible: [{ data }], count: 2, prepare() {} };
  const camera = { x: 0, y: 0, zoom: 2, vw: 240, vh: 180 };
  renderer.setTerrain(map, camera, time, { ...hero, rain: 0 }, []);
  const batch = Array.from(renderer.normalBuf.slice(0, renderer.normalCount * 12));
  renderer.render();
  return { renderer, batch, root: [160, (30 * .62 - 6 * .92) * 2 + 90] };
}

test('Canvas2D deforms the same glyph in clipped bands with a pinned bottom and moving upper stroke', () => {
  const a = drawBentBlade(0, { windX: 25, windY: 5 });
  const b = drawBentBlade(2, { windX: 25, windY: 5 });
  const ac = a.renderer.ctx2d.calls, bc = b.renderer.ctx2d.calls;
  assert.equal(ac.length, GRASS_SEGMENTS + 1);
  assert.deepEqual(ac.map(call => call.ch), ['╲', '╲', '╲', '╲', '✿']);
  assert.deepEqual(bc.map(call => call.ch), ac.map(call => call.ch), 'wind must never swap /, |, and \\');
  assert.deepEqual(ac.map(call => call.color), bc.map(call => call.color), 'wind does not paint travelling brightness waves');
  for (const call of [ac[0], bc[0]]) { close(call.bottom[0], a.root[0]); close(call.bottom[1], a.root[1]); }
  assert.notEqual(ac[GRASS_SEGMENTS - 1].top[0], bc[GRASS_SEGMENTS - 1].top[0]);
  for (let band = 0; band < GRASS_SEGMENTS - 1; band++) {
    close(ac[band].top[0], ac[band + 1].bottom[0]); close(ac[band].top[1], ac[band + 1].bottom[1]);
  }
  assert.equal(ac.at(-1).top, null, 'a flower head follows the stem without itself becoming a planted blade');
  close(a.batch[0], b.batch[0]); close(a.batch[1], b.batch[1]);
  assert.equal(a.batch[3], b.batch[3]);
});

test('Canvas2D zero wind remains unchanged over time and contact only moves the free end', () => {
  const wind = { windX: 0, windY: 0 };
  const a = drawBentBlade(0, wind), b = drawBentBlade(22, wind);
  assert.deepEqual(a.batch, b.batch);
  assert.deepEqual(a.renderer.ctx2d.calls, b.renderer.ctx2d.calls);
  const stepped = drawBentBlade(0, wind, { x: 18, y: 30, radius: 17 });
  const firstBand = stepped.renderer.ctx2d.calls[0], lastBand = stepped.renderer.ctx2d.calls[GRASS_SEGMENTS - 1];
  close(firstBand.bottom[0], a.root[0]); close(firstBand.bottom[1], a.root[1]);
  assert.ok(lastBand.top[0] > a.renderer.ctx2d.calls[GRASS_SEGMENTS - 1].top[0]);
});

test('legacy capable adapters retain stable grass roots and glyphs instead of swapping whole symbols', () => {
  const map = new WorldSketchMap(842109), world = new WorldEngine(map);
  for (const key of ['trees', 'boulders', 'autumnCliffs', 'waterfallBoulders', 'enemies', 'adventurers',
    'campfires', 'loreTomes', 'chests', 'destructibles']) world[key] = [];
  world.x = world.y = world.horseX = world.horseY = 10000;
  for (const key of ['getTerrainZ', 'getWalkZ', 'getRoadFactor']) map[key] = () => 0;
  map.getElevation = () => .22; map.isWater = map.isRenderWater = map.isOnBridge = () => false;
  map.getBiomeId = map.getSurfaceBiomeId = () => 'waterfall_glade';
  world._emitLandmarksAscii = world._emitLakeSurfaceDetails = () => {};
  const calls = [], renderer = { beginFrame() {}, drawGlyph() {}, drawText() {}, drawOccluder() {},
    drawGrassGlyph(...args) { calls.push(args); } };
  const camera = { x: 30, y: 30, zoom: 2, vw: 140, vh: 100, glyphScale: 1 };
  world.weatherSystem.state.windX = 25; world.weatherSystem.state.windY = 5;
  world.render(renderer, camera, 0); const first = calls.splice(0);
  world.render(renderer, camera, 2); const later = calls.splice(0);
  assert.ok(first.length > 10); assert.equal(first.length, later.length);
  assert.deepEqual(first.map(call => call.slice(0, 8)), later.map(call => call.slice(0, 8)),
    'only the final tip displacements may change between wind samples');
  assert.ok(first.some((call, i) => call[8] !== later[i][8]));
});
