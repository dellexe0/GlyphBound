import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldEngine } from '../src/world/WorldEngine.js';
import { WorldSketchMap } from '../src/world/WorldSketchMap.js';
import { Ascii3DBuffer, WORLD_TILT_Y, LIFT_Z } from '../src/engine/Ascii3DRasterizer.js';
import { buildLagoonBank3D, emitPureAscii3DProp } from '../src/world/Ascii3DScenery.js';

const banksFor = map => WorldEngine.prototype._buildAutumnCliffs.call({
  worldMap: map, rng() { throw new Error('Lagoon decoration consumed gameplay randomness'); }
});

test('lagoon stones follow the seeded dry shoreline, clear the route, and use exact terrain footing', () => {
  for (const seed of [1, 42, 1337, 842109]) {
    const map = new WorldSketchMap(seed), banks = banksFor(map);
    assert.deepEqual(banks, banksFor(map));
    assert.ok(banks.length >= 2 && banks.length <= 6);
    for (const bank of banks) {
      assert.ok(bank.stones.length > 0 && bank.stones.length <= 7);
      assert.equal(bank.z, map.getTerrainZ(bank.x, bank.y));
      for (const s of bank.stones) {
        const x = bank.x + s.x, y = bank.y + s.y;
        assert.equal(map.isWater(x, y), false);
        assert.equal(s.groundZ, map.getTerrainZ(x, y));
        assert.ok(s.rz * 1.62 <= 16.2, 'shoreline footprint must not become a tall cliff');
        const radius = Math.max(s.rx, s.ry);
        for (const [px, py] of [[x, y], [x - radius, y], [x + radius, y], [x, y - radius], [x, y + radius]]) {
          assert.ok(map.getRoadFactor(px, py) <= .32);
          assert.equal(map.isOnBridge(px, py), false);
        }
        // Every stone remains in the shore band, rather than being stranded
        // in the middle of open water or scattered deep inland.
        assert.ok(Array.from({ length: 24 }, (_, i) => i * Math.PI / 12)
          .some(a => map.isWater(x + Math.cos(a) * 44, y + Math.sin(a) * 44)));
      }
    }
  }
});

test('natural slate banks bake real varied 3D normals without masonry strata or clipped silhouettes', () => {
  const map = new WorldSketchMap(42);
  for (const bank of banksFor(map)) for (const mirror of [false, true]) {
    const buffer = new Ascii3DBuffer(100, 80, bank.rx * 2.16, bank.spanY, mirror);
    buildLagoonBank3D(buffer, bank);
    const baked = buffer.bakeStaticCells(bank.x, bank.y, mirror ? 0 : bank.z);
    assert.ok(baked.cells.length > 100 && baked.cells.length < 3000);
    assert.ok(!buffer.mat.includes(3), 'type 3 means repeated brick courses, not water-worn stone');
    assert.ok(baked.cells.every(c => [c.wx, c.wy, c.wz, c.nx, c.ny, c.nz].every(Number.isFinite)));
    assert.ok(baked.cells.every(c => c.py > 0 && c.py < 79 && Math.abs(c.lxLocal) < bank.rx * 1.06));
    const normals = new Set(baked.cells.map(c => [c.nx, c.ny, c.nz].map(v => v.toFixed(1)).join(',')));
    assert.ok(normals.size > 80, 'stone relief needs curved, independently lit surfaces');
    const visibleStone = baked.cells.filter(c => c.surfaceStyle === 1);
    assert.ok(visibleStone.length > baked.cells.length * .9);
    const shades = new Set(visibleStone.map(c => `${c.r.toFixed(2)},${c.g.toFixed(2)},${c.b.toFixed(2)}`));
    assert.ok(shades.size > (mirror ? 3 : 25), 'lit slate keeps a restrained but varied mineral palette');
  }
});

test('same elevated bank geometry reflects at the water plane and wave displacement stays on water', () => {
  const map = new WorldSketchMap(842109), banks = banksFor(map);
  for (const bank of banks) {
    const shape = mirrorZ => {
      const ellipsoids = [];
      buildLagoonBank3D({ mirrorZ, addEllipsoid(...args) { ellipsoids.push(args); } }, bank);
      return ellipsoids;
    };
    const solid = shape(false), reflection = shape(true);
    assert.equal(solid.length, reflection.length);
    for (let i = 0; i < solid.length; i++) {
      assert.ok(Math.abs(solid[i][2] + bank.z - reflection[i][2]) < 1e-10);
      for (const index of [0, 1, 3, 4, 5]) assert.equal(solid[i][index], reflection[i][index]);
    }
  }
  let total = 0;
  for (const zoom of [.4, 1, 2.7]) for (const elapsed of [0, 1, 9]) for (const bank of banks) {
    const margin = 3.6 / zoom;
    emitPureAscii3DProp({
      renderer: { drawGlyph(x, y) {
        total++;
        assert.ok(map.isRenderWater(x / zoom, y / (zoom * WORLD_TILT_Y)), 'animated reflection crossed onto dry land');
      } },
      toScreenX: x => x * zoom,
      toScreenY: (y, z = 0) => (y * WORLD_TILT_Y - z * LIFT_Z) * zoom,
      worldX: bank.x, worldY: bank.y, worldZ: 0, worldTiltY: WORLD_TILT_Y,
      cols: 42, rows: 38, worldSpanX: bank.rx * 2.16, worldSpanY: bank.spanY,
      isReflection: true, elapsed,
      mirrorClipCheck: (x, y) => map.isRenderWater(x, y) &&
        map.isRenderWater(x - margin, y) && map.isRenderWater(x + margin, y),
      cacheKey: `lagoon-test-reflection-${map.seed}`,
      buildProp: buf => buildLagoonBank3D(buf, bank)
    });
  }
  assert.ok(total > 500, 'water clipping must retain the visible reflection');
});

test('lower bank LOD reduces glyph work while preserving scenery and gameplay RNG streams', () => {
  const map = new WorldSketchMap(42), bank = banksFor(map)[0];
  const counts = [];
  for (const lod of [.4, .72, 1]) {
    let cells = 0;
    emitPureAscii3DProp({
      renderer: { drawGlyph() { cells++; }, drawOccluder() {} },
      toScreenX: x => x, toScreenY: (y, z = 0) => y * WORLD_TILT_Y - z * LIFT_Z,
      worldX: bank.x, worldY: bank.y, worldZ: bank.z, worldTiltY: WORLD_TILT_Y,
      cols: Math.round(60 * lod), rows: Math.round(52 * lod),
      worldSpanX: bank.rx * 2.16, worldSpanY: bank.spanY,
      buildProp: buf => buildLagoonBank3D(buf, bank)
    });
    counts.push(cells);
  }
  assert.ok(counts[0] > 30 && counts[0] < counts[1] && counts[1] < counts[2]);
  assert.ok(counts[2] < 2500, 'each bank must have bounded raster work');
  // The old cliff metadata performed no RNG draws and registered no colliders.
  class WithoutBankDecoration extends WorldEngine { _buildAutumnCliffs() { return []; } }
  const decorated = new WorldEngine(new WorldSketchMap(842109));
  const undecorated = new WithoutBankDecoration(new WorldSketchMap(842109));
  for (const key of ['colliders', 'trees', 'boulders', 'enemies', 'chests', 'campfires', 'ambientMotifs']) {
    assert.deepEqual(decorated[key], undecorated[key], key);
  }
  assert.equal(decorated.rng(), undecorated.rng());
});
