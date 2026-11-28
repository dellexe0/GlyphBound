// Small inhabitants belong to seeded patches of the world, never to the screen.
// Analytic paths need no per-frame spawning, gameplay RNG or unbounded pool.
const PATCH = 160;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const hash = (x, y, seed) => {
  let n = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ seed;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
};
const HABITATS = {
  waterfall_glade: ['butterfly', 'pollen'], blossom_reach: ['butterfly', 'petal'],
  darkwood: ['firefly', 'moth'], elderwood_ridge: ['firefly', 'pollen'],
  silverwood: ['firefly', 'moth'], spider_hollow: ['moth', 'spore'],
  mire_harbor: ['dragonfly', 'firefly'], drowned_coast: ['dragonfly', 'pollen'],
  crimson_crag: ['leaf', 'leaf'], sunken_bastion: ['moth', 'spore'],
  sunken_crypt: ['spore', 'moth']
};
const COLORS = {
  butterfly: [.98, .75, .40], pollen: [.83, .87, .53], petal: [1, .64, .77],
  firefly: [.67, .91, .39], moth: [.76, .80, .75], spore: [.50, .72, .66],
  dragonfly: [.40, .84, .86], leaf: [.85, .44, .16]
};

export function sampleAmbientLife(map, cam, elapsed, {quality = 'high', rain = 0, snow = 0, windX = 5, windY = 1.5} = {}) {
  if (map.isDungeon) return [];
  const weatherFade = clamp(1 - (Math.max(0, rain) + Math.max(0, snow)) * 1.45, 0, 1);
  if (weatherFade < .025) return [];
  const time = Number.isFinite(elapsed) ? elapsed : 0;
  const zoom = Math.max(.25, cam.zoom || 1), halfX = cam.vw / zoom / 2 + 30;
  // At map scale these subpixel inhabitants cannot be seen. Avoid thousands of
  // exact terrain queries for glyphs the renderer would immediately discard.
  if (zoom < .55) return [];
  const halfY = cam.vh / zoom / .62 / 2 + 85;
  const density = quality === 'low' ? .36 : quality === 'balanced' ? .68 : 1;
  const budget = quality === 'low' ? 28 : quality === 'balanced' ? 52 : 80;
  const result = [], candidates = [], seed = (map.seed | 0) ^ 0x60b9c31;
  for (let ty = Math.floor((cam.y-halfY)/PATCH); ty <= Math.floor((cam.y+halfY)/PATCH); ty++) {
    for (let tx = Math.floor((cam.x-halfX)/PATCH); tx <= Math.floor((cam.x+halfX)/PATCH); tx++) {
      for (let n = 0; n < 3; n++) {
        const h = hash(tx*3+n, ty, seed), h2 = hash(tx, ty*3+n, seed ^ 0x1d357);
        if (hash(tx*7+n, ty*11, seed) > density) continue;
        const anchorX = (tx+.12+h*.76)*PATCH, anchorY = (ty+.12+h2*.76)*PATCH;
        if (Math.abs(anchorX)>7160 || Math.abs(anchorY)>7160) continue;
        candidates.push({tx,ty,n,h,h2,anchorX,anchorY,distance:(anchorX-cam.x)**2+(anchorY-cam.y)**2});
      }
    }
  }
  // Coverage may contain hundreds of patches, but precise habitat/height work
  // remains proportional to the visible detail budget, not the whole viewport.
  candidates.sort((a,b)=>a.distance-b.distance || a.ty-b.ty || a.tx-b.tx || a.n-b.n);
  for (const {tx,ty,n,h,h2,anchorX,anchorY} of candidates.slice(0,budget*3)) {
        if ((map.getRoadFactor?.(anchorX, anchorY) || 0) > .55) continue;
        const biome = map.getSurfaceBiomeId?.(anchorX, anchorY) || map.getBiomeId(anchorX, anchorY);
        const habitats = HABITATS[biome];
        if (!habitats) continue;
        const kind = habitats[n%habitats.length], phase = h2*Math.PI*2;
        const fallen = kind === 'leaf' || kind === 'petal';
        const x = anchorX + Math.sin(time*(fallen ? .22 : .37)+phase)*(6+h*13)
          + Math.sin(time*.12+phase)*clamp(windX,-50,50)*.12;
        const y = anchorY + Math.cos(time*(fallen ? .18 : .29)+phase)*(5+h2*10)
          + Math.cos(time*.12+phase)*clamp(windY,-50,50)*.12;
        const water = map.isWater?.(x,y) || false;
        if (water && kind !== 'dragonfly' && kind !== 'firefly') continue;
        const ground = water ? 0 : (map.getWalkZ?.(x,y) ?? map.getTerrainZ(x,y));
        const z = ground + (fallen ? 5+(Math.sin(time*.4+phase)*.5+.5)*24 : 7+h*15+Math.sin(time*.9+phase)*3);
        const edge = clamp((halfX-Math.abs(x-cam.x))/35,0,1)*clamp((halfY-Math.abs(y-cam.y))/35,0,1);
        const pulse = kind === 'firefly' ? Math.pow(.5+.5*Math.sin(time*1.55+phase),2) : .65+.35*Math.sin(time*.6+phase)**2;
        const alpha = edge*weatherFade*(kind==='pollen'||kind==='spore'?.42:.78)*pulse;
        if (alpha < .025) continue;
        result.push({id:`${tx},${ty},${n}`,kind,x,y,z,alpha,phase,
          size: fallen?3.4:kind==='butterfly'?2.8:kind==='pollen'||kind==='spore'?1.8:2.3,
          color:COLORS[kind].slice(), wing:Math.sin(time*(kind==='dragonfly'?24:11)+phase),
          distance:(x-cam.x)**2+(y-cam.y)**2});
  }
  result.sort((a,b)=>a.distance-b.distance || a.id.localeCompare(b.id));
  return result.slice(0,budget);
}

export function emitAmbientLife({renderer, map, cam, elapsed, weather = {}, quality, queue, toScreenX, toScreenY, gScale}) {
  const life = sampleAmbientLife(map,cam,elapsed,{...weather,quality});
  for (const insect of life) {
    const draw = () => {
      const {x,y,z,size,alpha,color,kind,wing} = insect;
      const glyph = (dx,dz,s,ch,a=alpha,glow=false) => renderer.drawGlyph(toScreenX(x+dx),toScreenY(y,z+dz),s*gScale,ch,...color,a,glow);
      if (kind === 'butterfly' || kind === 'moth' || kind === 'dragonfly') {
        const spread = .55+Math.abs(wing)*1.1;
        glyph(-spread,.3,size,wing>0?'╲':'╱');
        glyph(spread,.3,size,wing>0?'╱':'╲');
        glyph(0,0,size*.75,'│');
      } else if (kind === 'firefly') {
        // Bright alpha glyphs still enter scene bloom, but remain in painter
        // order. The post-opaque additive stream would shine through a trunk.
        glyph(0,0,size,'∙',alpha);
        glyph(0,0,size*.65,'·',Math.min(1,alpha*1.3));
      } else glyph(0,0,size,kind==='leaf'?'❧':kind==='petal'?'❀':'·');
    };
    if (queue) queue.add(insect.y,draw); else draw();
  }
  return life.length;
}
