// World-space symbol tiles are baked once. The GPU animates wind, ripples and
// foot contact without rebuilding or uploading the meadow on every frame.
import { HALF_WORLD } from '../world/WorldSketchMap.js';
import { SUN_DIRECTION } from './DirectionalLight.js';
const TILE = 84, STEP_X = 2.8, STEP_Y = 4.2, STRIDE = 12;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const hash = (x, y, seed = 0) => {
  let n = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ seed;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
};

// Ground and vegetation are deliberately independent. Ruins are stone and leaf
// litter with a few weeds, rather than the same meadow recolored twelve times.
export const SURFACES = {
  waterfall_glade: { ground: [0.085, 0.19, 0.13], plant: [0.22, 0.53, 0.31], accent: [0.91, 0.66, 0.75], density: 0.68, height: 3.0, glyphs: '··,∙,:', accents: '✧❧♧', scatter: 0.018 },
  darkwood: { ground: [0.07, 0.15, 0.115], plant: [0.18, 0.40, 0.27], accent: [0.41, 0.65, 0.51], density: 0.48, height: 2.4, glyphs: '·∙,∷;', accents: '☘❧', scatter: 0.035 },
  elderwood_ridge: { ground: [0.07, 0.18, 0.17], plant: [0.20, 0.48, 0.42], accent: [0.39, 0.81, 0.76], density: 0.45, height: 2.7, glyphs: '·∙,:∷', accents: '✧♧', scatter: 0.022 },
  spider_hollow: { ground: [0.14, 0.13, 0.19], plant: [0.32, 0.31, 0.43], accent: [0.61, 0.63, 0.73], density: 0.24, height: 1.8, glyphs: '··,∷:', accents: '⌁⠶', scatter: 0.026 },
  mire_harbor: { ground: [0.075, 0.17, 0.19], plant: [0.27, 0.47, 0.31], accent: [0.26, 0.76, 0.64], density: 0.38, height: 3.4, glyphs: '·∙,⌁:', accents: '◦❧', scatter: 0.025 },
  crimson_crag: { ground: [0.23, 0.13, 0.075], plant: [0.60, 0.31, 0.12], accent: [0.94, 0.49, 0.17], density: 0.40, height: 2.3, glyphs: '·∙,∷:', accents: '❧▰', scatter: 0.055 },
  sunken_bastion: { ground: [0.18, 0.23, 0.26], plant: [0.29, 0.43, 0.30], accent: [0.55, 0.67, 0.64], density: 0.22, height: 1.6, glyphs: '·∙:─┄', accents: '▱⌑', scatter: 0.018 },
  sunken_crypt: { ground: [0.24, 0.17, 0.29], plant: [0.33, 0.43, 0.47], accent: [0.65, 0.67, 0.78], density: 0.15, height: 1.4, glyphs: '·∙:─┼', accents: '†◇', scatter: 0.016 },
  high_ground: { ground: [0.23, 0.27, 0.33], plant: [0.36, 0.47, 0.43], accent: [0.66, 0.76, 0.84], density: 0.23, height: 1.6, glyphs: '·∙:─∷', accents: '▱◦', scatter: 0.022 },
  ashen_peak: { ground: [0.24, 0.18, 0.16], plant: [0.38, 0.30, 0.20], accent: [1.0, 0.38, 0.10], density: 0.11, height: 1.1, glyphs: '··∙─∷', accents: '✦⋄', scatter: 0.009 },
  pale_citadel: { ground: [0.32, 0.36, 0.43], plant: [0.35, 0.48, 0.46], accent: [0.64, 0.82, 0.95], density: 0.09, height: 1.2, glyphs: '·∙:─┼', accents: '⟡◇', scatter: 0.020 },
  obelisk_sanctum: { ground: [0.29, 0.12, 0.16], plant: [0.49, 0.28, 0.18], accent: [0.92, 0.52, 0.20], density: 0.14, height: 1.3, glyphs: '·∙:─∷', accents: '✦⌖', scatter: 0.018 },
  silverwood: { ground: [0.10, 0.21, 0.21], plant: [0.28, 0.58, 0.53], accent: [0.68, 0.94, 0.87], density: 0.44, height: 2.6, glyphs: '·∙,∷:', accents: '☘✧', scatter: 0.025 },
  blossom_reach: { ground: [0.16, 0.21, 0.15], plant: [0.35, 0.59, 0.31], accent: [0.95, 0.52, 0.69], density: 0.60, height: 2.4, glyphs: '·∙,:∷', accents: '✿❀✧', scatter: 0.055 },
  amber_dunes: { ground: [0.39, 0.27, 0.12], plant: [0.56, 0.43, 0.19], accent: [0.90, 0.68, 0.28], density: 0.12, height: 1.4, glyphs: '·∙∿⌁:', accents: '⋄◦', scatter: 0.025 },
  drowned_coast: { ground: [0.10, 0.23, 0.26], plant: [0.25, 0.53, 0.45], accent: [0.41, 0.88, 0.89], density: 0.34, height: 3.0, glyphs: '·∙∿⌁:', accents: '◦♧', scatter: 0.030 },
  storm_reach: { ground: [0.21, 0.16, 0.32], plant: [0.42, 0.32, 0.53], accent: [0.76, 0.54, 0.98], density: 0.14, height: 1.7, glyphs: '·∙:─∷', accents: '⟡✦', scatter: 0.027 },
  frost_march: { ground: [0.36, 0.43, 0.51], plant: [0.43, 0.60, 0.65], accent: [0.78, 0.94, 1.0], density: 0.09, height: 1.1, glyphs: '·∙:─∷', accents: '✧⋄', scatter: 0.034 }
};

