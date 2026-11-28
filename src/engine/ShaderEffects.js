const clamp = (value, min, max, fallback) => Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
const DEFAULT = { exposure: 1.19, saturation: 1.17, haze: .15, shafts: .30, sun: 1.08, clouds: .86, shadowStrength: .78, sunColor: [1, .86, .64], heat: 0, cold: .32, humidity: .45, fog: [.055, .105, .15] };
const WOODLAND = { haze: .22, shafts: .37, sun: 1.12, shadowStrength: .83, humidity: .65, fog: [.045, .12, .13] };
const ASHEN = { haze: .14, shafts: .16, sun: .65, sunColor: [1, .57, .31], heat: 1, cold: .08, humidity: .05, fog: [.15, .07, .055] };
const FROST = { haze: .16, shafts: .29, sun: 1, sunColor: [.76, .88, 1], cold: 1, humidity: .3, fog: [.08, .14, .22] };

// The base world and its frontier surface IDs deliberately share one palette.
export const ATMOSPHERES = Object.freeze({
  waterfall_glade: { haze: .18, shafts: .36, sun: 1.12, humidity: .72 },
  darkwood: WOODLAND, elderwood_ridge: WOODLAND, silverwood: { ...WOODLAND, cold: .65, shafts: .37, sunColor: [.83, .94, 1] },
  spider_hollow: { haze: .22, shafts: .1, cold: .6, fog: [.095, .075, .15] },
  mire: { haze: .24, humidity: 1, shafts: .12, fog: [.035, .12, .13] },
  mire_harbor: { haze: .23, humidity: 1, shafts: .16, fog: [.04, .13, .15] },
  drowned_coast: { haze: .2, humidity: 1, cold: .6, shafts: .24, fog: [.04, .15, .19] },
  crimson: { ...ASHEN, heat: .6 }, crimson_crag: { ...ASHEN, heat: .6 },
  ashen: ASHEN, ashen_peak: ASHEN,
  sunken_bastion: { haze: .12, shafts: .23, cold: .5 },
  sunken_crypt: { haze: .2, shafts: .12, sun: .56, cold: .7, fog: [.085, .075, .15] },
  high_ground: FROST, pale_citadel: FROST, frost_march: { ...FROST, shafts: .3 },
  obelisk_sanctum: { haze: .15, shafts: .14, heat: .35, fog: [.15, .07, .11] },
  storm_reach: { haze: .22, shafts: .21, cold: .8, fog: [.1, .075, .2] },
  blossom_reach: { haze: .11, shafts: .24, humidity: .65, fog: [.09, .12, .15] },
  amber_dunes: { haze: .16, shafts: .22, sun: 1.18, sunColor: [1, .82, .52], heat: .45, humidity: .08, fog: [.16, .115, .065] },
  archive: { exposure: 1.12, saturation: 1.16, haze: .08, shafts: 0, sun: 0, cold: .75, fog: [.04, .08, .13] }
});

export function resolveAtmosphere(options = {}) {
  if (!options || typeof options !== 'object') options = {};
  const biome = typeof options.biome === 'string' ? options.biome : 'waterfall_glade';
  const preset = { ...DEFAULT, ...ATMOSPHERES[biome] };
  const value = (key, min, max) => clamp(options[key], min, max, preset[key]);
  return { biome, exposure: value('exposure', .7, 1.4), saturation: value('saturation', .65, 1.5),
    haze: value('haze', 0, .45), shafts: value('shafts', 0, .4),
    heat: value('heat', 0, 1), cold: value('cold', 0, 1), humidity: value('humidity', 0, 1),
    sun: value('sun', 0, 1.5), clouds: value('clouds', 0, 1), shadowStrength: value('shadowStrength', 0, .95),
    sunColor: preset.sunColor.map((channel, i) => clamp(options.sunColor?.[i], 0, 1.5, channel)),
    rain: clamp(options.rain, 0, 1, 0),
    windX: clamp(options.windX, -90, 90, 5), windY: clamp(options.windY, -90, 90, 1.5),
    fog: preset.fog.map((channel, i) => clamp(options.fog?.[i], 0, 1, channel)) };
}

