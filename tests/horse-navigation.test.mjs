import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldEngine } from '../src/world/WorldEngine.js';
import { WorldSketchMap } from '../src/world/WorldSketchMap.js';
import { HorseNavigator, canHorseStand, canHorseTraverse, planHorsePath } from '../src/world/HorseNavigation.js';

const seeds = [1,42,842109];
const worlds = seeds.map(seed => new WorldEngine(new WorldSketchMap(seed)));
const idle = { forward:0,right:0,sprint:false };

function bridgeRoute(e) {
  const north = e.worldMap.seed === 42;
  const b = north ? e.worldMap.bridgeNorthPos : e.worldMap.bridgePos;
  const reach = north ? 128 : 160, offset = north ? -48 : 80;
  return { start:{x:b.x-reach,y:b.y+offset}, end:{x:b.x+reach,y:b.y+offset} };
}

test('seeded horse routes use actual dry bridge decks instead of cutting across water', () => {
  for (const e of worlds) {
    const {start,end} = bridgeRoute(e);
    assert.ok(canHorseStand(e,start.x,start.y), `seed${e.worldMap.seed}: start`);
    assert.ok(canHorseStand(e,end.x,end.y));
    assert.equal(canHorseTraverse(e,start,end),false,'the old straight whistle crossed water');
    const result = planHorsePath(e,start,[end]);
    assert.equal(result.reason,'route'); assert.ok(result.visited<=5500);
    let from=start, bridge=false;
    for (const p of result.path) {
      assert.ok(canHorseTraverse(e,from,p));
      const steps=Math.ceil(Math.hypot(p.x-from.x,p.y-from.y)/4);
      for(let i=0;i<=steps;i++) if(e.worldMap.isOnBridge(from.x+(p.x-from.x)*i/steps,from.y+(p.y-from.y)*i/steps)) bridge=true;
      from=p;
    }
    assert.ok(bridge,'route must really cross a bridge');
  }
});

test('incremental whistle navigation arrives safely without teleporting or automatically mounting', () => {
  for (const e of worlds) {
    const {start,end}=bridgeRoute(e);
    Object.assign(e,{isMounted:false,callingHorse:false,horseX:start.x,horseY:start.y,x:end.x,y:end.y,horseYaw:0});
    const nav=new HorseNavigator(e); nav.request();
    assert.equal(nav.state,'planning'); assert.equal(e.callingHorse,false,'do not animate a planning horse as running');
    let before={x:e.horseX,y:e.horseY};
    for(let frame=0;frame<900&&['planning','coming'].includes(nav.state);frame++) {
      nav.update(.03);
      const after={x:e.horseX,y:e.horseY};
      assert.ok(Math.hypot(after.x-before.x,after.y-before.y)<=210*.03+.001,'horse teleported');
      assert.ok(canHorseTraverse(e,before,after),'horse crossed an obstacle between frames');
      before=after;
    }
    assert.equal(nav.state,'ready'); assert.equal(e.isMounted,false); assert.equal(e.callingHorse,false);
    assert.ok(nav.status().distance>=25&&nav.status().distance<=58,'stay beside the player within mounting reach');
    assert.equal(nav.planCount,1,'must cache a route instead of searching each frame');
  }
});

test('F dismounts on a verified bridge point, leaves the horse in place and safely remounts', () => {
  for (const e of worlds) {
    const b=e.worldMap.bridgePos;
    Object.assign(e,{isMounted:true,x:b.x,y:b.y,yaw:0,dirX:1,dirY:0,currentSpeed:140,dashTimer:.2});
    e.toggleMount(); assert.equal(e.isMounted,false);
    assert.deepEqual({x:e.horseX,y:e.horseY},b);
    assert.ok(canHorseStand(e,e.x,e.y,7));
    assert.ok(Math.hypot(e.x-e.horseX,e.y-e.horseY)>=25);
    assert.equal(e.currentSpeed,0); assert.equal(e.dashTimer,0);
    e.toggleMount(); assert.equal(e.isMounted,true);
    assert.equal(e.x,e.horseX); assert.equal(e.y,e.horseY); assert.equal(e.z,e.worldMap.getWalkZ(e.x,e.y));
  }
});

test('nearby F cannot mount through a real tree or boulder collider', () => {
  for (const e of worlds) {
    let pair;
    outer:for(const c of e.colliders.filter(c=>c.r>=8&&c.r<=16)) for(const angle of [0,Math.PI/2]) {
      const radius=c.r+14,dx=Math.cos(angle)*radius,dy=Math.sin(angle)*radius;
      const player={x:c.x+dx,y:c.y+dy},horse={x:c.x-dx,y:c.y-dy};
      if(canHorseStand(e,player.x,player.y,7)&&canHorseStand(e,horse.x,horse.y)) { pair={player,horse};break outer; }
    }
    assert.ok(pair,'test needs a real seeded obstacle');
    Object.assign(e,{isMounted:false,callingHorse:false,x:pair.player.x,y:pair.player.y,horseX:pair.horse.x,horseY:pair.horse.y,_horseNavigator:null});
    assert.ok(Math.hypot(e.x-e.horseX,e.y-e.horseY)<64);
    e.toggleMount(); assert.equal(e.isMounted,false);
    assert.deepEqual({x:e.x,y:e.y},pair.player,'F moved the player through a collider');
    e.callHorse(); // Cancel the newly requested route, including planning.
    assert.equal(e.getHorseStatus().state,'cancelled');
  }
});

test('an unreachable wet horse and an out-of-range horse wait with clear states and never teleport', () => {
  for(const e of worlds) {
    const b=e.worldMap.bridgePos,y=b.y+180,x=e.worldMap.getRiverCenterX(y);
    Object.assign(e,{isMounted:false,callingHorse:false,x:b.x+160,y:b.y,horseX:x,horseY:y,_horseNavigator:null});
    assert.equal(e.worldMap.isWater(x,y),true);
    const nav=new HorseNavigator(e);nav.request();for(let i=0;i<4;i++)nav.update(.03);
    assert.equal(nav.state,'blocked');assert.equal(e.horseX,x);assert.equal(e.horseY,y);
    e.horseX=e.x+3000;e.horseY=e.y;
    nav.request();assert.equal(nav.state,'out_of_range');assert.equal(e.horseX,e.x+3000);
    assert.ok(nav.message.length>20);
  }
});

test('WorldEngine drives planning and arrival messages while G cancels movement immediately', () => {
  const e=new WorldEngine(new WorldSketchMap(842109)),{start,end}=bridgeRoute(e);
  Object.assign(e,{isMounted:false,horseX:start.x,horseY:start.y,x:end.x,y:end.y});
  e.enemies=[];e.adventurers=[];
  e.callHorse();assert.equal(e.getHorseStatus().state,'planning');
  for(let frame=0;frame<80;frame++)e.update(.03,frame*.03,idle);
  assert.ok(['coming','ready'].includes(e.getHorseStatus().state));
  if(e.callingHorse) {
    e.callHorse();const p={x:e.horseX,y:e.horseY};
    for(let i=0;i<20;i++)e.update(.03,3+i*.03,idle);
    assert.deepEqual({x:e.horseX,y:e.horseY},p);
    assert.equal(e.getHorseStatus().state,'cancelled');
  }
});
