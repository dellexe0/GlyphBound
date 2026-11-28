import test from 'node:test';
import assert from 'node:assert/strict';
import {sampleAmbientLife, emitAmbientLife} from '../src/world/AmbientLife.js';
import {CHARSET} from '../src/engine/GlyphPalette.js';
const map = {seed:842109,getBiomeId:()=> 'waterfall_glade',getRoadFactor:()=>0,
  isWater:()=>false,getTerrainZ:(x,y)=>12+Math.sin(x*.01)*3};
const cam = {x:30,y:35,vw:1440,vh:900,zoom:1.4};

test('ambient inhabitants are seeded, animated in world space and bounded by quality',()=>{
  const high=sampleAmbientLife(map,cam,3), low=sampleAmbientLife(map,cam,3,{quality:'low'});
  assert.ok(high.length>20 && high.length<=80);assert.ok(low.length>0 && low.length<=28);
  assert.deepEqual(high,sampleAmbientLife(map,cam,3));
  const moved=sampleAmbientLife(map,{...cam,x:cam.x+10},3);
  const common=high.find(a=>moved.some(b=>a.id===b.id));
  const same=moved.find(b=>b.id===common.id);
  assert.deepEqual([common.x,common.y,common.z],[same.x,same.y,same.z]);
  const later=sampleAmbientLife(map,cam,4).find(a=>a.id===common.id);
  assert.notEqual(later.x,common.x);
  for(const a of high) {assert.ok([a.x,a.y,a.z,a.alpha,...a.color].every(Number.isFinite));assert.ok(a.z>map.getTerrainZ(a.x,a.y));}
});

test('life respects habitat, roads, heavy weather and underground space',()=>{
  assert.deepEqual(sampleAmbientLife({...map,isDungeon:true},cam,3),[]);
  assert.deepEqual(sampleAmbientLife({...map,getRoadFactor:()=>1},cam,3),[]);
  assert.deepEqual(sampleAmbientLife({...map,getBiomeId:()=> 'ashen_peak'},cam,3),[]);
  assert.deepEqual(sampleAmbientLife({...map,isWater:()=>true},cam,3),[]);
  assert.deepEqual(sampleAmbientLife(map,cam,3,{rain:1}),[]);
  assert.deepEqual(sampleAmbientLife(map,cam,3,{snow:1}),[]);
  const swamp=sampleAmbientLife({...map,getBiomeId:()=> 'mire_harbor',isWater:()=>true},cam,3);
  assert.ok(swamp.length>0 && swamp.every(a=>a.kind==='dragonfly'||a.kind==='firefly'));
});

test('far views and dense view grids cannot cause unbounded exact surface queries',()=>{
  let calls=0;
  const counted={...map,getTerrainZ(){calls++;return 12;}};
  assert.deepEqual(sampleAmbientLife(counted,{...cam,zoom:.25},3),[]);
  assert.equal(calls,0);
  sampleAmbientLife(counted,{...cam,vw:3840,vh:2160,zoom:.6},3);
  assert.ok(calls<=240,'exact surface checks must follow the high-quality 80×3 candidate cap');
});

test('inhabitants use supported small glyphs, actual height and world painter order',()=>{
  const draws=[],queued=[];
  const renderer={drawGlyph(...args){draws.push(args);}};
  const count=emitAmbientLife({renderer,map,cam,elapsed:3,gScale:1.4,quality:'high',
    toScreenX:x=>x,toScreenY:(y,z)=>y*.62-z*.92,queue:{add(y,draw){queued.push({y,draw});}}});
  assert.equal(draws.length,0);assert.equal(queued.length,count);
  for(const item of queued){assert.ok(Number.isFinite(item.y));item.draw();}
  assert.ok(draws.length>count && draws.length<=count*3);
  assert.ok(draws.every(a=>a.slice(0,3).every(Number.isFinite)&&CHARSET.includes(a[3])&&a[2]<5));
  draws.length=0;
  emitAmbientLife({renderer,map:{...map,getBiomeId:()=> 'darkwood'},cam,elapsed:3,gScale:1,
    toScreenX:x=>x,toScreenY:(y,z)=>y-z,quality:'high'});
  assert.ok(draws.length>0);
  assert.ok(draws.every(a=>a[8]===false),'a firefly behind a foreground tree must not enter the post-opaque additive stream');
});
