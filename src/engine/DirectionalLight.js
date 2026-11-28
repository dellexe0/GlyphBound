const SUN_RAW = [-.55, -.62, .56], SUN_LENGTH = Math.hypot(...SUN_RAW);
export const SUN_DIRECTION = Object.freeze(SUN_RAW.map(v => v / SUN_LENGTH));
export const HEIGHT_MIN = -32, HEIGHT_RANGE = 512;
const MAX_CASTERS = 262144;
const clamp = (v, lo, hi, fallback = lo) => Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : fallback;
export const LIGHT_UNIFORMS = ['uShadowMap', 'uShadowRect', 'uShadowSize', 'uShadowEnabled', 'uShadowStrength', 'uSunStrength', 'uSunColor', 'uLightTime', 'uCloudMap', 'uCloudStrength'];
const SUN_GLSL = `vec3(${SUN_DIRECTION.map(v => v.toFixed(9)).join(',')})`;

// Tileable, band-limited cloud density, generated once and filtered by the GPU.
// Its projection is in world space; the same openings light materials and fog.
export function bakeCloudTransmittance(size = 256) {
  if (!Number.isInteger(size) || size < 16 || size > 512) throw new RangeError('Invalid cloud map size');
  const pixels = new Uint8Array(size * size);
  const hash = (x, y, period) => {
    x = ((x % period) + period) % period; y = ((y % period) + period) % period;
    let n = Math.imul(x + 83, 374761393) ^ Math.imul(y + 149, 668265263);
    n = Math.imul(n ^ (n >>> 13), 1274126177);
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
  };
  const noise = (x, y, period) => {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const a = hash(ix, iy, period), b = hash(ix + 1, iy, period);
    const c = hash(ix, iy + 1, period), d = hash(ix + 1, iy + 1, period);
    return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
  };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const u = x / size, v = y / size;
    pixels[y * size + x] = Math.round(255 * (noise(u * 8, v * 8, 8) * .62
      + noise(u * 16 + 3, v * 16 + 5, 16) * .27
      + noise(u * 32 + 9, v * 32 + 13, 32) * .11));
  }
  return pixels;
}

export const heightPackingGLSL = `
vec2 packSurfaceHeight(float z) {
  float value = clamp((z + 32.) / 512., 0., .99998) * 255.;
  return vec2(floor(value) / 255., fract(value));
}
float unpackSurfaceHeight(vec2 packed) { return ((packed.x * 255. + packed.y) / 255.) * 512. - 32.; }
`;

export const sunShadowGLSL = `
uniform sampler2D uShadowMap, uCloudMap;
uniform vec4 uShadowRect;
uniform float uShadowSize, uShadowEnabled, uShadowStrength, uSunStrength, uLightTime, uCloudStrength;
uniform vec3 uSunColor;
vec2 sunUv(vec3 world) {
  vec2 q = world.xy - world.z * ${SUN_GLSL}.xy / ${SUN_GLSL}.z;
  return (q - uShadowRect.xy) / uShadowRect.zw;
}
float sunDepth(float z) { return 1. - (z + 32.) / 512.; }
float sunCloudVisibility(vec3 world) {
  // Intersect the incoming sun ray with a drifting cloud layer above the world.
  vec2 cloudPoint = world.xy + (230. - world.z) * ${SUN_GLSL}.xy / ${SUN_GLSL}.z;
  vec2 uv = cloudPoint / 900. + vec2(.173, .417) + vec2(uLightTime * .00055, uLightTime * .00018);
  float opening = smoothstep(.45, .57, texture(uCloudMap, uv).r);
  return mix(1., .10 + opening * .90, uCloudStrength);
}

float sunVisibility(vec3 world) {
  if (uShadowEnabled < .5) return 1.;
  vec2 uv = sunUv(world);
  if (any(lessThan(uv, vec2(.002))) || any(greaterThan(uv, vec2(.998)))) return 1.;
  float closest = texture(uShadowMap, uv).r;
  float blockerZ = (1. - closest) * 512. - 32.;
  float radius = mix(.7, 2.4, clamp((blockerZ - world.z) / 95., 0., 1.)) / uShadowSize;
  float receiver = sunDepth(world.z + 1.05);
  float sum = step(receiver, closest) * 2.;
  sum += step(receiver, texture(uShadowMap, uv + vec2(radius, radius)).r);
  sum += step(receiver, texture(uShadowMap, uv + vec2(-radius, radius)).r);
  sum += step(receiver, texture(uShadowMap, uv + vec2(radius, -radius)).r);
  sum += step(receiver, texture(uShadowMap, uv - vec2(radius, radius)).r);
  return sum / 6.;
}
`;

