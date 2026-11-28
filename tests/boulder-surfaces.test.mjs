import test from 'node:test';
import assert from 'node:assert/strict';
import { Ascii3DBuffer } from '../src/engine/Ascii3DRasterizer.js';
import { buildBoulder3D } from '../src/world/Ascii3DScenery.js';

function record(rx, ry, moss, autumn) {
  const shapes = [];
  const buffer = Object.fromEntries(['addEllipsoid', 'addBox', 'addCapsule', 'addTri'].map(method =>
    [method, (...args) => shapes.push({ method, args })]));
  buildBoulder3D(buffer, rx, ry, moss, autumn);
  return shapes;
}

const sizes = [[19, 20], [25, 17], [48, 34], [33, 28], [57, 64]];

test('natural boulders use bounded split mineral volumes instead of masonry faces', () => {
  for (const [rx, ry] of sizes) for (const autumn of [false, true]) for (const moss of [false, true]) {
    const shapes = record(rx, ry, moss, autumn), h = ry * 1.38;
    assert.equal(shapes.length, moss ? 7 : 5, 'primitive work must stay small for 230 world rocks');
    assert.deepEqual(shapes, record(rx, ry, moss, autumn), 'the builder is deterministic');
    for (const { method, args } of shapes) {
      assert.equal(method, 'addEllipsoid', 'a natural rock must not regain a broad rectangular cliff face');
      const [x, y, z, sx, sy, sz, material] = args;
      assert.ok([x, y, z, sx, sy, sz].every(Number.isFinite));
      assert.ok(Math.abs(x) + sx <= rx * 1.05);
      assert.ok(Math.abs(y) + sy <= ry * .78);
      assert.ok(z - sz >= -h * .041 && z + sz <= h * 1.081);
      assert.ok(material.typeId === 10 || material.typeId === 5);
      assert.equal(material.surfaceStyle, 1);
      assert.equal(material.emissive, 0);
    }
    const stone = shapes.filter(s => s.args[6].typeId === 10);
    assert.equal(stone.length, 5);
    assert.ok(Math.abs(Math.max(...stone.map(s => s.args[2] + s.args[5])) - h * 1.05) < 1e-10,
      'existing callers and collision proxies retain the same rock height');
    assert.equal(shapes.filter(s => s.args[6].typeId === 5).length, moss ? 2 : 0);
    assert.ok(new Set(stone.map(s => `${s.args[6].r},${s.args[6].g},${s.args[6].b}`)).size >= 3);
  }
  assert.notDeepEqual(record(30, 25, false, false), record(30, 25, false, true), 'warm-stone biome variation remains present');
});

test('solid and mirrored natural rocks keep complete curved silhouettes inside existing caller frames', () => {
  for (const [rx, ry] of sizes) for (const mirror of [false, true]) for (const moss of [false, true]) {
    const buffer = new Ascii3DBuffer(100, 90, rx * (mirror ? 2.2 : 2.3), ry * (mirror ? 3.25 : 3), mirror);
    buildBoulder3D(buffer, rx, ry, moss, false);
    const baked = buffer.bakeStaticCells();
    assert.ok(baked.cells.length > 350 && baked.cells.length < 5000);
    assert.ok(!buffer.mat.includes(3));
    assert.ok(baked.cells.every(c => c.py > 0 && c.py < 89 &&
      Math.abs(c.lxLocal) < buffer.worldSpanX * .49), 'rock was cropped by an existing body/reflection frame');
    assert.ok(baked.cells.every(c => [c.wx, c.wy, c.wz, c.nx, c.ny, c.nz].every(Number.isFinite)));
    assert.ok(new Set(baked.cells.map(c => `${c.nx.toFixed(1)},${c.ny.toFixed(1)},${c.nz.toFixed(1)}`)).size > 100,
      'independent rock lobes must retain actual curved lighting normals');
  }
});

test('moss is a sparse surface variant and lower-resolution rocks have bounded glyph work', () => {
  const counts = [];
  for (const resolution of [24, 40, 60]) {
    const buffer = new Ascii3DBuffer(resolution, Math.round(resolution * .75), 30 * 2.3, 25 * 3);
    buildBoulder3D(buffer, 30, 25, true, false);
    const occupied = Array.from(buffer.mat).filter(Boolean);
    const moss = occupied.filter(type => type === 5).length;
    assert.ok(occupied.length > 20 && occupied.length <= resolution * Math.round(resolution * .75));
    assert.ok(moss > 0 && moss < occupied.length * .20, 'moss stays a small cap rather than swallowing the stone');
    counts.push(occupied.length);
  }
  assert.ok(counts[0] < counts[1] && counts[1] < counts[2]);
});
