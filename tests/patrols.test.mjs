import test from 'node:test';
import assert from 'node:assert/strict';
import { WorldSketchMap } from '../src/world/WorldSketchMap.js';
import { WorldEngine } from '../src/world/WorldEngine.js';
import { updateAdventurers, damageAdventurer, canPatrolStand } from '../src/world/PatrolSystem.js';
import { WorldRenderQueue } from '../src/engine/WorldRenderQueue.js';
import { CoopSession } from '../src/net/CoopSession.js';
import { Campaign } from '../src/rpg/Campaign.js';
const idle = { forward: 0, right: 0, sprint: false };
const makeWorld = () => new WorldEngine(new WorldSketchMap(842109));
function setup() {
  const e = makeWorld(), a = e.adventurers.find(a => a.name === 'Lyra');
  e.adventurers = [a]; e.x = a.x + 100; e.y = a.y + 100;
  const target = e.enemies.find(m => !m.isBoss); e.enemies = [target];
  Object.assign(target, { x: a.x + 26, y: a.y, homeX: a.x + 26, homeY: a.y, hp: 400, maxHp: 400, armor: 0, playerTagged: false });
  return { e, a, target };
}
const out = () => ({ xpGained: 0, messages: [] });

test('patrol knights notice nearby monsters, face them and deal real damage', () => {
  const {e,a,target} = setup();
  const o=out(); for(let i=0;i<70;i++) updateAdventurers(e,.05,i*.05,o);
  assert.equal(a.targetId,target.id); assert.ok(target.hp<400); assert.ok(a.dirX>.8);
  assert.ok(['guard','strike','windup'].includes(a.state));
});
test('unassisted NPC kills grant no offscreen player rewards; assisting grants one reward', () => {
  const {e,a,target} = setup(), xp=e.coopXp, gold=e.build.gold;
  target.hp=1; for(let i=0;i<10;i++) updateAdventurers(e,.05,i*.05,out());
  assert.equal(target.alive,false); assert.equal(e.kills,0); assert.equal(e.coopXp,xp); assert.equal(e.build.gold,gold); assert.equal(e.lootDrops.length,0);
  target.alive=true; target.hp=1; target.playerTagged=true; a.attackCooldown=0; a.windup=.01;
  const o=out(); updateAdventurers(e,.05,1,o);
  assert.equal(e.kills,1); assert.equal(o.xpGained,target.xpReward); assert.ok(e.build.gold>gold);
  e._defeatEnemy(target,{npc:true}); assert.equal(e.kills,1);
});
test('monsters retaliate against a nearby knight and arrows can hit patrols once', () => {
  const {e,a,target} = setup(); e.x=a.x+160; e.y=a.y;
  target.windup=.01; target.dmg=20; target.aggroRange=300;
  const hp=a.hp; e.update(.03,.03,idle); assert.ok(a.hp<hp);
  e.bossEffects=[{kind:'bolt',x:a.x,y:a.y,vx:0,vy:0,age:0,life:1,radius:15,dmg:20}];
  e._updateBossEffects(.01,{damageToPlayer:0},e.build.computed); const hitHp=a.hp;
  e._updateBossEffects(.01,{damageToPlayer:0},e.build.computed); assert.equal(a.hp,hitHp);
});
test('patrols respect terrain, leash and bosses and can be downed', () => {
  const e=makeWorld();
  for(const a of e.adventurers) assert.ok(canPatrolStand(e,a.x,a.y),a.name);
  const a=e.adventurers[0], boss=e.enemies.find(m=>m.isBoss); e.adventurers=[a]; e.enemies=[boss];
  e.x=a.x; e.y=a.y; boss.x=a.x+20; boss.y=a.y;
  updateAdventurers(e,.05,0,out()); assert.equal(a.targetId,null);
  damageAdventurer(e,a,100000); assert.equal(a.state,'downed'); assert.equal(a.hp,0);
  updateAdventurers(e,41,41,out()); assert.equal(a.hp,0,'must not pop back in beside the player');
});
test('co-op guests receive patrol state and never simulate their own NPC damage', () => {
  const {e,a,target}=setup(); e.coopGuest=true; const hp=target.hp;
  a.windup=.01; a.targetId=target.id; updateAdventurers(e,.05,0,out()); assert.equal(target.hp,hp);
  const room={myId:'guest',hostId:'host',roomCode:'123456',isHost:false,remoteMap:new Map(),sendGame(){}};
  const c=new CoopSession(room,()=>e,()=>{},()=>new Campaign(),()=>{});
  c.receive({action:'snapshot',senderId:'host',scene:'surface',time:1000,adventurers:[{id:a.id,x:a.x+12,y:a.y,hp:a.hp-20,state:'strike',slashTimer:.18}]});
  assert.equal(a.state,'strike'); assert.equal(a.slashTimer,.18); assert.equal(a.hp,a.maxHp-20);
});
test('world render queue sorts trees, actors and hero together and draws labels last', () => {
  const q=new WorldRenderQueue(), seen=[];
  const r={queueWorldObject(){},drawText:text=>seen.push(text)};
  q.add(90,()=>seen.push('front tree')); q.add(60,()=>seen.push('hero')); q.add(20,()=>seen.push('back tree'));
  q.label('nameplate'); q.flush(r);
  assert.deepEqual(seen,['back tree','hero','front tree','nameplate']); assert.equal(r.queueWorldObject,undefined);
  assert.equal(r.drawingWorldObjects,false);
});

test('campfires, chests and lore stay dry and accessible across seeded shorelines', () => {
  for (const seed of [1, 42, 842109, 917331]) {
    const e = new WorldEngine(new WorldSketchMap(seed));
    for (const list of [e.campfires, e.chests, e.loreTomes]) for (const p of list) {
      assert.ok(canPatrolStand(e,p.x,p.y,8),`${seed}: ${p.id || 'campfire'} overlaps water or scenery`);
    }
    for (const f of e.campfires) assert.equal(e.worldMap.isOnBridge(f.x,f.y),false);
  }
});
