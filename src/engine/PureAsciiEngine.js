import { QUALITY } from './Performance.js';
import { DirectionalLight, sunShadowGLSL, heightPackingGLSL } from './DirectionalLight.js';
import { TerrainField, terrainVertexShader, terrainGlyphMesh, GRASS_SEGMENTS, grassBendWeight, sampleGrassBend } from './TerrainField.js';
import { resolveAtmosphere, atmosphereQuality, compositeFragmentShader } from './ShaderEffects.js';
import { CHARSET, DENSITY_RAMP, GLYPH_FONT, ACTOR_CHARSET, ACTOR_GLYPH_OFFSET, ATLAS_GLYPHS, createAtlasLayout } from './GlyphPalette.js';
export { CHARSET, DENSITY_RAMP } from './GlyphPalette.js';
/**
 * Unicode character rendering (WebGL2 instancing + Canvas2D fallback).
 * Shared symbol atlas, coloured material glyphs and restrained luminous lighting.
 */

const CHAR_TO_INDEX = new Map();
for (let i = 0; i < CHARSET.length; i++) {
  CHAR_TO_INDEX.set(CHARSET[i], i);
}
const ACTOR_CHAR_TO_INDEX = new Map(Array.from(ACTOR_CHARSET, (ch, i) => [ch, ACTOR_GLYPH_OFFSET + i]));

const MAX_INSTANCES = 262144;
const FLOATS_PER_INSTANCE = 12; // x, y, size, glyphIndex, r, g, b, a

function createGlyphAtlasCanvas(maxTextureSize = 2048) {
  const count = ATLAS_GLYPHS.length;
  const layout = createAtlasLayout(count, maxTextureSize);
  const { cell, columns, rows } = layout;
  const canvas = document.createElement('canvas');
  canvas.width = cell * columns;
  canvas.height = cell * rows;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';

  for (let i = 1; i < count; i++) {
    const ch = ATLAS_GLYPHS[i];
    if (i === 1 || i === ACTOR_GLYPH_OFFSET) ctx.font = `${i < ACTOR_GLYPH_OFFSET ? 400 : 700} ${Math.round(cell * 0.82)}px ${GLYPH_FONT}`;
    const x = (i % columns) * cell, y = Math.floor(i / columns) * cell;
    // Each cell is clipped: wide fallback-font symbols cannot bleed into neighbours.
    ctx.save(); ctx.beginPath(); ctx.rect(x + 2, y + 2, cell - 4, cell - 4); ctx.clip();
    ctx.fillText(ch, x + cell * 0.5, y + cell * 0.51, cell * .84);
    ctx.restore();
  }
  return { canvas, layout };
}

export class PureAsciiEngine {
  constructor(displayCanvas) {
    this.canvas = displayCanvas;
    this.width = Math.max(1, displayCanvas.width || window.innerWidth || 1280);
    this.height = Math.max(1, displayCanvas.height || window.innerHeight || 720);
    this.dpr = 1;

    this.normalBuf = new Float32Array(MAX_INSTANCES * FLOATS_PER_INSTANCE);
    this.glowBuf = new Float32Array(MAX_INSTANCES * FLOATS_PER_INSTANCE);
    this.normalCount = 0;
    this.glowCount = 0;

    this.quality = 'high';
    this.atmosphere = resolveAtmosphere();
    this.atmosphereOverride = null;
    this.lights = new Float32Array(32);
    this.lightColors = new Float32Array(32);
    this.lightCount = 0;
    this.gl = null;
    this.ctx2d = null;
    const atlas = createGlyphAtlasCanvas();
    this.atlasCanvas = atlas.canvas;
    this.atlasLayout = atlas.layout;

    try {
      const gl = displayCanvas.getContext('webgl2', {
        alpha: false,
        antialias: false,
        preserveDrawingBuffer: false,
        powerPreference: 'high-performance'
      });
      if (gl) {
        this.gl = gl;
        this._initWebGL(gl);
      } else {
        this.ctx2d = displayCanvas.getContext('2d');
      }
    } catch {
      this.ctx2d = displayCanvas.getContext('2d');
    }
  }

  _initWebGL(gl) {
    const maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    if (this.atlasCanvas.width > maxTextureSize || this.atlasCanvas.height > maxTextureSize) {
      const atlas = createGlyphAtlasCanvas(maxTextureSize);
      this.atlasCanvas = atlas.canvas; this.atlasLayout = atlas.layout;
    }
    const compile = (type, src) => {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        throw new Error(gl.getShaderInfoLog(sh));
      }
      return sh;
    };

