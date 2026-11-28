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
  waterfall_glade: { ground: [0.085, 0.19, 0.13], plant: [0.22, 0.53, 0.31], accent: [0.91, 0.66, 0.75], density: 0.94, height: 6.4, glyphs: '··,∙,:', accents: '✿❧♧', scatter: 0.045 },
  darkwood: { ground: [0.07, 0.15, 0.115], plant: [0.18, 0.40, 0.27], accent: [0.41, 0.65, 0.51], density: 0.72, height: 4.8, glyphs: '·∙,∷;', accents: '☘❧', scatter: 0.045 },
  elderwood_ridge: { ground: [0.07, 0.18, 0.17], plant: [0.20, 0.48, 0.42], accent: [0.39, 0.81, 0.76], density: 0.70, height: 5.8, glyphs: '·∙,:∷', accents: '✧♧', scatter: 0.040 },
  spider_hollow: { ground: [0.14, 0.13, 0.19], plant: [0.32, 0.31, 0.43], accent: [0.61, 0.63, 0.73], density: 0.30, height: 3.0, glyphs: '··,∷:', accents: '⌁⠶', scatter: 0.035 },
  mire_harbor: { ground: [0.075, 0.17, 0.19], plant: [0.27, 0.47, 0.31], accent: [0.26, 0.76, 0.64], density: 0.78, height: 8.4, glyphs: '·∙,⌁:', accents: '◦❧', scatter: 0.050 },
  crimson_crag: { ground: [0.23, 0.13, 0.075], plant: [0.60, 0.31, 0.12], accent: [0.94, 0.49, 0.17], density: 0.64, height: 5.2, glyphs: '·∙,∷:', accents: '❧▰', scatter: 0.065 },
  sunken_bastion: { ground: [0.18, 0.23, 0.26], plant: [0.29, 0.43, 0.30], accent: [0.55, 0.67, 0.64], density: 0.28, height: 3.0, glyphs: '·∙:─┄', accents: '▱⌑', scatter: 0.025 },
  sunken_crypt: { ground: [0.24, 0.17, 0.29], plant: [0.33, 0.43, 0.47], accent: [0.65, 0.67, 0.78], density: 0.16, height: 2.1, glyphs: '·∙:─┼', accents: '†◇', scatter: 0.020 },
  high_ground: { ground: [0.23, 0.27, 0.33], plant: [0.36, 0.47, 0.43], accent: [0.66, 0.76, 0.84], density: 0.28, height: 3.4, glyphs: '·∙:─∷', accents: '▱◦', scatter: 0.028 },
  ashen_peak: { ground: [0.24, 0.18, 0.16], plant: [0.38, 0.30, 0.20], accent: [1.0, 0.38, 0.10], density: 0.10, height: 1.8, glyphs: '··∙─∷', accents: '✦⋄', scatter: 0.015 },
  pale_citadel: { ground: [0.32, 0.36, 0.43], plant: [0.35, 0.48, 0.46], accent: [0.64, 0.82, 0.95], density: 0.09, height: 2.0, glyphs: '·∙:─┼', accents: '⟡◇', scatter: 0.025 },
  obelisk_sanctum: { ground: [0.29, 0.12, 0.16], plant: [0.49, 0.28, 0.18], accent: [0.92, 0.52, 0.20], density: 0.17, height: 2.4, glyphs: '·∙:─∷', accents: '✦⌖', scatter: 0.025 },
  silverwood: { ground: [0.10, 0.21, 0.21], plant: [0.28, 0.58, 0.53], accent: [0.68, 0.94, 0.87], density: 0.76, height: 6.0, glyphs: '·∙,∷:', accents: '☘✧', scatter: 0.045 },
  blossom_reach: { ground: [0.16, 0.21, 0.15], plant: [0.35, 0.59, 0.31], accent: [0.95, 0.52, 0.69], density: 0.90, height: 5.8, glyphs: '·∙,:∷', accents: '✿❀✧', scatter: 0.110 },
  amber_dunes: { ground: [0.39, 0.27, 0.12], plant: [0.56, 0.43, 0.19], accent: [0.90, 0.68, 0.28], density: 0.17, height: 3.5, glyphs: '·∙∿⌁:', accents: '⋄◦', scatter: 0.035 },
  drowned_coast: { ground: [0.10, 0.23, 0.26], plant: [0.25, 0.53, 0.45], accent: [0.41, 0.88, 0.89], density: 0.70, height: 7.6, glyphs: '·∙∿⌁:', accents: '◦♧', scatter: 0.045 },
  storm_reach: { ground: [0.21, 0.16, 0.32], plant: [0.42, 0.32, 0.53], accent: [0.76, 0.54, 0.98], density: 0.24, height: 3.6, glyphs: '·∙:─∷', accents: '⟡✦', scatter: 0.035 },
  frost_march: { ground: [0.36, 0.43, 0.51], plant: [0.43, 0.60, 0.65], accent: [0.78, 0.94, 1.0], density: 0.14, height: 2.8, glyphs: '·∙:─∷', accents: '✧⋄', scatter: 0.040 }
};

