// Quiet shoreline accents over the existing lit water. No moon disc, luminous
// halo or opaque screen-space cloud is painted over the reflected world.
const hash = (i, seed) => {
  let n = Math.imul(i, 374761393) ^ seed;
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
};

export function buildLagoonSurface(map) {
  const edges = [], leaves = [];
  const cx = map.mirrorLakeX, cy = map.mirrorLakeY;
  if (map.isDungeon || !Number.isFinite(cx+cy)) return {edges,leaves};
  const wet = (x,y) => map.isWater(x,y) && !map.isOnBridge?.(x,y);
  const clear = (x,y) => wet(x,y) && (map.getRoadFactor?.(x,y) || 0) < .3;
  if (!wet(cx,cy)) return {edges,leaves};
  const seed = (map.seed | 0) ^ 0x51f0743;
  for (let i=0;i<96;i++) {
    const a=i/96*Math.PI*2, dx=Math.cos(a)*240, dy=Math.sin(a)*145;
    let lo=.15, hi=0;
    // Some sides open into a wider channel. They have no artificial foam rim.
    for(let r=.2;r<=1.8;r+=.045) {
      if(!wet(cx+dx*r,cy+dy*r)){hi=r;break;} lo=r;
    }
    if(!hi)continue;
    for(let j=0;j<6;j++){const mid=(lo+hi)/2;if(wet(cx+dx*mid,cy+dy*mid))lo=mid;else hi=mid;}
    const length=Math.hypot(dx,dy), nx=dx/length, ny=dy/length;
    const bx=cx+dx*lo, by=cy+dy*lo, h=hash(i,seed);
    const x=bx-nx*(2.5+h*2), y=by-ny*(2.5+h*2);
    if(clear(x,y)&&h>.28)edges.push({x,y,h,phase:h*Math.PI*2});
    // Lilies grow in a few sheltered colonies, leaving the centre of the cove
    // open. Every leaf is rechecked, including the edges of its little cluster.
    if(i%3 || h<.40 || Math.sin(a*3+seed) < -.12)continue;
    const baseX=bx-nx*(13+h*13), baseY=by-ny*(13+h*13);
    const count=2+Math.floor(hash(i+101,seed)*3);
    for(let n=0;n<count;n++) {
      const p=hash(i*7+n,seed), turn=p*Math.PI*2;
      const lx=baseX+Math.cos(turn)*(2+n*2.2), ly=baseY+Math.sin(turn)*(2+n*2.2);
      if(!clear(lx,ly))continue;
      leaves.push({x:lx,y:ly,h:p,size:4.2+p*1.8,flower:n===0&&h>.64});
    }
  }
  return {edges,leaves};
}

export function emitLagoonSurface(renderer, surface, {minX,maxX,minY,maxY,toScreenX,toScreenY,gScale=1,elapsed=0,quality='high',rain=0}) {
  const step=quality==='low'?3:quality==='balanced'?2:1;
  const visible=(x,y)=>x>=minX-8&&x<=maxX+8&&y>=minY-8&&y<=maxY+8;
  const darken=1-Math.max(0,Math.min(1,rain))*.22;
  let emitted=0;
  for(let i=0;i<surface.edges.length;i+=step) {
    const p=surface.edges[i];if(!visible(p.x,p.y))continue;
    const pulse=.5+.5*Math.sin(elapsed*.8+p.phase);
    renderer.drawGlyph(toScreenX(p.x),toScreenY(p.y,.1), (4.8+p.h)*gScale,
      p.h>.72?'∿':p.h>.5?'⌁':'~',.28*darken,.43*darken,.47*darken,.15+pulse*.12,false);
    emitted++;
  }
  for(let i=0;i<surface.leaves.length;i+=step) {
    const p=surface.leaves[i];if(!visible(p.x,p.y))continue;
    const bob=.35+Math.sin(elapsed*.7+p.h*8)*.15;
    renderer.drawGlyph(toScreenX(p.x),toScreenY(p.y,bob),p.size*gScale,
      p.h>.5?'⌒':'◦',(.19+p.h*.035)*darken,(.37+p.h*.08)*darken,.27*darken,.88,false);
    emitted++;
    if(p.flower && quality!=='low') {
      renderer.drawGlyph(toScreenX(p.x+.6),toScreenY(p.y,1.2+bob),3.1*gScale,'✿',.76*darken,.49*darken,.62*darken,.82,false);
      emitted++;
    }
  }
  return emitted;
}