    const link = (vsSrc, fsSrc) => {
      const p = gl.createProgram();
      gl.attachShader(p, compile(gl.VERTEX_SHADER, vsSrc));
      gl.attachShader(p, compile(gl.FRAGMENT_SHADER, fsSrc));
      gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        throw new Error(gl.getProgramInfoLog(p));
      }
      return p;
    };

    const vsGlyph = `#version 300 es
      layout(location = 0) in vec2 aCorner;
      layout(location = 1) in vec4 aRect;   // x, y, size, glyphIndex
      layout(location = 2) in vec4 aColor;  // r, g, b, a
      layout(location = 3) in vec4 aWorld;  // world xyz, receiver emissive (-1 = unlit)

      uniform vec2 uViewport;
      uniform vec2 uAtlasGrid;

      out vec2 vUv;
      out vec4 vColor;
      out vec3 vWorld;
      out float vReceiver;

      void main() {
        vec2 screenPos = aRect.xy + aCorner * (aRect.w < 0.0 ? vec2(-aRect.w, aRect.z) : vec2(aRect.z));
        vec2 ndc = (screenPos / uViewport) * 2.0 - 1.0;
        ndc.y = -ndc.y;
        gl_Position = vec4(ndc, 0.0, 1.0);

        vec2 localUv = aCorner + 0.5;
        localUv.y = 1.0 - localUv.y;
        float clampedX = clamp(localUv.x, 0.03, 0.97);
        vec2 atlasCell = vec2(mod(aRect.w, uAtlasGrid.x), uAtlasGrid.y - 1.0 - floor(aRect.w / uAtlasGrid.x));
        vUv = aRect.w < 0.0 ? vec2(-1.0) : (atlasCell + vec2(clampedX, clamp(localUv.y, .03, .97))) / uAtlasGrid;
        vColor = aColor;
        vWorld = aWorld.xyz; vReceiver = aWorld.w;
      }
    `;

    const fsGlyph = `#version 300 es
      precision highp float;
      uniform sampler2D uAtlas;
      in vec2 vUv;
      in vec4 vColor;
      in vec3 vWorld;
      in float vReceiver;
      layout(location=0) out vec4 outColor;
      layout(location=1) out vec4 outSurface;
      ${sunShadowGLSL}
      ${heightPackingGLSL}
      void main() {
        outSurface = vec4(0.);
        if (vUv.x < 0.) { outColor = vColor; return; }
        float alpha = clamp(texture(uAtlas, vUv).a * 1.18, 0., 1.) * vColor.a;
        bool receiver = vReceiver >= 0.;
        if (alpha < .03 && !receiver) discard;
        vec3 color = vColor.rgb;
        if (receiver) {
          // A solid sample writes height throughout its cell, even in the
          // spaces between ink strokes. Beams stop at a body, not its letters.
          outSurface = vec4(packSurfaceHeight(vWorld.z), 1., 1.);
          if (uShadowEnabled > .5) {
            float visibility = mix(1., sunVisibility(vWorld) * sunCloudVisibility(vWorld), uShadowStrength);
            vec3 sunlight = vec3(.40,.52,.67) + uSunColor * visibility * 1.08 * uSunStrength;
            color *= mix(sunlight, vec3(1.), clamp(vReceiver, 0., 1.));
          }
        }
        outColor = vec4(color, alpha < .03 ? 0. : alpha);
      }
    `;

    this.glyphProg = link(vsGlyph, fsGlyph);
    this.uViewportLoc = gl.getUniformLocation(this.glyphProg, 'uViewport');
    this.uAtlasGridLoc = gl.getUniformLocation(this.glyphProg, 'uAtlasGrid');
    this.uAtlasLoc = gl.getUniformLocation(this.glyphProg, 'uAtlas');
    this.terrainProg = link(terrainVertexShader, fsGlyph);
    this.terrainUniforms = Object.fromEntries(['uViewport', 'uCamera', 'uTime', 'uAtlasGrid', 'uDensity', 'uHero', 'uShadowCount', 'uShadows', 'uAtlas', 'uRain', 'uSplashGlyph', 'uClimate', 'uFxQuality', 'uWind'].map(name => [name, gl.getUniformLocation(this.terrainProg, name)]));
    this.terrainShadows = new Float32Array(24 * 4);
    this.directionalLight = new DirectionalLight(gl);
    this.glyphLightU = this.directionalLight.uniforms(this.glyphProg);
    this.terrainLightU = this.directionalLight.uniforms(this.terrainProg);

    // Fullscreen Post-Process Shaders (Twilight Valley Haze + 9-Tap GPU Gaussian Bloom!)
    const vsQuad = `#version 300 es
      layout(location = 0) in vec2 aPos;
      out vec2 vUv;
      void main() {
        vUv = aPos + 0.5;
        gl_Position = vec4(aPos * 2.0, 0.0, 1.0);
      }
    `;

    const fsBloomExtract = `#version 300 es
      precision mediump float;
      uniform sampler2D uScene;
      in vec2 vUv;
      out vec4 outColor;
      void main() {
        vec3 col = texture(uScene, vUv).rgb;
        float lum = dot(col, vec3(0.2126, 0.7152, 0.0722));
        float boost = smoothstep(0.48, 0.94, lum);
        outColor = vec4(col * boost * 1.14, 1.0);
      }
    `;

    const fsBlur = `#version 300 es
      precision mediump float;
      uniform sampler2D uTex;
      uniform vec2 uDir;
      in vec2 vUv;
      out vec4 outColor;
      void main() {
        vec3 sum = texture(uTex, vUv).rgb * 0.227027;
        sum += texture(uTex, vUv + uDir * 1.3846).rgb * 0.316216;
        sum += texture(uTex, vUv - uDir * 1.3846).rgb * 0.316216;
        sum += texture(uTex, vUv + uDir * 3.2307).rgb * 0.070270;
        sum += texture(uTex, vUv - uDir * 3.2307).rgb * 0.070270;
        outColor = vec4(sum, 1.0);
      }
    `;

    const fsComposite = compositeFragmentShader;

    this.extractProg = link(vsQuad, fsBloomExtract);
    this.uExtractScene = gl.getUniformLocation(this.extractProg, 'uScene');

    this.blurProg = link(vsQuad, fsBlur);
    this.uBlurTex = gl.getUniformLocation(this.blurProg, 'uTex');
    this.uBlurDir = gl.getUniformLocation(this.blurProg, 'uDir');

    this.compProg = link(vsQuad, fsComposite);
    this.uCompScene = gl.getUniformLocation(this.compProg, 'uScene');
    this.uCompBloom = gl.getUniformLocation(this.compProg, 'uBloom');
    this.uCompVolume = gl.getUniformLocation(this.compProg, 'uVolume');
    this.uCompHorizon = gl.getUniformLocation(this.compProg, 'uHorizon');
    this.uCompTime = gl.getUniformLocation(this.compProg, 'uTime');
    this.uCompDamage = gl.getUniformLocation(this.compProg, 'uDamage');
    this.uCompLightning = gl.getUniformLocation(this.compProg, 'uLightning');
    this.uCompResolution = gl.getUniformLocation(this.compProg, 'uResolution');
    this.uCompLightCount = gl.getUniformLocation(this.compProg, 'uLightCount');
    this.uCompLights = gl.getUniformLocation(this.compProg, 'uLights[0]');
    this.uCompLightColors = gl.getUniformLocation(this.compProg, 'uLightColors[0]');
    this.uCompMist = gl.getUniformLocation(this.compProg, 'uMist');
    this.uCompAtmosphere = gl.getUniformLocation(this.compProg, 'uAtmosphere');
    this.uCompClimate = gl.getUniformLocation(this.compProg, 'uClimate');
    this.uCompFogColor = gl.getUniformLocation(this.compProg, 'uFogColor');
    this.uCompFxQuality = gl.getUniformLocation(this.compProg, 'uFxQuality');

    this.quadVao = gl.createVertexArray();
    gl.bindVertexArray(this.quadVao);
    const fsVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, fsVbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5]),
      gl.STATIC_DRAW
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);

    this.horizonGlow = 1.0;

    this.glyphVao = gl.createVertexArray();
    gl.bindVertexArray(this.glyphVao);

    const qVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, qVbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-0.5, -0.5, 0.5, -0.5, -0.5, 0.5, -0.5, 0.5, 0.5, -0.5, 0.5, 0.5]),
      gl.STATIC_DRAW
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    this.instanceVbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceVbo);
    gl.bufferData(gl.ARRAY_BUFFER, MAX_INSTANCES * FLOATS_PER_INSTANCE * 4, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 48, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, 48, 16);
    gl.vertexAttribDivisor(2, 1);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 4, gl.FLOAT, false, 48, 32);
    gl.vertexAttribDivisor(3, 1);
    gl.bindVertexArray(null);

    this.terrainQuad = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.terrainQuad);
    gl.bufferData(gl.ARRAY_BUFFER, terrainGlyphMesh, gl.STATIC_DRAW);

    this.atlasTex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.atlasCanvas);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    this._createRenderTargets = (w, h) => {
      const makeTarget = (tw, th, metadata = false) => {
        const tex = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, tw, th, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        const fbo = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        let surfaceTex = null;
        if (metadata) {
          surfaceTex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, surfaceTex);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, tw, th, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, surfaceTex, 0);
          gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
        }
        if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw new Error('Scene framebuffer incomplete');
        return { tex, fbo, surfaceTex, w: tw, h: th };
      };
      if (this.sceneRt) {
        for (const rt of [this.sceneRt, this.bloomRtA, this.bloomRtB]) {
          gl.deleteTexture(rt.tex);
          if (rt.surfaceTex) gl.deleteTexture(rt.surfaceTex);
          gl.deleteFramebuffer(rt.fbo);
        }
      }
      const sw = Math.max(2, w);
      const sh = Math.max(2, h);
      const bw = Math.max(2, Math.floor(sw / (QUALITY[this.quality]?.bloom || 3)));
      const bh = Math.max(2, Math.floor(sh / (QUALITY[this.quality]?.bloom || 3)));
      this.sceneRt = makeTarget(sw, sh, true);
      this.bloomRtA = makeTarget(bw, bh);
      this.bloomRtB = makeTarget(bw, bh);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    };

    this.resize(this.width, this.height);
  }

  setAtmosphere(options = null) {
    this.atmosphereOverride = options && typeof options === 'object' ? { ...options } : null;
    this.atmosphere = resolveAtmosphere({ ...this.terrainClimate, ...this.atmosphereOverride });
    if (Number.isFinite(options?.time)) this.sceneTime = options.time;
  }

  setLights(lights) {
    this.lightCount = Math.min(8, lights.length);
    for (let i = 0; i < this.lightCount; i++) {
      const light = lights[i], j = i * 4;
      this.lights.set([light.x, light.y, light.radius, 0], j);
      this.lightColors.set([...light.color, light.strength], j);
    }
  }

  setQuality(level) {
    if (!QUALITY[level] || this.quality === level) return;
    this.quality = level;
    this.resize(this.width, this.height);
  }

  resize(width, height) {
    this.width = Math.max(1, width);
    this.height = Math.max(1, height);
    this.dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, QUALITY[this.quality]?.dpr || 1.5);

    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);

    if (this.gl) {
      this._createRenderTargets(this.canvas.width, this.canvas.height);
      this.gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      this.directionalLight.resize(this.canvas.width, this.canvas.height, this.quality);
    }
  }

  beginFrame() {
    this.normalCount = 0;
    this.glowCount = 0;
    this.terrainActive = false;
    this.mist = null;
    this.directionalLight?.beginFrame();
  }

  setTerrain(map, cam, elapsed, hero, shadows) {
    if (this.terrainField?.map !== map) {
      this.terrainField?.dispose(this.gl);
      this.terrainField = new TerrainField(map, ch => CHAR_TO_INDEX.get(ch) || 0);
    }
    this.terrainActive = true;
    this.terrainClimate = { biome: map.isDungeon ? 'archive' : (map.getSurfaceBiomeId?.(hero.x, hero.y) || map.getBiomeId?.(hero.x, hero.y)), rain: hero.rain || 0 };
    this.atmosphere = resolveAtmosphere({ ...this.terrainClimate, ...this.atmosphereOverride });
    this.terrainCamera = { ...cam }; this.terrainTime = elapsed; this.terrainHero = hero;
    this.directionalLight?.prepare(map, cam, this.quality, this.atmosphere, elapsed);
    this.terrainField.prepare(cam, tile => {
      if (this.gl) { this.gl.deleteVertexArray(tile.vao); this.gl.deleteBuffer(tile.vbo); }
    }, this.quality);
    this.terrainCount = this.terrainField.count;
    // Prioritize nearby contact shadows over distant canopy silhouettes.
    this.terrainCasters = shadows.slice().sort((a, b) =>
      Math.hypot(a.x - hero.x, a.y - hero.y) - Math.hypot(b.x - hero.x, b.y - hero.y)).slice(0, 24);
    if (!this.gl) {
      const sx = x => (x - cam.x) * cam.zoom + cam.vw / 2;
      const sy = (y, z) => ((y - cam.y) * .62 - z * .92) * cam.zoom + cam.vh / 2;
      const bend = {};
      for (const tile of this.terrainField.visible) for (let i = 0; i < tile.data.length; i += 12) {
        const d = tile.data;
        const plant = d[i + 3] === 1 || d[i + 3] === 3;
        if (plant && d[i + 6] > (this.quality === 'low' ? .55 : .85)) continue;
        const size = d[i + 4];
        if (plant) {
          sampleGrassBend(d[i], d[i + 1], d[i + 3] === 3 ? d[i + 7] : size / .92,
            d[i + 6], elapsed, this.atmosphere, hero, bend);
          if (d[i + 3] === 1) {
            this.drawGrassGlyph(sx(d[i]), sy(d[i + 1], d[i + 2] - d[i + 7]), size * cam.zoom,
              CHARSET[d[i + 5]], d[i + 8], d[i + 9], d[i + 10], d[i + 11],
              bend.tipX * cam.zoom, (bend.tipY * .62 + bend.tipDrop * .92) * cam.zoom);
          } else {
            // A flower head follows its stem tip; unlike a blade its whole
            // little blossom should move, while keeping its original height.
            this.drawGlyph(sx(d[i] + bend.tipX), sy(d[i + 1] + bend.tipY, d[i + 2] - bend.tipDrop), size * cam.zoom,
              CHARSET[d[i + 5]], d[i + 8], d[i + 9], d[i + 10], d[i + 11]);
          }
          continue;
        }
        const wet = d[i + 3] === 0 ? (hero.rain || 0) * .7 : 0;
        this.drawGlyph(sx(d[i]), sy(d[i + 1], d[i + 2]), size * cam.zoom, CHARSET[d[i + 5]],
          d[i + 8] * (1 - wet * .33), d[i + 9] * (1 - wet * .26), d[i + 10] * (1 - wet * .20), d[i + 11]);
      }
    }
  }

  _drawTerrain(gl) {
    if (!this.terrainActive) return;
    const u = this.terrainUniforms, cam = this.terrainCamera;
    gl.useProgram(this.terrainProg);
    this.directionalLight?.bind(this.terrainLightU);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
    gl.uniform1i(u.uAtlas, 0); gl.uniform2f(u.uAtlasGrid, this.atlasLayout.columns, this.atlasLayout.rows);
    gl.uniform2f(u.uViewport, this.width, this.height);
    gl.uniform3f(u.uCamera, cam.x, cam.y, cam.zoom);
    gl.uniform1f(u.uTime, this.terrainTime);
    gl.uniform1f(u.uRain, this.terrainHero.rain || 0);
    const a = this.atmosphere;
    gl.uniform2f(u.uWind, a.windX, a.windY);
    gl.uniform4f(u.uClimate, a.heat, a.cold, a.humidity, a.rain);
    gl.uniform1f(u.uFxQuality, atmosphereQuality(this.quality));
    gl.uniform1f(u.uSplashGlyph, CHAR_TO_INDEX.get('◦'));
    gl.uniform1f(u.uDensity, (this.quality === 'low' ? .54 : this.quality === 'balanced' ? .78 : 1) * Math.min(1, cam.zoom / 1.2));
    gl.uniform3f(u.uHero, this.terrainHero.x, this.terrainHero.y, this.terrainHero.radius);
    for (let i = 0; i < this.terrainCasters.length; i++) {
      const s = this.terrainCasters[i]; this.terrainShadows.set([s.x, s.y, s.rx, s.ry], i * 4);
    }
    gl.uniform1i(u.uShadowCount, this.directionalLight?.enabled ? 0 : this.terrainCasters.length);
    gl.uniform4fv(u.uShadows, this.terrainShadows);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    for (const tile of this.terrainField.visible) {
      if (!tile.vao) {
        tile.vao = gl.createVertexArray(); tile.vbo = gl.createBuffer();
        gl.bindVertexArray(tile.vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.terrainQuad);
        gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, tile.vbo); gl.bufferData(gl.ARRAY_BUFFER, tile.data, gl.STATIC_DRAW);
        for (let attr = 1; attr <= 3; attr++) {
          gl.enableVertexAttribArray(attr); gl.vertexAttribPointer(attr, 4, gl.FLOAT, false, 48, (attr - 1) * 16); gl.vertexAttribDivisor(attr, 1);
        }
      }
      gl.bindVertexArray(tile.vao);
      gl.drawArraysInstanced(gl.TRIANGLES, 0, terrainGlyphMesh.length / 2, tile.data.length / 12);
    }
  }

  drawGlyph(x, y, size, ch, r, g, b, a = 1.0, additive = false, actorGlyph = 0) {
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(size) || !Number.isFinite(a)
      || !Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) return;
    if (a <= 0.025 || size < 0.8) return;
    if (x < -size || x > this.width + size || y < -size || y > this.height + size) return;
    const idx = actorGlyph > 0 ? (ACTOR_CHAR_TO_INDEX.get(ch) ?? CHAR_TO_INDEX.get(ch) ?? CHAR_TO_INDEX.get('?'))
      : (CHAR_TO_INDEX.get(ch) ?? CHAR_TO_INDEX.get('?'));
    if (idx === undefined || idx === 0) return;

    if (additive) {
      if (this.glowCount >= MAX_INSTANCES) return;
      const off = this.glowCount * FLOATS_PER_INSTANCE;
      this.glowBuf[off] = x;
      this.glowBuf[off + 1] = y;
      this.glowBuf[off + 2] = size;
      this.glowBuf[off + 3] = idx;
      this.glowBuf[off + 4] = r;
      this.glowBuf[off + 5] = g;
      this.glowBuf[off + 6] = b;
      this.glowBuf[off + 7] = a;
      this.glowBuf.set([0, 0, 0, -1], off + 8);
      this.glowCount++;
    } else {
      if (this.normalCount >= MAX_INSTANCES) return;
      const off = this.normalCount * FLOATS_PER_INSTANCE;
      this.normalBuf[off] = x;
      this.normalBuf[off + 1] = y;
      this.normalBuf[off + 2] = size;
      this.normalBuf[off + 3] = idx;
      this.normalBuf[off + 4] = r;
      this.normalBuf[off + 5] = g;
      this.normalBuf[off + 6] = b;
      this.normalBuf[off + 7] = a;
      this.normalBuf.set([0, 0, 0, -1], off + 8);
      this.normalCount++;
    }
  }

  drawLitGlyph(x, y, size, ch, r, g, b, a, additive, wx, wy, wz, emissive = 0, footprint = 2, actorGlyph = 0) {
    if (![wx, wy, wz, footprint].every(Number.isFinite) || additive) {
      this.drawGlyph(x, y, size, ch, r, g, b, a, additive, actorGlyph); return;
    }
    // Shadow casters survive screen culling: their projected shadow can lie in view.
    if (a > .025) this.directionalLight?.capture(wx, wy, wz, footprint);
    const before = this.normalCount;
    this.drawGlyph(x, y, size, ch, r, g, b, a, false, actorGlyph);
    if (this.normalCount > before) this.normalBuf.set([wx, wy, wz, Number.isFinite(emissive) ? Math.max(0, emissive) : 0], before * FLOATS_PER_INSTANCE + 8);
  }

  // Canvas2D stores a rooted glyph plus its projected tip displacement in the
  // otherwise unused receiver metadata. Actor/UI glyph batching is unchanged.
  drawGrassGlyph(rootX, rootY, size, ch, r, g, b, a, tipX = 0, tipY = 0) {
    if (!Number.isFinite(tipX + tipY)) return;
    const before = this.normalCount;
    this.drawGlyph(rootX, rootY - size / 2, size, ch, r, g, b, a, false);
    if (this.normalCount > before) this.normalBuf.set([tipX, tipY, 0, -2], before * FLOATS_PER_INSTANCE + 8);
  }

  drawOccluder(x, y, width, height, alpha = 1) {
    if (!(width > 0 && height > 0) || !Number.isFinite(x + y + width + height + alpha)) return;
    if (this.normalCount >= MAX_INSTANCES || x + width / 2 < 0 || x - width / 2 > this.width || y + height / 2 < 0 || y - height / 2 > this.height) return;
    const off = this.normalCount++ * FLOATS_PER_INSTANCE;
    this.normalBuf.set([x, y, height, -width, 0.004, 0.008, 0.01, alpha, 0, 0, 0, -1], off);
  }

  drawText(centerX, centerY, size, text, r, g, b, a = 1.0, additive = false) {
    size = Math.min(size, 16);
    const glyphs = Array.from(String(text));
    const step = size * 0.56;
    const startX = centerX - ((glyphs.length - 1) * step) * 0.5;
    for (let i = 0; i < glyphs.length; i++) {
      this.drawGlyph(startX + i * step, centerY, size, glyphs[i], r, g, b, a, additive);
    }
  }

  render() {
    if (this.gl) {
      const gl = this.gl;
      const rt = this.sceneRt;
      this.directionalLight.renderShadow();
      // Pass 1: Render Pure ASCII Glyphs into Offscreen Scene FBO
      gl.bindFramebuffer(gl.FRAMEBUFFER, rt.fbo);
      gl.viewport(0, 0, rt.w, rt.h);
      gl.clearColor(0.0, 0.0, 0.0, 1.0);
      gl.clear(gl.COLOR_BUFFER_BIT);

      gl.enable(gl.BLEND);
      this._drawTerrain(gl);
      gl.useProgram(this.glyphProg);
      this.directionalLight.bind(this.glyphLightU);
      gl.bindVertexArray(this.glyphVao);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.atlasTex);
      gl.uniform1i(this.uAtlasLoc, 0);
      gl.uniform2f(this.uViewportLoc, this.width, this.height);
      gl.uniform2f(this.uAtlasGridLoc, this.atlasLayout.columns, this.atlasLayout.rows);

      if (this.normalCount > 0) {
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceVbo);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.normalBuf.subarray(0, this.normalCount * FLOATS_PER_INSTANCE));
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.normalCount);
      }

      if (this.glowCount > 0) {
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.instanceVbo);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.glowBuf.subarray(0, this.glowCount * FLOATS_PER_INSTANCE));
        gl.drawArraysInstanced(gl.TRIANGLES, 0, 6, this.glowCount);
      }
      gl.disable(gl.BLEND);
      this.directionalLight.renderVolume(rt.surfaceTex);

      // Pass 2: Extract Luminous Bloom Highlights -> Half-Res FBO A
      gl.bindVertexArray(this.quadVao);
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomRtA.fbo);
      gl.viewport(0, 0, this.bloomRtA.w, this.bloomRtA.h);
      gl.useProgram(this.extractProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, rt.tex);
      gl.uniform1i(this.uExtractScene, 0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);

      // Pass 3: Separable Gaussian Blur (Horizontal -> B, Vertical -> A)
      gl.useProgram(this.blurProg);
      gl.uniform1i(this.uBlurTex, 0);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomRtB.fbo);
      gl.bindTexture(gl.TEXTURE_2D, this.bloomRtA.tex);
      gl.uniform2f(this.uBlurDir, 1.8 / this.bloomRtA.w, 0.0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomRtA.fbo);
      gl.bindTexture(gl.TEXTURE_2D, this.bloomRtB.tex);
      gl.uniform2f(this.uBlurDir, 0.0, 1.8 / this.bloomRtA.h);
      gl.drawArrays(gl.TRIANGLES, 0, 6);

      if (QUALITY[this.quality]?.wide) {
      // Second wide blur pass for silky cloud & lantern halo
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomRtB.fbo);
      gl.bindTexture(gl.TEXTURE_2D, this.bloomRtA.tex);
      gl.uniform2f(this.uBlurDir, 3.2 / this.bloomRtA.w, 0.0);
      gl.drawArrays(gl.TRIANGLES, 0, 6);

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.bloomRtA.fbo);
      gl.bindTexture(gl.TEXTURE_2D, this.bloomRtB.tex);
      gl.uniform2f(this.uBlurDir, 0.0, 3.2 / this.bloomRtA.h);
      gl.drawArrays(gl.TRIANGLES, 0, 6);

      }
      // Pass 4: Composite Crisp ASCII + Atmospheric Twilight Sky + Bloom to Screen!
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
      gl.useProgram(this.compProg);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, rt.tex);
      gl.uniform1i(this.uCompScene, 0);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.bloomRtA.tex);
      gl.uniform1i(this.uCompBloom, 1);
      gl.activeTexture(gl.TEXTURE3); gl.bindTexture(gl.TEXTURE_2D, this.directionalLight.volumeTexture);
      gl.uniform1i(this.uCompVolume, 3);
      gl.uniform1f(this.uCompHorizon, this.horizonGlow ?? 1.0);
      gl.uniform1f(this.uCompTime, this.sceneTime || 0);
      gl.uniform1f(this.uCompDamage, this.damageTint || 0);
      gl.uniform1f(this.uCompLightning, this.lightning || 0);
      gl.uniform2f(this.uCompResolution, this.width, this.height);
      gl.uniform1i(this.uCompLightCount, this.lightCount);
      gl.uniform4fv(this.uCompLights, this.lights);
      gl.uniform4fv(this.uCompLightColors, this.lightColors);
      gl.uniform4fv(this.uCompMist, this.mist || [0, 0, 0, 0]);
      const a = this.atmosphere;
      gl.uniform4f(this.uCompAtmosphere, a.exposure, a.saturation, a.haze, a.shafts);
      gl.uniform4f(this.uCompClimate, a.heat, a.cold, a.humidity, a.rain);
      gl.uniform3fv(this.uCompFogColor, a.fog);
      gl.uniform1f(this.uCompFxQuality, atmosphereQuality(this.quality));
      gl.drawArrays(gl.TRIANGLES, 0, 6);

      gl.bindVertexArray(null);
      return;
    }

    // Canvas2D fallback (also 100% pure pitch black + crisp monospace ASCII)
    if (this.ctx2d) {
      const ctx = this.ctx2d;
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, this.width, this.height);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const drawBatch = (buf, count, isGlow) => {
        ctx.globalCompositeOperation = isGlow ? 'lighter' : 'source-over';
        let lastBucket = -1, lastWeight = -1;
        for (let i = 0; i < count; i++) {
          const off = i * FLOATS_PER_INSTANCE;
          if (buf[off + 3] < 0) {
            ctx.fillStyle = `rgba(1,2,3,${buf[off + 7]})`;
            ctx.fillRect(buf[off] + buf[off + 3] / 2, buf[off + 1] - buf[off + 2] / 2, -buf[off + 3], buf[off + 2]);
            continue;
          }
          const sz = buf[off + 2];
          const bucket = Math.round(sz);
          const glyphIndex = buf[off + 3], weight = glyphIndex >= ACTOR_GLYPH_OFFSET ? 700 : 400;
          if (bucket !== lastBucket || weight !== lastWeight) {
            lastBucket = bucket; lastWeight = weight;
            ctx.font = `${weight} ${bucket}px ${GLYPH_FONT}`;
          }
          ctx.fillStyle = `rgba(${Math.round(buf[off + 4] * 255)},${Math.round(buf[off + 5] * 255)},${Math.round(
            buf[off + 6] * 255
          )},${buf[off + 7].toFixed(2)})`;
          if (buf[off + 11] === -2) {
            // Affine bands warp the strokes, rather than rotating or swapping
            // the entire character. Identical weights drive the GPU mesh.
            const tipX = buf[off + 8], tipY = buf[off + 9];
            for (let band = 0; band < GRASS_SEGMENTS; band++) {
              const t0 = band / GRASS_SEGMENTS, t1 = (band + 1) / GRASS_SEGMENTS;
              const w0 = grassBendWeight(t0), slope = (grassBendWeight(t1) - w0) * GRASS_SEGMENTS;
              const intercept = w0 - slope * t0;
              ctx.save();
              ctx.translate(buf[off], buf[off + 1] + sz / 2);
              ctx.transform(1, 0, -tipX * slope / sz, 1 - tipY * slope / sz, tipX * intercept, tipY * intercept);
              ctx.beginPath(); ctx.rect(-sz / 2, -sz * t1, sz, sz / GRASS_SEGMENTS); ctx.clip();
              ctx.fillText(ATLAS_GLYPHS[glyphIndex], 0, -sz / 2, sz * .84);
              ctx.restore();
            }
            continue;
          }
          ctx.fillText(ATLAS_GLYPHS[glyphIndex], buf[off], buf[off + 1], sz * .84);
        }
      };

      drawBatch(this.normalBuf, this.normalCount, false);
      drawBatch(this.glowBuf, this.glowCount, true);
      ctx.globalCompositeOperation = 'source-over';
    }
  }
}