// Low foliage, seed heads and mineral litter give each biome a different
// silhouette, rather than changing only the colour of an identical lawn.
export const FLORA = {
  waterfall_glade: { blades: '│╱╲╵', undergrowth: '♧☘❧', litter: '◦⋄', cover: .21, tufts: .70 },
  darkwood: { blades: '╱╲│❧', undergrowth: '❧❦☙', litter: '⌁⠶', cover: .30, tufts: .48 },
  elderwood_ridge: { blades: '╱│╲⌇', undergrowth: '❦♧❧', litter: '⋄◦', cover: .25, tufts: .55 },
  spider_hollow: { blades: '╵╲╱⌇', undergrowth: '⠶☙⌁', litter: '⠶⌁', cover: .19, tufts: .16 },
  mire_harbor: { blades: '│⌇╷╵', undergrowth: '❧♧⌁', litter: '◦⌁', cover: .26, tufts: .72 },
  crimson_crag: { blades: '╱╲╵│', undergrowth: '❧☙♧', litter: '⋄▱', cover: .19, tufts: .45 },
  sunken_bastion: { blades: '╵╱╲', undergrowth: '♧⌁❧', litter: '▱⌑', cover: .14, tufts: .12 },
  sunken_crypt: { blades: '╵╷╲', undergrowth: '⠶⌁', litter: '◇⌑', cover: .10, tufts: .04 },
  high_ground: { blades: '╱╲╵', undergrowth: '♧☙', litter: '▱⋄', cover: .15, tufts: .14 },
  ashen_peak: { blades: '╵╷╲', undergrowth: '⌁∷', litter: '⋄▱', cover: .04, tufts: 0 },
  pale_citadel: { blades: '╵╷╱', undergrowth: '⌁♧', litter: '◇▱', cover: .06, tufts: 0 },
  obelisk_sanctum: { blades: '╷╱╲', undergrowth: '☙⌁', litter: '⋄▱', cover: .09, tufts: .05 },
  silverwood: { blades: '│╱╲⌇', undergrowth: '❦☘♧', litter: '◦⋄', cover: .28, tufts: .62 },
  blossom_reach: { blades: '│╱╲╵', undergrowth: '☘♧❧', litter: '◦☙', cover: .23, tufts: .62 },
  amber_dunes: { blades: '╱╲⌇', undergrowth: '╵☙', litter: '∿⋄', cover: .08, tufts: .08 },
  drowned_coast: { blades: '⌇│╱╵', undergrowth: '❧♧⌁', litter: '◦∘', cover: .22, tufts: .60 },
  storm_reach: { blades: '╱╲⌇', undergrowth: '☙♧', litter: '◇⋄', cover: .13, tufts: .10 },
  frost_march: { blades: '╵╱╲', undergrowth: '⌁☙', litter: '⋄◦', cover: .09, tufts: .04 }
};

const DETAIL_QUALITY = {
  low: { density: .66, tufts: 0, cover: 0 },
  balanced: { density: .86, tufts: .42, cover: .45 },
  high: { density: 1, tufts: 1, cover: 1 }
};
const qualityName = quality => Object.hasOwn(DETAIL_QUALITY, quality) ? quality : 'high';
const pick = (alphabet, h) => alphabet[Math.min(alphabet.length - 1, Math.floor(h * alphabet.length))];

