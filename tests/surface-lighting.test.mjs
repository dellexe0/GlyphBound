import test from 'node:test';
import assert from 'node:assert/strict';
import { Ascii3DBuffer, flushBakedStaticCells, surfaceCellFootprint } from '../src/engine/Ascii3DRasterizer.js';
import { terrainVertexShader } from '../src/engine/TerrainField.js';

const material = { r:.38,g:.57,b:.79,typeId:2,emissive:.72 };
const anchor = { x:321,y:-88,z:14 };
function shape(mirror=false) {
  const b=new Ascii3DBuffer(48,48,60,60,mirror);
  b.addEllipsoid(3,-2,12,8,9,10,material);
  return b;
}
function recorder(lit=true) {
  const plain=[],surfaces=[],masks=[];
  const renderer={drawGlyph(...args){plain.push(args);},drawOccluder(...args){masks.push(args);}};
  if(lit) renderer.drawLitGlyph=function(...args){assert.equal(this,renderer);surfaces.push(args);};
  return {renderer,plain,surfaces,masks};
}
const options = r => ({ renderer:r,toScreenX:x=>x*2+30,toScreenY:(y,z=0)=>y-z+40,
  anchorX:anchor.x,anchorY:anchor.y,anchorZ:anchor.z,cellScreenSize:4 });

test('dynamic raster cells expose real anchored surface XYZ, emissive and zoom-independent footprints', () => {
  const b=shape(),r=recorder(); b.flushToAscii(options(r.renderer));
  assert.ok(r.surfaces.length>40);assert.equal(r.plain.length,0);assert.ok(r.masks.length>0);
  for(const a of r.surfaces) {
    assert.equal(a.length,14);assert.equal(a[8],false);
    assert.ok(a.slice(9).every(Number.isFinite));
    assert.ok(Math.abs(a[9]-anchor.x-3)<=8.1);assert.ok(Math.abs(a[10]-anchor.y+2)<=9.1);
    assert.ok(a[11]>=anchor.z+1.9&&a[11]<=anchor.z+22.1);
    assert.ok(Math.abs(a[12]-.72)<1e-6);assert.ok(a[13]>=.35&&a[13]<=8);
  }
  const zoomed=recorder();b.flushToAscii({...options(zoomed.renderer),toScreenX:x=>x*8+400,toScreenY:y=>y*8,cellScreenSize:15});
  assert.deepEqual(zoomed.surfaces.map(a=>a.slice(9)),r.surfaces.map(a=>a.slice(9)));
});

test('cached surfaces retain the same absolute caster positions and metadata as their dynamic cells', () => {
  const b=shape(),live=recorder(),cached=recorder();b.flushToAscii(options(live.renderer));
  const baked=b.bakeStaticCells(anchor.x,anchor.y,anchor.z);
  assert.equal(baked.stepX,b.stepX);assert.equal(baked.stepY,b.stepY);
  assert.ok(baked.cells.every(c=>Number.isFinite(c.emissive)&&c.footprint>0));
  flushBakedStaticCells(baked,options(cached.renderer));
  assert.deepEqual(cached.surfaces.map(a=>a.slice(9)),live.surfaces.map(a=>a.slice(9)),'cached world positions were anchored twice');
  const windy=recorder();flushBakedStaticCells(baked,{...options(windy.renderer),windSway:11});
  for(let i=0;i<cached.surfaces.length;i++) {
    const still=cached.surfaces[i],moving=windy.surfaces[i],expected=11*Math.max(0,still[11]-anchor.z)/55;
    assert.ok(Math.abs(moving[9]-still[9]-expected)<1e-8);
    assert.ok(Math.abs(moving[0]-still[0]-expected*2)<1e-8,'wind displaced the receiver independently of its glyph');
    assert.equal(moving[10],still[10]);assert.equal(moving[11],still[11]);
  }
});

test('reflections and additive ghosts never enter the caster/receiver path', () => {
  const mirror=shape(true),reflected=recorder();mirror.flushToAscii(options(reflected.renderer));
  assert.ok(reflected.plain.length>20);assert.equal(reflected.surfaces.length,0);assert.equal(reflected.masks.length,0);
  const cached=recorder();flushBakedStaticCells(mirror.bakeStaticCells(anchor.x,anchor.y,anchor.z),options(cached.renderer));
  assert.ok(cached.plain.length>20);assert.equal(cached.surfaces.length,0);assert.equal(cached.masks.length,0);
  const ghost=recorder();shape().flushToAscii({...options(ghost.renderer),glowMask:true});
  assert.equal(ghost.surfaces.length,0);assert.ok(ghost.plain.length>20&&ghost.plain.every(a=>a[8]));
});

test('offscreen opaque samples are submitted before renderer culling while old 2D renderers remain compatible', () => {
  const b=shape(),outside=recorder();b.flushToAscii({...options(outside.renderer),toScreenX:x=>x+100000,toScreenY:y=>y+100000});
  assert.ok(outside.surfaces.length>40&&outside.surfaces.every(a=>a[0]>10000));
  const fallback=recorder(false);b.flushToAscii(options(fallback.renderer));
  assert.ok(fallback.plain.length>40);assert.equal(fallback.surfaces.length,0);
  flushBakedStaticCells(b.bakeStaticCells(anchor.x,anchor.y,anchor.z),options(fallback.renderer));
  assert.ok(fallback.plain.length>80);
});

test('tangent-plane footprints stay finite for silhouettes and terrain exports final receiver coordinates', () => {
  for(const normal of [[0,0,1],[0,1,0],[1,0,0],[0,-.5599,.8286]]) {
    const radius=surfaceCellFootprint(1.2,1.8,...normal);assert.ok(Number.isFinite(radius)&&radius>=.35&&radius<=8);
  }
  assert.ok(surfaceCellFootprint(2,4)>surfaceCellFootprint(1,2));
  assert.match(terrainVertexShader,/out vec3 vWorld;/);assert.match(terrainVertexShader,/out float vReceiver;/);
  assert.match(terrainVertexShader,/vWorld\s*=\s*world;/);assert.match(terrainVertexShader,/vReceiver\s*=\s*0\.;/);
  assert.ok(terrainVertexShader.indexOf('vWorld=world')>terrainVertexShader.indexOf('world.x += heatWave'));
});
