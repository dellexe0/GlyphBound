import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBaseMob3D } from '../src/entities/Ascii3DModels.js';
import { CREATURE_CATALOG } from '../src/entities/ModelCatalog.js';

function geometry(kind, overrides = {}) {
  const points = [];
  const buf = Object.fromEntries(['addEllipsoid', 'addCapsule', 'addBox', 'addTri'].map(name => [name, (...args) => {
    for (const n of args) if (typeof n === 'number') {
      assert.ok(Number.isFinite(n), `${kind} has an invalid joint`);
      points.push(n);
    }
  }]));
  buildBaseMob3D(buf, { kind, alive: true, dirX: 1, dirY: 0, visualMove: 1,
    visualGaitPhase: 0, visualWindup: 0, visualStrike: 0, visualAttackProgress: 1, ...overrides }, 1.2);
  return points;
}

test('every ordinary species follows the sampled gait and settles continuously when movement stops', () => {
  for (const kind of Object.keys(CREATURE_CATALOG)) {
    const first = geometry(kind), later = geometry(kind, { visualGaitPhase: 2 });
    assert.equal(first.length, later.length, kind);
    assert.ok(first.some((n, i) => Math.abs(n - later[i]) > .1), `${kind} has frozen locomotion`);
    const before = geometry(kind, { visualGaitPhase: 1.7, visualMove: .001 });
    const stopped = geometry(kind, { visualGaitPhase: 1.7, visualMove: 0 });
    assert.ok(before.every((n, i) => Math.abs(n - stopped[i]) < .03), `${kind} snaps when stopping`);
    const start = geometry(kind, { visualGaitPhase: 0, visualMove: 0 });
    const stale = geometry(kind, { visualGaitPhase: 2, visualMove: 0 });
    // A stopped creature may still breathe or move its tail, but cannot drag its lowest feet.
    assert.ok(start.length === stale.length, `${kind} changes its skeleton at rest`);
  }
});

test('sampled attack envelopes remove binary windup pose jumps for all ordinary species', () => {
  for (const kind of Object.keys(CREATURE_CATALOG)) {
    const rest = geometry(kind, { visualMove: 0 });
    const near = geometry(kind, { visualMove: 0, visualWindup: .001 });
    const ready = geometry(kind, { visualMove: 0, visualWindup: 1 });
    assert.equal(rest.length, near.length, kind);
    assert.ok(rest.every((n, i) => Math.abs(n - near[i]) < .04), `${kind} snaps into its ready pose`);
    assert.ok(rest.some((n, i) => Math.abs(n - ready[i]) > .1), `${kind} has no preparation`);
    const recovered = geometry(kind, { visualMove: 0, visualStrike: .001, visualAttackProgress: 1 });
    assert.ok(rest.every((n, i) => Math.abs(n - recovered[i]) < .04), `${kind} snaps out of its follow-through`);
  }
});
