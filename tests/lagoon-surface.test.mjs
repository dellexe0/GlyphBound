import test from 'node:test';
import assert from 'node:assert/strict';
import {buildLagoonSurface,emitLagoonSurface} from '../src/world/LagoonSurface.js';
import {WorldSketchMap} from '../src/world/WorldSketchMap.js';
import {CHARSET} from '../src/engine/GlyphPalette.js';
const map={seed:842109,mirrorLakeX:0,mirrorLakeY:0,isWater:(x,y)=>(x/240)**2+(y/145)**2<1,
  isOnBridge:()=>false,getRoadFactor:(x,y)=>Math.abs(y)<6?1:0};
const view={minX:-600,maxX:600,minY:-400,maxY:400,toScreenX:x=>x,toScreenY:(y,z)=>y*.62-z*.92,gScale:1.38,elapsed:3};

test('the lagoon garden is deterministic, restricted to clear water, and leaves its centre open',()=>{
  const s=buildLagoonSurface(map);
  assert.ok(s.edges.length>20&&s.edges.length<=96);assert.ok(s.leaves.length>3&&s.leaves.length<=128);
  assert.deepEqual(s,buildLagoonSurface(map));
  for(const p of [...s.edges,...s.leaves]) {
    assert.ok(map.isWater(p.x,p.y));assert.ok(map.getRoadFactor(p.x,p.y)<.3);
    assert.ok(Math.hypot(p.x/240,p.y/145)>.65,'the centre must remain open water');
  }
  assert.deepEqual(buildLagoonSurface({...map,isDungeon:true}),{edges:[],leaves:[]});
  assert.deepEqual(buildLagoonSurface({...map,isWater:()=>true}),{edges:[],leaves:[]},'open water must not get an invented circular shore');
});

test('the former moon overlay is replaced by bounded subdued accents with camera-stable anchors',()=>{
  const s=buildLagoonSurface(map),calls=[],renderer={drawGlyph(...a){calls.push(a);}};
  emitLagoonSurface(renderer,s,view);
  assert.ok(calls.length>30&&calls.length<240);
  assert.ok(calls.every(a=>a[8]===false&&a[7]<.9&&Math.max(...a.slice(4,7))<=.76&&CHARSET.includes(a[3])));
  const full=calls.slice();calls.length=0;
  emitLagoonSurface(renderer,s,{...view,toScreenX:x=>x+70,toScreenY:(y,z)=>y*.62-z*.92+35});
  assert.deepEqual(calls.map(a=>[a[0]-70,a[1]-35].map(n=>Math.round(n*1e8))),full.map(a=>a.slice(0,2).map(n=>Math.round(n*1e8))));
  calls.length=0;emitLagoonSurface(renderer,s,{...view,quality:'low'});assert.ok(calls.length<full.length/2);
  calls.length=0;emitLagoonSurface(renderer,s,{...view,minX:1000,maxX:1200});assert.equal(calls.length,0);
});

test('real seeded lagoons retain only wet non-bridge details without mutating geography',()=>{
  for(const seed of [0,1,42,842109,917331]) {
    const m=new WorldSketchMap(seed),roads=JSON.stringify(m.roadSegments),s=buildLagoonSurface(m);
    for(const p of [...s.edges,...s.leaves]) {
      assert.ok(m.isWater(p.x,p.y));assert.equal(m.isOnBridge(p.x,p.y),false);assert.ok(m.getRoadFactor(p.x,p.y)<.3);
    }
    assert.equal(JSON.stringify(m.roadSegments),roads);
  }
});