// Subdivide the glyph itself: the lower fifth stays rooted while the upper
// strokes curve in the wind. Keep the CPU sampler and GLSL below in sync.
export const GRASS_SEGMENTS = 4;
export function grassBendWeight(t) {
  const u = clamp((t - .2) / .8, 0, 1);
  return u * u * (3 - 2 * u);
}
export function sampleGrassBend(x, y, height, phase, time, wind, hero, out = {}) {
  const speed = Math.hypot(wind.windX, wind.windY);
  const nx = speed > .01 ? wind.windX / speed : 0;
  const ny = speed > .01 ? wind.windY / speed : 0;
  const gust = .72 + .18 * Math.sin(x * .011 - y * .008 + time * .64)
    + .10 * Math.sin(time * 1.17 + phase * Math.PI * 2);
  const flutter = Math.sin(time * (1.65 + phase * .7) + phase * Math.PI * 2 + x * .071 + y * .047);
  const bend = Math.min(2.4, speed * .055) * (.45 + height * .12) * (gust + .18 * flutter);
  const dx = x - hero.x, dy = y - hero.y, distance = Math.hypot(dx, dy);
  const contact = Math.max(0, 1 - distance / Math.max(1, hero.radius));
  out.tipX = nx * bend + dx / Math.max(1, distance) * contact * height * .65;
  out.tipY = ny * bend + dy / Math.max(1, distance) * contact * height * .4;
  const drop = Math.min(height * .08, bend * bend / Math.max(2, height * 2)) + contact * height * .32;
  // Prevent the curved strips folding over when a storm and a foot push in
  // the same direction. This bound is in the same projected units as GLSL.
  out.tipDrop = Math.min(drop, height * .45 - out.tipY * (.62 / .92));
  return out;
}

export const terrainGlyphMesh = (() => {
  const vertices = [];
  for (let band = 0; band < GRASS_SEGMENTS; band++) {
    const top = -.5 + band / GRASS_SEGMENTS, bottom = top + 1 / GRASS_SEGMENTS;
    vertices.push(-.5, top, .5, top, -.5, bottom, -.5, bottom, .5, top, .5, bottom);
  }
  return new Float32Array(vertices);
})();

