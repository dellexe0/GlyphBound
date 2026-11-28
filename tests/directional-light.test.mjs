import test from 'node:test';
import assert from 'node:assert/strict';
import { SUN_DIRECTION, HEIGHT_MIN, HEIGHT_RANGE, lightSpacePoint, directionalBudget, DirectionalLight, bakeCloudTransmittance } from '../src/engine/DirectionalLight.js';
import { PureAsciiEngine } from '../src/engine/PureAsciiEngine.js';

test('directional projection preserves the same shadow ray at every world height', () => {
  assert.ok(Math.abs(Math.hypot(...SUN_DIRECTION) - 1) < 1e-9);
  assert.ok(SUN_DIRECTION[2] > 0);
  for (const p of [[0,0,0],[-6500,6300,68],[400,-270,160]]) {
    const a=lightSpacePoint(...p);
    const b=lightSpacePoint(...p.map((v,i)=>v+SUN_DIRECTION[i]*45));
    assert.ok(Math.abs(a[0]-b[0])<1e-8); assert.ok(Math.abs(a[1]-b[1])<1e-8);
    assert.ok(b[2]<a[2], 'sun-facing higher geometry must win the depth test');
  }
  assert.equal(lightSpacePoint(0,0,HEIGHT_MIN)[2],1);
  assert.equal(lightSpacePoint(0,0,HEIGHT_MIN+HEIGHT_RANGE)[2],0);
});

test('shadow map and raymarch budgets remain bounded on retina and 4K displays', () => {
  for(const quality of ['low','balanced','high']) for(const [width,height] of [[1,1],[1440,900],[5760,3240],[1500,3600]]) {
    const b=directionalBudget(width,height,quality,1024);
    assert.ok(b.shadowSize<=1024);
    assert.ok(b.volumeWidth>0&&b.volumeHeight>0&&Math.max(b.volumeWidth,b.volumeHeight)<=640);
    assert.ok(b.steps<=24&&b.steps>=10);
  }
  assert.ok(directionalBudget(5760,3240,'low').steps<directionalBudget(5760,3240,'high').steps);
});

test('offscreen surface geometry casts while plain glyphs stay outside the lighting receiver stream', () => {
  const calls=[],r=Object.create(PureAsciiEngine.prototype);
  Object.assign(r,{width:100,height:100,normalCount:0,glowCount:0,normalBuf:new Float32Array(120),glowBuf:new Float32Array(120),directionalLight:{capture(...args){calls.push(args);}}});
  r.drawLitGlyph(-1000,10,5,'#',1,1,1,1,false,18,20,35,0,2);
  assert.equal(r.normalCount,0); assert.equal(calls.length,1);
  r.drawLitGlyph(40,40,5,'#',1,1,1,1,false,18,20,35,.7,2);
  assert.equal(r.normalCount,1);
  assert.deepEqual([...r.normalBuf.slice(8,11)],[18,20,35]);
  assert.ok(Math.abs(r.normalBuf[11]-.7)<1e-6);
  r.drawGlyph(50,50,5,'#',1,1,1);
  assert.equal(r.normalBuf[23],-1);
  r.drawLitGlyph(50,50,5,'#',1,1,1,1,true,18,20,35,0,2);
  assert.equal(calls.length,2,'additive spell ghosts must not make opaque shadows');
});

test('shadow capture rejects invalid geometry and resets independently of the color viewport', () => {
  const light=Object.create(DirectionalLight.prototype);
  Object.assign(light,{casterCount:0,casters:new Float32Array(262144*4),enabled:true});
  light.capture(NaN,0,0,2);light.capture(0,0,Infinity,2);assert.equal(light.casterCount,0);
  light.capture(9000,-9000,60,2);assert.equal(light.casterCount,1);
  light.beginFrame();assert.equal(light.casterCount,0);assert.equal(light.enabled,false);
});


test('cloud transmittance is deterministic, smooth across its wrap and has both openings and cover', () => {
  const a = bakeCloudTransmittance(), b = bakeCloudTransmittance();
  assert.deepEqual(a, b); assert.equal(a.length, 256 * 256);
  let dark = 0, clear = 0, worstSeam = 0;
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    const value = a[y * 256 + x];
    if (value < 110) dark++; if (value > 165) clear++;
    if (x === 0) worstSeam = Math.max(worstSeam, Math.abs(value - a[y * 256 + 255]));
    if (y === 0) worstSeam = Math.max(worstSeam, Math.abs(value - a[255 * 256 + x]));
  }
  assert.ok(dark > 5000 && clear > 2000); assert.ok(worstSeam < 12);
  assert.throws(() => bakeCloudTransmittance(0), RangeError);
});