export function lightSpacePoint(x, y, z) {
  return [x - z * SUN_DIRECTION[0] / SUN_DIRECTION[2], y - z * SUN_DIRECTION[1] / SUN_DIRECTION[2], 1 - (z - HEIGHT_MIN) / HEIGHT_RANGE];
}

export function directionalBudget(width, height, quality, maxTextureSize = 2048) {
  const high = quality === 'high', medium = quality === 'balanced';
  const divisor = high ? 3 : medium ? 4 : 6, cap = high ? 640 : medium ? 480 : 320;
  const w = Math.max(1, width / divisor), h = Math.max(1, height / divisor);
  const scale = Math.min(1, cap / Math.max(w, h));
  return { shadowSize: Math.min(maxTextureSize, high ? 1536 : medium ? 1024 : 768),
    volumeWidth: Math.max(1, Math.ceil(w * scale)), volumeHeight: Math.max(1, Math.ceil(h * scale)),
    steps: high ? 24 : medium ? 16 : 10 };
}

function program(gl, vertex, fragment) {
  const compile = (type, source) => {
    const shader = gl.createShader(type); gl.shaderSource(shader, source); gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(shader));
    return shader;
  };
  const p = gl.createProgram(), v = compile(gl.VERTEX_SHADER, vertex), f = compile(gl.FRAGMENT_SHADER, fragment);
  gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p); gl.deleteShader(v); gl.deleteShader(f);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
  return p;
}

const lightVertex = `#version 300 es
precision highp float;
layout(location=0) in vec4 aWorld;
uniform vec4 uRect;
uniform float uSize;
void main() {
  vec2 q = aWorld.xy - aWorld.z * ${SUN_GLSL}.xy / ${SUN_GLSL}.z;
  vec2 xy = (q-uRect.xy)/uRect.zw*2.-1.;
  float depth = 1.-(aWorld.z+32.)/512.;
  gl_Position=vec4(xy,depth*2.-1.,1.);
  // Conservative world-space footprints close sampling gaps, independently
  // of the selected glyph's holes and camera pixel/retina density.
  gl_PointSize = max(1.6, aWorld.w * 1.65 * uSize / min(uRect.z,uRect.w));
}`;
const lightFragment = `#version 300 es
precision mediump float;
void main() {}`;
const quadVertex = `#version 300 es
layout(location=0) in vec2 aPoint;
out vec2 vUv;
void main(){vUv=aPoint*.5+.5;gl_Position=vec4(aPoint,0.,1.);}`;
const volumeFragment = `#version 300 es
precision highp float;
uniform sampler2D uSurface;
uniform vec2 uViewport;
uniform vec3 uCamera;
uniform vec4 uScatter; // density, intensity, distance, number of steps
in vec2 vUv;
out vec4 outColor;
${heightPackingGLSL}
${sunShadowGLSL}
void main() {
  vec4 surface=texture(uSurface,vUv);
  float height=surface.b>.5?unpackSurfaceHeight(surface.rg):0.;
  vec2 plane=vec2((vUv.x-.5)*uViewport.x, (.5-vUv.y)*uViewport.y)/uCamera.z;
  vec3 end=vec3(uCamera.x+plane.x,uCamera.y+(plane.y+height*.92)/.62,height);
  // The ray ends at the opaque receiver, never at the ground behind a body.
  vec3 eye=normalize(vec3(0.,.92,.62));
  float stepSize=uScatter.z/uScatter.w;
  float jitter=fract(sin(dot(floor(end.xy*.18),vec2(12.9898,78.233)))*43758.5453);
  float transmittance=1.; vec3 radiance=vec3(0.);
  for(int i=0;i<28;i++) {
    if(float(i)>=uScatter.w) break;
    float along=uScatter.z-(float(i)+jitter)*stepSize;
    vec3 p=end+eye*along;
    vec2 uv=sunUv(p);
    float visibility=1.;
    if(all(greaterThan(uv,vec2(.001)))&&all(lessThan(uv,vec2(.999))))
      visibility=step(sunDepth(p.z+1.1),texture(uShadowMap,uv).r);
    visibility *= sunCloudVisibility(p);
    // A low layer of suspended dust/mist, not screen-space stripes.
    float density=uScatter.x*exp(-max(0.,p.z-70.)*.009);
    float extinction=1.-exp(-density*stepSize);
    vec3 scattering=vec3(.012,.022,.038)+mix(uSunColor,vec3(1.),.32)*visibility*uSunStrength*uScatter.y;
    radiance+=transmittance*extinction*scattering;
    transmittance*=1.-extinction;
  }
  outColor=vec4(radiance,1.-transmittance);
}`;