export function bakeTerrainTile(map, tx, ty, glyphIndex, lod = 1, quality = 'high') {
  lod = lod >= 4 ? 4 : lod >= 2 ? 2 : 1;
  const detail = DETAIL_QUALITY[qualityName(quality)];
  const cells = [];
  const add = (x, y, z, kind, size, ch, h, r, g, b, alpha, height = 0) =>
    cells.push(x, y, z, kind, size * lod, glyphIndex(ch), h, height, r, g, b, alpha);
  for (let row = 0; row < 20; row += lod) for (let col = 0; col < 30; col += lod) {
    const ix = tx * 30 + col, iy = ty * 20 + row;
    const h = hash(ix, iy, map.seed), h2 = hash(ix + 971, iy - 37, map.seed);
    const x = tx * TILE + col * STEP_X + STEP_X * lod * 0.5;
    const y = ty * TILE + row * STEP_Y + STEP_Y * lod * 0.5;
    const elev = map.getElevation(x, y), z = map.getTerrainZ(x, y, elev);
    const bridge = map.isOnBridge(x, y);
    if (elev <= 0.015 && !bridge) {
      // Regular horizontal rows make a continuous, dark reflecting surface.
      add(x, y, 0, 2, h > .95 ? 5.5 : 5.1, h > .93 ? '≋' : h > 0.68 ? '⌁' : h > 0.35 ? '─' : '·', h2,
        0.20, 0.38, 0.49, 0.55 + h * 0.25);
      continue;
    }
    const road = map.getRoadFactor(x, y);
    const biome = map.getSurfaceBiomeId?.(x, y) || map.getBiomeId(x, y);
    const surface = SURFACES[biome] || SURFACES.waterfall_glade;
    const flora = FLORA[biome] || FLORA.waterfall_glade;
    const north = map.getTerrainZ(x, y - 4), south = map.getTerrainZ(x, y + 4);
    const slope = south - north;
    const stone = elev > 0.57 || Math.abs(slope) > 9;
    const shade = clamp(0.62 + slope * 0.035 + h * 0.25, 0.35, 1);
    if (stone || road > 0.55 || bridge) {
      const brightness = (stone ? 0.39 : 0.38) * shade;
      const glyphs = stone ? '·∙:∷─▱┄◇' : '·∙∷─◦';
      add(x, y, z, 0, 5.5, glyphs[Math.floor(h2 * glyphs.length)], h,
        brightness * (stone ? 0.9 : 1.13), brightness, brightness * (stone ? 1.02 : 0.78), 0.94);
    } else {
      const light = (0.80 + h * 0.4) * shade;
      add(x, y, z, 0, 5, surface.glyphs[Math.floor(h2 * surface.glyphs.length)], h,
        surface.ground[0] * light, surface.ground[1] * light, surface.ground[2] * light, 0.91);
    }
    // Never place foliage or litter on a bridge or the walked trail. A soft
    // shoulder thins the plants before that hard boundary is reached.
    if (bridge || road > .32) continue;
    const clump = .5 + Math.sin(x * .047 + Math.cos(y * .026) * 2.1) * Math.cos(y * .039) * .5;
    const patch = .5 + Math.sin(x * .014 + y * .011 + (map.seed % 97)) * .5;
    const h3 = hash(ix - 539, iy + 173, map.seed), h4 = hash(ix + 181, iy + 683, map.seed);
    const rgb = surface.plant;
    // At most one low layer per cell: moss/ferns in fertile patches, exposed
    // pebbles, shells and fallen leaves in the gaps. It disappears at far LOD.
    if (lod < 4 && h3 < flora.cover * detail.cover * (stone ? .38 : .55 + clump * .8)) {
      const living = h4 < (stone ? .55 : .76);
      const height = living ? (stone ? .45 + h * .5 : .7 + h * 1.8) : .35;
      const light = shade * (living ? .72 + h4 * .3 : .72);
      add(x, y, z + height, living ? 1 : 0, living ? 4.4 + h * 1.8 : 3.1 + h * 1.2,
        pick(living ? flora.undergrowth : flora.litter, h2), h3,
        (living ? rgb[0] : surface.accent[0]) * light,
        (living ? rgb[1] : surface.accent[1]) * light,
        (living ? rgb[2] : surface.accent[2]) * light, living ? .82 : .65, height);
    }
    // Rocky escarpments retain only the low moss above. Meadows get several
    // blade heights per clump, with open corridors between the broad patches.
    if (stone || h2 > surface.density * detail.density * (.48 + clump * .62 + patch * .18) * (1 - road * 2.4)) continue;
    const px = x + (h - .5) * 1.8, py = y + (h4 - .5) * 1.6;
    const plantElev = map.getElevation(px, py);
    if (plantElev <= .015 || map.isOnBridge(px, py) || map.getRoadFactor(px, py) > .32) continue;
    const plantZ = map.getTerrainZ(px, py, plantElev);
    const light = (.76 + h3 * .34 + patch * .10) * shade;
    const height = 1.1 + surface.height * (.43 + clump * .43 + h * .23);
    const size = 4.8 + height * .44;
    add(px, py, plantZ + height, 1, size, pick(flora.blades, h4), h,
      rgb[0] * light, rgb[1] * light, rgb[2] * light, .94, height);
    // The final slot is a seed head/flower or a companion blade. Both use the
    // same validated root, so wind and contact bending remain a coherent tuft.
    if (lod < 4 && h4 > 1 - surface.scatter * (1 + clump * 1.8) * detail.density) {
      const flowerHeight = height + .7;
      add(px, py, plantZ + flowerHeight, 3, 3.5 + h3 * 1.7, pick(surface.accents, h3), h,
        surface.accent[0] * shade, surface.accent[1] * shade, surface.accent[2] * shade, .9, flowerHeight);
    } else if (lod === 1 && h3 < flora.tufts * detail.tufts * (.3 + clump * .75)) {
      const bladeHeight = height * (.54 + h4 * .26);
      add(px, py, plantZ + bladeHeight, 1, size * .84, h4 < .5 ? '╲' : '╱', h,
        rgb[0] * light * .78, rgb[1] * light * .86, rgb[2] * light * .79, .87, bladeHeight);
    }
  }
  return new Float32Array(cells);
}