export function atmosphereQuality(level) { return level === 'low' ? .3 : level === 'balanced' ? .65 : 1; }

// The volume texture is a separate GPU ray-march through the same directional
// shadow map used by materials. Composite keeps the original glyph edges sharp;
// neither beams nor shadows are inferred from image brightness or screen stripes.
export const compositeFragmentShader = `#version 300 es
precision highp float;
uniform sampler2D uScene, uBloom, uVolume;
uniform float uHorizon, uTime, uDamage, uLightning, uFxQuality;
uniform vec2 uResolution;
uniform int uLightCount;
uniform vec4 uLights[8], uLightColors[8], uMist;
uniform vec4 uAtmosphere; // exposure, saturation, haze, scattering strength
uniform vec4 uClimate; // heat, cold, humidity, rain
uniform vec3 uFogColor;
in vec2 vUv;
out vec4 outColor;
void main() {
  vec3 scene = texture(uScene, vUv).rgb;
  vec3 bloom = texture(uBloom, vUv).rgb;
  vec4 volume = texture(uVolume, vUv);
  vec2 screen = vec2(vUv.x, 1.0 - vUv.y) * uResolution;
  float luminance = dot(scene, vec3(.2126, .7152, .0722));
  float shadowTone = 1.0 - smoothstep(.04, .45, luminance);
  float highlightTone = smoothstep(.34, .92, luminance);
  scene = max(vec3(0.), mix(vec3(luminance), scene, uAtmosphere.y));
  // Cool ambient bounce and warm specular highlights; material colour survives.
  scene *= vec3(.97, 1.015, 1.055) + vec3(-.012, .005, .035) * shadowTone * uClimate.y;
  scene += vec3(.020, .010, -.004) * highlightTone;
  for (int i = 0; i < 8; i++) {
    if (i >= uLightCount) break;
    vec2 offset = (screen - uLights[i].xy) / vec2(uLights[i].z, uLights[i].z * .64);
    float falloff = max(0., 1. - dot(offset, offset));
    falloff *= falloff * uLightColors[i].a;
    scene += scene * uLightColors[i].rgb * falloff * .46;
    scene += uLightColors[i].rgb * falloff * .009 * uHorizon;
  }
  // Beer-Lambert extinction plus integrated sunlight. The volume pass stops at
  // the receiver height of bodies, foliage and ground, including gaps in glyphs.
  scene = scene * (1. - clamp(volume.a, 0., .46)) + volume.rgb * uHorizon;
  float detailProtect = 1. - smoothstep(.13, .55, luminance);
  float distanceVeil = smoothstep(.12, .98, vUv.y);
  // Restrained distance colour is independent of volumetric sun visibility.
  float veil = uAtmosphere.z * distanceVeil * .17 * detailProtect * uHorizon;
  scene = mix(scene, uFogColor, veil);
  vec3 color = scene * uAtmosphere.x + bloom * .16;
  color = max(vec3(0.), color);
  color = (color * (1.07 + color * .08)) / (1. + color * .28);
  color = pow(color, vec3(.95));
  vec2 centered = vUv - .5;
  color *= 1. - dot(centered, centered) * .29;
  float edge = smoothstep(.12, .55, dot(centered, centered));
  color += vec3(.30, .012, .018) * edge * uDamage;
  color += vec3(.15, .19, .24) * uLightning;
  if (uMist.z > 0.) {
    vec2 m = (screen - uMist.xy) / uMist.zw;
    float drift = sin(m.x * 5. + uTime * .55) * .12 + sin(m.x * 11. - uTime * .8) * .055;
    float vertical = (m.y + drift) * 2.1;
    float waterfallCloud = exp(-m.x * m.x * 1.5 - vertical * vertical);
    waterfallCloud *= .7 + sin(m.x * 13. + m.y * 9. - uTime * .3) * .15;
    color = mix(color, vec3(.25, .34, .38), waterfallCloud * .19 * (.35 + detailProtect * .65));
  }
  outColor = vec4(clamp(color, 0., 1.), 1.);
}`;