export class DirectionalLight {
  constructor(gl) {
    this.gl = gl; this.enabled = false; this.casterCount = 0;
    this.casters = new Float32Array(MAX_CASTERS * 4);
    this.heightCache = new Map(); this.terrainCount = 0; this.meshKey = '';
    this.shadowProgram = program(gl, lightVertex, lightFragment);
    this.shadowU = Object.fromEntries(['uRect', 'uSize'].map(k => [k, gl.getUniformLocation(this.shadowProgram, k)]));
    this.volumeProgram = program(gl, quadVertex, volumeFragment);
    this.volumeU = Object.fromEntries([...LIGHT_UNIFORMS, 'uSurface', 'uViewport', 'uCamera', 'uScatter'].map(k => [k, gl.getUniformLocation(this.volumeProgram, k)]));
    this.pointsVao = gl.createVertexArray(); this.pointsVbo = gl.createBuffer();
    gl.bindVertexArray(this.pointsVao); gl.bindBuffer(gl.ARRAY_BUFFER, this.pointsVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.casters.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);
    this.terrainVao = gl.createVertexArray(); this.terrainVbo = gl.createBuffer();
    gl.bindVertexArray(this.terrainVao); gl.bindBuffer(gl.ARRAY_BUFFER, this.terrainVbo);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
    this.quadVao = gl.createVertexArray(); const quad = gl.createBuffer();
    gl.bindVertexArray(this.quadVao); gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1,1,-1,-1,1,-1,1,1,-1,1,1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    gl.bindVertexArray(null);
    this.cloudTexture = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.cloudTexture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 256, 256, 0, gl.RED, gl.UNSIGNED_BYTE, bakeCloudTransmittance());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    this.rect = new Float32Array([0, 0, 1, 1]); this.sunColor = [1, .86, .63];
    this.resize(1, 1, 'high');
  }

  resize(width, height, quality) {
    const gl = this.gl, budget = directionalBudget(width, height, quality, gl.getParameter(gl.MAX_TEXTURE_SIZE)), size = budget.shadowSize;
    if (this.shadowSize !== size) {
      if (this.shadowTexture) { gl.deleteTexture(this.shadowTexture); gl.deleteFramebuffer(this.shadowFbo); }
      this.shadowSize = size; this.shadowTexture = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, this.shadowTexture);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT16, size, size, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_SHORT, null);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      this.shadowFbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.shadowFbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.shadowTexture, 0);
      gl.drawBuffers([gl.NONE]); gl.readBuffer(gl.NONE);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) throw Error('Sun depth framebuffer incomplete');
    }
    if (this.volumeTexture) { gl.deleteTexture(this.volumeTexture); gl.deleteFramebuffer(this.volumeFbo); }
    this.volumeWidth = budget.volumeWidth; this.volumeHeight = budget.volumeHeight;
    this.steps = budget.steps;
    this.volumeTexture = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, this.volumeTexture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, this.volumeWidth, this.volumeHeight, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.volumeFbo = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.volumeFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.volumeTexture, 0);
    gl.clearColor(0,0,0,0); gl.clear(gl.COLOR_BUFFER_BIT); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  beginFrame() { this.casterCount = 0; this.enabled = false; }
  capture(x, y, z, footprint = 2) {
    if (![x,y,z,footprint].every(Number.isFinite) || this.casterCount >= MAX_CASTERS) return;
    this.casters.set([x,y,z,clamp(footprint,.3,20,2)], this.casterCount++ * 4);
  }

  prepare(map, camera, quality, atmosphere = {}, time = 0) {
    this.camera = camera; this.atmosphere = atmosphere;
    this.time = Number.isFinite(time) ? time : 0;
    this.sunStrength = clamp(atmosphere.sun, 0, 1.5, 1) * (1 - clamp(atmosphere.rain, 0, 1) * .8);
    this.shadowStrength = clamp(atmosphere.shadowStrength, 0, 1, .78);
    this.sunColor = Array.isArray(atmosphere.sunColor) && atmosphere.sunColor.length === 3 ? atmosphere.sunColor : [1,.86,.63];
    this.enabled = this.sunStrength > .005 && !!map;
    if (!this.enabled) return;
    const step = quality === 'high' ? 16 : quality === 'balanced' ? 24 : 32;
    const cx = Math.floor(camera.x / 96) * 96, cy = Math.floor(camera.y / 96) * 96;
    const hx = Math.ceil(camera.vw / camera.zoom / 2 / 96) * 96 + 448;
    const hy = Math.ceil(camera.vh / camera.zoom / .62 / 2 / 96) * 96 + 448;
    const minX = Math.floor((cx-hx)/step)*step, maxX = Math.ceil((cx+hx)/step)*step;
    const minY = Math.floor((cy-hy)/step)*step, maxY = Math.ceil((cy+hy)/step)*step;
    const key = `${minX},${minY},${maxX},${maxY},${step}`;
    if (this.map !== map) { this.map = map; this.heightCache.clear(); this.meshKey = ''; }
    const width = maxX-minX+300, height = maxY-minY+330;
    const tx = width / this.shadowSize, ty = height / this.shadowSize;
    this.rect.set([Math.floor(minX/tx)*tx, Math.floor(minY/ty)*ty, width, height]);
    if (key === this.meshKey) return;
    this.meshKey = key;
    if (this.heightCache.size > 80000) this.heightCache.clear();
    const terrain = [], heights = this.heightCache;
    const point = (x,y) => {
      const key = `${x},${y}`;
      if (!heights.has(key)) heights.set(key, Math.max(0, map.getTerrainZ(x,y)));
      return [x,y,heights.get(key)];
    };
    for (let y=minY;y<maxY;y+=step) for(let x=minX;x<maxX;x+=step) {
      const a=point(x,y),b=point(x+step,y),c=point(x,y+step),d=point(x+step,y+step);
      terrain.push(...a,...b,...c,...c,...b,...d);
    }
    this.terrainCount=terrain.length/3;
    const gl=this.gl;gl.bindBuffer(gl.ARRAY_BUFFER,this.terrainVbo);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(terrain),gl.STATIC_DRAW);
  }

  renderShadow() {
    const gl=this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER,this.shadowFbo); gl.viewport(0,0,this.shadowSize,this.shadowSize);
    gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true);
    gl.clearDepth(1); gl.clear(gl.DEPTH_BUFFER_BIT);
    if(this.enabled) {
      gl.useProgram(this.shadowProgram);gl.uniform4fv(this.shadowU.uRect,this.rect);gl.uniform1f(this.shadowU.uSize,this.shadowSize);
      gl.bindVertexArray(this.terrainVao);gl.drawArrays(gl.TRIANGLES,0,this.terrainCount);
      gl.bindVertexArray(this.pointsVao);gl.bindBuffer(gl.ARRAY_BUFFER,this.pointsVbo);
      gl.bufferSubData(gl.ARRAY_BUFFER,0,this.casters.subarray(0,this.casterCount*4));
      gl.drawArrays(gl.POINTS,0,this.casterCount);
    }
    gl.disable(gl.DEPTH_TEST);gl.bindVertexArray(null);gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  }

  uniforms(program) { return Object.fromEntries(LIGHT_UNIFORMS.map(k=>[k,this.gl.getUniformLocation(program,k)])); }
  bind(u, textureUnit=2) {
    const gl=this.gl;
    gl.activeTexture(gl.TEXTURE0+textureUnit);gl.bindTexture(gl.TEXTURE_2D,this.shadowTexture);
    gl.uniform1i(u.uShadowMap,textureUnit);gl.uniform4fv(u.uShadowRect,this.rect);
    gl.uniform1f(u.uShadowSize,this.shadowSize);gl.uniform1f(u.uShadowEnabled,this.enabled?1:0);
    gl.uniform1f(u.uShadowStrength,this.shadowStrength??.78);gl.uniform1f(u.uSunStrength,this.sunStrength??1);gl.uniform3fv(u.uSunColor,this.sunColor);
    gl.uniform1f(u.uLightTime,this.time || 0);
    gl.activeTexture(gl.TEXTURE4); gl.bindTexture(gl.TEXTURE_2D, this.cloudTexture);
    gl.uniform1i(u.uCloudMap, 4); gl.uniform1f(u.uCloudStrength, clamp(this.atmosphere?.clouds, 0, 1, .86));
  }

  renderVolume(surfaceTexture) {
    const gl=this.gl;gl.bindFramebuffer(gl.FRAMEBUFFER,this.volumeFbo);gl.viewport(0,0,this.volumeWidth,this.volumeHeight);
    gl.disable(gl.BLEND);gl.clearColor(0,0,0,0);gl.clear(gl.COLOR_BUFFER_BIT);
    if(this.enabled && (this.atmosphere.shafts??.3)>0) {
      gl.useProgram(this.volumeProgram);this.bind(this.volumeU,2);
      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,surfaceTexture);gl.uniform1i(this.volumeU.uSurface,0);
      const c=this.camera,a=this.atmosphere;
      gl.uniform2f(this.volumeU.uViewport,c.vw,c.vh);gl.uniform3f(this.volumeU.uCamera,c.x,c.y,c.zoom);
      gl.uniform4f(this.volumeU.uScatter,.00012+clamp(a.haze,0,.45,.14)*.00075,clamp(a.shafts,0,.5,.3)*6.2,300,this.steps);
      gl.bindVertexArray(this.quadVao);gl.drawArrays(gl.TRIANGLES,0,6);gl.bindVertexArray(null);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER,null);
  }
}