export class TerrainField {
  constructor(map, glyphIndex) {
    this.map = map; this.glyphIndex = glyphIndex; this.tiles = new Map();
    this.visible = []; this.count = 0;
  }

  prepare(cam, dispose = () => {}, quality = 'high') {
    quality = qualityName(quality);
    const lod = cam.zoom < .75 ? 4 : cam.zoom < 1.15 ? 2 : 1;
    const halfX = cam.vw / cam.zoom * 0.5 + 10;
    // Raised terrain projects upward; include terrain south of the viewport.
    const halfY = cam.vh / cam.zoom / 0.62 * 0.5 + 120;
    this.visible = []; this.count = 0;
    const needed = new Set();
    for (let ty = Math.floor((cam.y - halfY) / TILE); ty <= Math.floor((cam.y + halfY) / TILE); ty++) {
      for (let tx = Math.floor((cam.x - halfX) / TILE); tx <= Math.floor((cam.x + halfX) / TILE); tx++) {
        if (Math.abs(tx * TILE) > HALF_WORLD + TILE || Math.abs(ty * TILE) > HALF_WORLD + TILE) continue;
        const key = `${tx},${ty},${lod},${quality}`; needed.add(key);
        let tile = this.tiles.get(key);
        if (!tile) {
          tile = { data: bakeTerrainTile(this.map, tx, ty, this.glyphIndex, lod, quality), vao: null, vbo: null };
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
uniform vec2 uWind;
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
  vec2 corner = aCorner;
  if (kind == 1.0 || kind == 3.0) {
    float windSpeed = length(uWind);
    vec2 windDirection = windSpeed > .01 ? uWind / windSpeed : vec2(0.);
    float height = kind == 3.0 ? aGlyph.w : size / .92;
    float gust = .72 + .18 * sin(world.x * .011 - world.y * .008 + uTime * .64)
      + .10 * sin(uTime * 1.17 + h * 6.28318530718);
    float flutter = sin(uTime * (1.65 + h * .7) + h * 6.28318530718 + world.x * .071 + world.y * .047);
    float bend = min(2.4, windSpeed * .055) * (.45 + height * .12) * (gust + .18 * flutter);
    // Contact is measured at the original root, never at a wind-shifted tip.
    vec2 delta = aWorld.xy - uHero.xy;
    float distance = length(delta);
    float contact = max(0., 1. - distance / max(1., uHero.z));
    vec2 tip = windDirection * bend + delta / max(1., distance) * contact * height * vec2(.65, .4);
    float drop = min(height * .08, bend * bend / max(2., height * 2.)) + contact * height * .32;
    drop = min(drop, height * .45 - tip.y * (.62 / .92));
    float weight = 1.;
    if (kind == 1.0) {
      float t = .5 - aCorner.y;
      weight = smoothstep(.2, 1., t);
      // aWorld.z retains the baked stem height; the quad's bottom is the
      // actual terrain root, not a billboard floating above it.
      world.z = aWorld.z - aGlyph.w + t * height;
      world.x += aCorner.x * size;
      corner = vec2(0.);
    }
    world.xy += tip * weight;
    world.z -= drop * weight;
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
  if (kind == 0.0) {
    float wet = clamp(uRain, 0., 1.);
    color.rgb *= mix(vec3(1.), vec3(.67, .74, .80), wet * .7);
    float glint = pow(max(0., sin(world.x * .43 + world.y * .71 + uTime * .8)), 28.);
    color.rgb += vec3(.11, .15, .18) * glint * wet * step(.87, h);
  }
  float impact = step(.975, fract(h * 71. + floor(uTime * 9.) * .618)) * uRain;
  if (kind != 1.0 && kind != 3.0 && impact > .5) { glyph = uSplashGlyph; color.rgb = vec3(.42,.54,.58); size *= .65; }
  float warm = pow(max(0., 1.-length(world.xy-uHero.xy)/100.),2.);
  color.rgb += vec3(.055,.033,.008)*warm;
  vec2 screen = vec2((world.x-uCamera.x), (world.y-uCamera.y)*.62-world.z*.92)*uCamera.z+uViewport*.5;
  screen += corner * size * uCamera.z;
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