export function bakeTerrainTile(map, tx, ty, glyphIndex, lod = 1) {
  const cells = [];
  const add = (x, y, z, kind, size, ch, h, r, g, b, alpha, height = 0) =>
    cells.push(x, y, z, kind, size * lod, glyphIndex(ch), h, height, r, g, b, alpha);
  for (let row = 0; row < 20; row += lod) for (let col = 0; col < 30; col += lod) {
    const ix = tx * 30 + col, iy = ty * 20 + row;
    const h = hash(ix, iy, map.seed), h2 = hash(ix + 971, iy - 37, map.seed);
    const x = tx * TILE + col * STEP_X + STEP_X * lod * 0.5;
    const y = ty * TILE + row * STEP_Y + STEP_Y * lod * 0.5;
    const elev = map.getElevation(x, y), z = map.getTerrainZ(x, y, elev);
    if (elev <= 0.015 && !map.isOnBridge(x, y)) {
      // Regular horizontal rows make a continuous, dark reflecting surface.
      add(x, y, 0, 2, h > .95 ? 5.5 : 5.1, h > .93 ? '≋' : h > 0.68 ? '⌁' : h > 0.35 ? '─' : '·', h2,
        0.20, 0.38, 0.49, 0.55 + h * 0.25);
      continue;
    }
    const road = map.getRoadFactor(x, y);
    const surface = SURFACES[map.getSurfaceBiomeId?.(x, y) || map.getBiomeId(x, y)] || SURFACES.waterfall_glade;
    const north = map.getTerrainZ(x, y - 4), south = map.getTerrainZ(x, y + 4);
    const slope = south - north;
    const stone = elev > 0.57 || Math.abs(slope) > 9;
    const shade = clamp(0.62 + slope * 0.035 + h * 0.25, 0.35, 1);
    if (stone || road > 0.55) {
      const brightness = (stone ? 0.39 : 0.38) * shade;
      const glyphs = stone ? '·∙:∷─▱┄◇' : '·∙∷─◦';
      add(x, y, z, 0, 5.5, glyphs[Math.floor(h2 * glyphs.length)], h,
        brightness * (stone ? 0.9 : 1.13), brightness, brightness * (stone ? 1.02 : 0.78), 0.94);
      // Small moss islands break the strata without turning the rock green.
      if (stone && h2 > 0.16) continue;
      if (!stone) continue;
    } else {
      const light = (0.80 + h * 0.4) * shade;
      add(x, y, z, 0, 5, surface.glyphs[Math.floor(h2 * surface.glyphs.length)], h,
        surface.ground[0] * light, surface.ground[1] * light, surface.ground[2] * light, 0.91);
    }
    const clump = 0.5 + Math.sin(x * 0.041 + Math.cos(y * 0.025) * 2) * Math.cos(y * 0.033) * 0.5;
    if (h > 1 - surface.scatter) add(x, y, z + 0.7, 0, 4.3,
      surface.accents[Math.floor(h2 * surface.accents.length)], h,
      surface.accent[0] * shade, surface.accent[1] * shade, surface.accent[2] * shade, 0.82);
    // Unplanted patches let the ground, paths and feet read clearly. Clumps
    // cluster naturally while the overall instance budget falls substantially.
    if (h2 > surface.density * (0.65 + clump * 0.5)) continue;
    const light = (0.75 + h2 * 0.35) * shade;
    const rgb = surface.plant;
    const height = 0.8 + surface.height * (clump * 0.62 + h * 0.38);
    add(x + (h - 0.5) * 1.8, y, z + height, 1, 4.3 + height * 0.22,
      h > 0.8 ? '╴' : h > 0.52 ? '╱' : h > 0.27 ? '│' : '╲', h,
      rgb[0] * light, rgb[1] * light, rgb[2] * light, 0.92, height);
    if (clump > 0.72 && h > 0.7 && surface.density > 0.3) add(x + 1, y - 1.4, z + height + 0.6, 1, 4.8,
      h > 0.5 ? '╱' : '╲', h2, rgb[0] * light * 1.1, rgb[1] * light * 1.1, rgb[2] * light * 1.1, 0.85, height);
  }
  return new Float32Array(cells);
}

