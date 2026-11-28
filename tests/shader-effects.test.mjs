import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveAtmosphere, atmosphereQuality, ATMOSPHERES, compositeFragmentShader } from '../src/engine/ShaderEffects.js';
import { SURFACES } from '../src/engine/TerrainField.js';
import { PureAsciiEngine } from '../src/engine/PureAsciiEngine.js';

test('every world surface has a finite restrained atmosphere and a distinct climate', () => {
  for (const biome of [...Object.keys(SURFACES), 'archive', 'unknown']) {
    const a = resolveAtmosphere({ biome, rain: .5 });
    assert.ok(a.exposure >= .7 && a.exposure <= 1.4);
    assert.ok(a.saturation >= .65 && a.saturation <= 1.5);
    assert.ok(a.haze >= 0 && a.haze <= .45);
    assert.ok(a.shafts >= 0 && a.shafts <= .4);
    for (const value of Object.values(a).flat()) if (typeof value === 'number') assert.ok(Number.isFinite(value));
    assert.equal(a.rain, .5);
    assert.ok(a.fog.every(channel => channel >= 0 && channel <= 1));
    if (biome in SURFACES) assert.ok(ATMOSPHERES[biome], biome + ' has no art direction');
  }
  assert.ok(resolveAtmosphere({ biome: 'ashen_peak' }).heat > .9);
  assert.ok(resolveAtmosphere({ biome: 'frost_march' }).cold > .9);
  assert.ok(resolveAtmosphere({ biome: 'mire_harbor' }).humidity > .9);
});

test('invalid atmosphere values are sanitized and preset arrays cannot be mutated through an instance', () => {
  const a = resolveAtmosphere({ exposure: NaN, saturation: Infinity, rain: -8, haze: 100, shafts: -1, heat: 2 });
  assert.equal(a.rain, 0); assert.equal(a.haze, .45); assert.equal(a.shafts, 0); assert.equal(a.heat, 1);
  assert.ok(Number.isFinite(a.exposure + a.saturation));
  a.fog[0] = 900;
  assert.ok(resolveAtmosphere().fog[0] < 1);
  for (const value of [undefined, null, '', 1]) assert.ok(resolveAtmosphere(value).fog.every(Number.isFinite));
});

test('atmosphere overrides work without WebGL and can return to the current biome defaults', () => {
  const renderer = Object.create(PureAsciiEngine.prototype);
  renderer.terrainClimate = { biome: 'ashen_peak', rain: .2 };
  renderer.setAtmosphere({ saturation: 1.4, shafts: .1, time: 12 });
  assert.equal(renderer.atmosphere.biome, 'ashen_peak');
  assert.equal(renderer.atmosphere.heat, 1); assert.equal(renderer.atmosphere.saturation, 1.4);
  assert.equal(renderer.sceneTime, 12);
  renderer.setAtmosphere(null);
  assert.equal(renderer.atmosphere.saturation, resolveAtmosphere({ biome: 'ashen_peak' }).saturation);
  assert.equal(renderer.atmosphere.rain, .2);
});

test('low quality attenuates atmosphere and the composite combines scene, bloom and independent geometry-lit volume', () => {
  assert.ok(atmosphereQuality('low') <= .35);
  assert.ok(atmosphereQuality('balanced') < atmosphereQuality('high'));
  assert.equal(atmosphereQuality('high'), 1);
  assert.equal(compositeFragmentShader.match(/texture\(/g).length, 3);
  assert.doesNotMatch(compositeFragmentShader, /texture\(uScene,\s*vUv\s*[+-]/);
});


test('sunlight profiles are configurable, finite and disabled underground', () => {
  const clear = resolveAtmosphere({ biome: 'waterfall_glade' });
  assert.ok(clear.sun > 1 && clear.shafts > .3);
  assert.ok(clear.shadowStrength > .7);
  assert.ok(clear.sunColor[0] > clear.sunColor[2]);
  const ice = resolveAtmosphere({ biome: 'frost_march' });
  assert.ok(ice.sunColor[2] > ice.sunColor[0]);
  const underground = resolveAtmosphere({ biome: 'archive' });
  assert.equal(underground.sun, 0); assert.equal(underground.shafts, 0);
  const invalid = resolveAtmosphere({ sun: NaN, shadowStrength: Infinity, sunColor: [Infinity, -1, NaN] });
  assert.ok(Number.isFinite(invalid.sun + invalid.shadowStrength));
  assert.deepEqual(invalid.sunColor, [1, 0, .64]);
  clear.sunColor[0] = 0;
  assert.equal(resolveAtmosphere({ biome: 'waterfall_glade' }).sunColor[0], 1);
});

test('weather fog and wind overrides preserve smooth finite climate transitions', () => {
  const source = [.11, .19, .23];
  const a = resolveAtmosphere({ biome: 'darkwood', fog: source, windX: -24, windY: 13 });
  assert.deepEqual(a.fog, source);
  assert.notEqual(a.fog, source);
  assert.equal(a.windX, -24); assert.equal(a.windY, 13);
  source[0] = 1;
  assert.equal(a.fog[0], .11);
  const b = resolveAtmosphere({ biome: 'darkwood', fog: [NaN, -7, Infinity], windX: NaN, windY: 600 });
  assert.deepEqual(b.fog, [.045, 0, .13]);
  assert.equal(b.windX, 5); assert.equal(b.windY, 90);
  const midway = resolveAtmosphere({fog:[.10,.15,.20]});
  assert.deepEqual(midway.fog, [.10,.15,.20]);
});
