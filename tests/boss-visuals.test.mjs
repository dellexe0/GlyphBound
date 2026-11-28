import test from 'node:test';
import assert from 'node:assert/strict';
import { Ascii3DBuffer } from '../src/engine/Ascii3DRasterizer.js';
import { buildBoss3D } from '../src/entities/Ascii3DModels.js';
import { BOSS_MODEL_FRAMES, getEntityModelFrame } from '../src/entities/ModelCatalog.js';

const kinds = [...Object.keys(BOSS_MODEL_FRAMES), 'archivist'];
const entity = (kind, extra = {}) => ({ id: kind === 'archivist' ? 'archive_9_0' : kind,
  kind: kind === 'archivist' ? 'lich_boss' : kind, alive: true, dirX: 1, dirY: 0,
  phase: .7, moving: false, animState: 'idle', bossPhase: 3, ...extra });

function record(e) {
  const shapes=[];
  const buf=Object.fromEntries(['addEllipsoid','addCapsule','addBox','addTri'].map(name=>[name,(...args)=>shapes.push({name,args})]));
  buildBoss3D(buf,e,1.25);
  return shapes;
}

test('bosses and Archivist have complete, individually sculpted silhouettes', () => {
  const signatures=new Set();
  for(const kind of kinds) {
    const shapes=record(entity(kind));
    assert.ok(shapes.length>=50, `${kind} lacks its complete sculpture`);
    signatures.add(JSON.stringify(shapes));
    const lights=shapes.map(s=>s.args.find(a=>a&&typeof a==='object'&&'emissive' in a)).filter(Boolean);
    assert.ok(lights.filter(m=>m.emissive>.3).length<lights.length*.45, `${kind} is overwhelmed by glow`);
  }
  assert.equal(signatures.size,kinds.length);
});

test('runtime pose weights interpolate continuously and distance gait drives joint motion', () => {
  for(const kind of kinds) {
    const a=record(entity(kind,{visualMove:.5,visualGaitPhase:.4,visualWindup:.3,visualStrike:0,visualSpecial:0}));
    const b=record(entity(kind,{visualMove:.5,visualGaitPhase:.4,visualWindup:.301,visualStrike:0,visualSpecial:0}));
    assert.equal(a.length,b.length,`${kind}: interpolation changes geometry count`);
    let movement=0;
    a.forEach((shape,n)=>shape.args.forEach((v,k)=>{
      if(typeof v==='number') {
        assert.ok(Number.isFinite(b[n].args[k]));
        assert.ok(Math.abs(v-b[n].args[k])<.1,`${kind}: a tiny pose-weight change snaps a joint`);
      }
    }));
    const c=record(entity(kind,{visualMove:.5,visualGaitPhase:1.4,visualWindup:.3,visualStrike:0,visualSpecial:0}));
    a.forEach((shape,n)=>shape.args.forEach((v,k)=>{if(typeof v==='number')movement+=Math.abs(v-c[n]?.args[k]||0);}));
    if(!['lich_boss','reaper_boss','archivist'].includes(kind)) assert.ok(movement>1,`${kind}: distance gait has no effect`);
  }
});

test('expanded crowns, blades, wings and all five hydra heads stay inside their frames', () => {
  const poses=[
    {animState:'idle',visualMove:.65,visualGaitPhase:2.3},
    {animState:'special_windup',windup:.5,visualWindup:1,visualSpecial:1},
    {animState:'special',strikeTimer:.43,visualStrike:1,visualSpecial:1},
    {animState:'special',strikeTimer:.22,visualStrike:1,visualSpecial:1},
    {animState:'special',strikeTimer:0,visualStrike:1,visualSpecial:1},
    {animState:'idle',visualWindup:.25,visualStrike:.4,visualSpecial:.4,visualAttackProgress:1}
  ];
  for(const kind of kinds) for(const mirror of [false,true]) for(const pose of poses) {
    for(const angle of [0,Math.PI/4,Math.PI/2,Math.PI,Math.PI*1.5]) {
      const e=entity(kind,{...pose,dirX:Math.cos(angle),dirY:Math.sin(angle)});
      const {span}=getEntityModelFrame(e), buf=new Ascii3DBuffer(120,120,span*2,span*2,mirror);
      buildBoss3D(buf,e,2.2);
      let pixels=0;
      const minY=-span*(mirror?.24:.72), maxY=minY+span;
      for(let n=0;n<buf.len;n++) if(buf.depth[n]<1e8) {
        pixels++;
        const x=buf.originX+(n%buf.cols+.5)*buf.stepX;
        const y=buf.originY+(Math.floor(n/buf.cols)+.5)*buf.stepY;
        assert.ok(x>=-span/2&&x<=span/2&&y>=minY&&y<=maxY,
          `${kind}: clipped ${pose.animState}, yaw ${angle}, mirror ${mirror}`);
      }
      assert.ok(pixels>15,`${kind}: empty model`);
    }
  }
});

test('Scylla has five separately articulated heads', () => {
  const heads=record(entity('hydra_boss')).filter(s=>s.name==='addEllipsoid'&&Math.abs(s.args[3]/s.args[4]-1.5)<.001&&s.args[2]>40);
  assert.equal(heads.length,5);
  assert.equal(new Set(heads.map(s=>s.args[1].toFixed(2))).size,5);
});