export class TerrainField {
  constructor(map, glyphIndex) {
    this.map = map; this.glyphIndex = glyphIndex; this.tiles = new Map();
    this.visible = []; this.count = 0;
  }

  prepare(cam, dispose = () => {}) {
    const lod = cam.zoom < .75 ? 4 : cam.zoom < 1.15 ? 2 : 1;
    const halfX = cam.vw / cam.zoom * 0.5 + 10;
    // Raised terrain projects upward; include terrain south of the viewport.
    const halfY = cam.vh / cam.zoom / 0.62 * 0.5 + 120;
    this.visible = []; this.count = 0;
    const needed = new Set();
    for (let ty = Math.floor((cam.y - halfY) / TILE); ty <= Math.floor((cam.y + halfY) / TILE); ty++) {
      for (let tx = Math.floor((cam.x - halfX) / TILE); tx <= Math.floor((cam.x + halfX) / TILE); tx++) {
        if (Math.abs(tx * TILE) > HALF_WORLD + TILE || Math.abs(ty * TILE) > HALF_WORLD + TILE) continue;
        const key = `${tx},${ty},${lod}`; needed.add(key);
        let tile = this.tiles.get(key);
        if (!tile) {
          tile = { data: bakeTerrainTile(this.map, tx, ty, this.glyphIndex, lod), vao: null, vbo: null };
          this.tiles.set(key, tile);
        }
        this.visible.push(tile); this.count += tile.data.length / STRIDE;
      }
    }
    for (const [key, tile] of this.tiles) {
      if (this.tiles.size <= Math.max(192, needed.size)) break;
      if (!needed.has(key)) { dispose(tile); this.tiles.delete(key); }
    }
  }

  dispose(gl) {
    if (gl) for (const tile of this.tiles.values()) {
      if (tile.vao) gl.deleteVertexArray(tile.vao);
      if (tile.vbo) gl.deleteBuffer(tile.vbo);
    }
    this.tiles.clear();
  }
}

export const terrainVertexShader = `#version 300 es
layout(location=0) in vec2 aCorner;
layout(location=1) in vec4 aWorld;
layout(location=2) in vec4 aGlyph;
layout(location=3) in vec4 aColor;
uniform vec2 uViewport;
uniform vec3 uCamera;
uniform float uTime, uDensity, uRain, uSplashGlyph;
uniform vec2 uAtlasGrid;
uniform vec3 uHero;
uniform vec4 uClimate;
uniform float uFxQuality;
out vec2 vUv;
out vec4 vColor;
out vec3 vWorld;
out float vReceiver;
void main() {
  vec3 world = aWorld.xyz;
  float kind = aWorld.w, h = aGlyph.z;
  vec4 color = aColor;
  float size = aGlyph.x, glyph = aGlyph.y;
  if (kind == 1.0) {
    float wave = sin(world.x * .035 + world.y * .021 + uTime * 1.6);
    world.x += wave * (0.45 + aGlyph.w * .19);
    vec2 delta = world.xy - uHero.xy;
    float contact = max(0., 1. - length(delta) / max(1., uHero.z));
    world.x += sign(delta.x) * contact * 5.;
    world.z -= contact * aGlyph.w * .85;
    color.rgb *= 0.85 + 0.15 * wave;
    if (h > uDensity) color.a = 0.;
  } else if (kind == 2.0) {
    float ripples = sin(world.y * .21 + world.x * .075 - uTime * 2.4);
    world.x += ripples * .55;
    // Analytic derivatives of two travelling world waves, not screen-space colour bands.
    float phaseA = world.x * .026 - world.y * .043 + uTime * .48;
    float phaseB = world.x * .057 + world.y * .036 - uTime * .72;
    float current = sin(phaseA), crossWave = sin(phaseB);
    vec2 gradient = vec2(.026, -.043) * (8.8 * cos(phaseA))
      + vec2(.057, .036) * (5.2 * cos(phaseB));
    vec3 normal = normalize(vec3(-gradient, 1.));
    vec3 viewDirection = normalize(vec3(0., .838671, .544639));
    vec3 sunDirection = vec3(${SUN_DIRECTION.join(', ')});
    vec3 halfDirection = normalize(viewDirection + sunDirection);
    float roughness = clamp(uRain, 0., 1.);
    float fresnel = .025 + .975 * pow(1. - max(0., dot(normal, viewDirection)), 5.);
    vec3 deepWater = vec3(.018, .040, .056);
    vec3 waterBody = mix(deepWater, aColor.rgb * vec3(.24, .26, .30), .65 + current * .08);
    vec3 skyReflection = vec3(.18, .23, .29) * (.9 + crossWave * .08);
    color.rgb = mix(waterBody, skyReflection, fresnel);
    float glint = pow(max(0., dot(normal, halfDirection)), mix(260., 90., roughness));
    color.rgb += vec3(.94, .92, .84) * glint * mix(.64, .22, roughness);
    color.rgb = mix(color.rgb, color.rgb * vec3(.87, .96, 1.10), uClimate.y * .2);
    float d = length((world.xy - uHero.xy) * vec2(1., .7));
    float ring = pow(max(0., sin(d * .24 - uTime * 4.)), 12.) * max(0., 1.-d/72.);
    color.rgb += ring * vec3(.12,.16,.18);
  }
  if (kind == 0.0 && uClimate.x > .05 && uFxQuality > .45) {
    // Heat only moves a fraction of a ground glyph. Actors, names and warning
    // outlines never enter this path, so the combat image stays pin-sharp.
    float hotStone = uClimate.x * (1. - uClimate.w) * smoothstep(.015, .13, color.r - color.b);
    float heatWave = sin(world.y * .075 + world.x * .014 + uTime * 1.55);
    world.x += heatWave * hotStone * .32 * uFxQuality;
    color.rgb += vec3(.035, .009, .001) * hotStone * (.5 + heatWave * .5);
  }
  float impact = step(.975, fract(h * 71. + floor(uTime * 9.) * .618)) * uRain;
  if (impact > .5) { glyph = uSplashGlyph; color.rgb = vec3(.42,.54,.58); size *= .65; }
  float warm = pow(max(0., 1.-length(world.xy-uHero.xy)/100.),2.);
  color.rgb += vec3(.055,.033,.008)*warm;
  vec2 screen = vec2((world.x-uCamera.x), (world.y-uCamera.y)*.62-world.z*.92)*uCamera.z+uViewport*.5;
  screen += aCorner * size * uCamera.z;
  vec2 ndc = screen/uViewport*2.-1.; ndc.y = -ndc.y;
  gl_Position=vec4(ndc,0.,1.);
  vec2 uv=aCorner+.5; uv.y=1.-uv.y;
  vec2 atlasCell=vec2(mod(glyph,uAtlasGrid.x),uAtlasGrid.y-1.-floor(glyph/uAtlasGrid.x));
  vUv=(atlasCell+clamp(uv,vec2(.03),vec2(.97)))/uAtlasGrid;
  vColor=color;
  // Receivers follow the same final wind/contact/water displacement as the glyph.
  // Zero means a non-emissive surface; -1 is reserved for plain labels and FX.
  vWorld=world;
  vReceiver=0.;
}`;
