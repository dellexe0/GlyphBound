import { WORLD_SIZE } from './WorldSketchMap.js';
import { SpatialGrid } from '../engine/SpatialGrid.js';

const BODY_RADIUS = 12, CELL = 16, MAX_RANGE = 2400, MAX_NODES = 5500;
const TAU = Math.PI * 2;
const spaces = new WeakMap();
const RING = [[1,0],[-1,0],[0,1],[0,-1],[.707,.707],[-.707,.707],[.707,-.707],[-.707,-.707]];

function spaceFor(engine) {
  let s = spaces.get(engine);
  const colliders = engine.colliders || [];
  if (!s || s.source !== colliders || s.count !== colliders.length) {
    const grid = new SpatialGrid(96);
    for (const c of colliders) grid.insert(c, c.r + 16, c.r + 16);
    s = { source: colliders, count: colliders.length, grid };
    spaces.set(engine, s);
  }
  return s;
}

export function canHorseStand(engine, x, y, radius = BODY_RADIUS) {
  if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x) > WORLD_SIZE * .48 || Math.abs(y) > WORLD_SIZE * .48) return false;
  const map = engine.worldMap;
  if (map.isWater(x, y) || map.isCliffBlocked(x, y)) return false;
  for (const [dx,dy] of RING) if (map.isWater(x + dx * radius, y + dy * radius)
    || map.isCliffBlocked(x + dx * radius, y + dy * radius)) return false;
  for (const c of spaceFor(engine).grid.at(x, y)) if (Math.hypot(x - c.x, y - c.y) < c.r + radius) return false;
  return true;
}

export function canHorseTraverse(engine, from, to, radius = BODY_RADIUS) {
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  if (!Number.isFinite(length)) return false;
  const steps = Math.max(1, Math.ceil(length / 1.5));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    if (!canHorseStand(engine, from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t, radius)) return false;
  }
  return true;
}

export function findDismountPosition(engine) {
  const origin = { x: engine.x, y: engine.y }, yaw = engine.yaw || 0;
  if (!canHorseStand(engine, origin.x, origin.y)) return null;
  for (const distance of [30, 38, 48]) for (const offset of [Math.PI / 2, -Math.PI / 2, Math.PI, 0, Math.PI * .75, -Math.PI * .75]) {
    const p = { x: origin.x + Math.cos(yaw + offset) * distance, y: origin.y + Math.sin(yaw + offset) * distance };
    if (canHorseTraverse(engine, origin, p, 7)) return p;
  }
  return null;
}

function goalsNearPlayer(engine) {
  if (!canHorseStand(engine, engine.x, engine.y, 7)) return [];
  const angle = Math.atan2(engine.horseY - engine.y, engine.horseX - engine.x), goals = [];
  for (const r of [34, 44, 54]) for (const turn of [0, .55, -.55, 1.1, -1.1, Math.PI / 2, -Math.PI / 2, Math.PI]) {
    const p = { x: engine.x + Math.cos(angle + turn) * r, y: engine.y + Math.sin(angle + turn) * r };
    if (canHorseStand(engine, p.x, p.y) && canHorseTraverse(engine, p, engine, 7)) goals.push(p);
  }
  return goals;
}

class OpenSet {
  constructor() { this.items = []; }
  push(node) {
    const a = this.items; a.push(node); let i = a.length - 1;
    while (i > 0) { const parent = (i - 1) >> 1; if (a[parent].f <= node.f) break; a[i] = a[parent]; i = parent; }
    a[i] = node;
  }
  pop() {
    const a = this.items, first = a[0], last = a.pop();
    if (a.length) {
      let i = 0;
      while (i * 2 + 1 < a.length) {
        let child = i * 2 + 1;
        if (child + 1 < a.length && a[child + 1].f < a[child].f) child++;
        if (a[child].f >= last.f) break;
        a[i] = a[child]; i = child;
      }
      a[i] = last;
    }
    return first;
  }
}

// A fresh bounded local search, never a grid of the 14,400-square world.
// Exact sampled edges forbid diagonal corner-cutting and tunnelling across narrow obstacles.
function* searchHorsePath(engine, start, goals, { maxNodes = MAX_NODES, margin = 512 } = {}) {
  const clearance = BODY_RADIUS + 1;
  if (!goals.length || !canHorseStand(engine, start.x, start.y,clearance)) return { path: [], visited: 0, reason: 'blocked' };
  const goal = goals[0], distance = Math.hypot(goal.x - start.x, goal.y - start.y);
  if (distance > MAX_RANGE) return { path: [], visited: 0, reason: 'out_of_range' };
  for (const end of goals.slice(0,3)) {
    if (canHorseTraverse(engine, start, end,clearance)) return { path: [end], visited: 0, reason: 'direct' };
    yield { visited:0 };
  }
  const minX = Math.min(start.x, goal.x) - margin, maxX = Math.max(start.x, goal.x) + margin;
  const minY = Math.min(start.y, goal.y) - margin, maxY = Math.max(start.y, goal.y) + margin;
  const heap = new OpenSet(), best = new Map(), clear = new Map(), closed = new Set();
  const key = (x,y) => `${x},${y}`;
  const point = (x,y) => ({ x: start.x + x * CELL, y: start.y + y * CELL });
  const heuristic = p => Math.hypot(goal.x - p.x, goal.y - p.y);
  const first = { ix: 0, iy: 0, x: start.x, y: start.y, g: 0, f: distance, parent: null };
  heap.push(first); best.set('0,0', 0);
  let found = null, finish = null, visited = 0;
  while (heap.items.length && visited < maxNodes) {
    const node = heap.pop(), id = key(node.ix,node.iy);
    if (closed.has(id)) continue;
    closed.add(id); visited++;
    if (visited % 16 === 0) yield { visited };
    for (const end of goals) if (Math.hypot(node.x - end.x, node.y - end.y) <= CELL * 1.5 && canHorseTraverse(engine, node, end,clearance)) {
      found = node; finish = end; break;
    }
    if (found) break;
    for (const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]) {
      const ix = node.ix + dx, iy = node.iy + dy, nextId = key(ix,iy);
      if (closed.has(nextId)) continue;
      const p = point(ix,iy);
      if (p.x < minX || p.x > maxX || p.y < minY || p.y > maxY) continue;
      if (!clear.has(nextId)) clear.set(nextId, canHorseStand(engine,p.x,p.y,clearance));
      if (!clear.get(nextId)) continue;
      const g = node.g + Math.hypot(dx,dy) * CELL;
      if (g >= (best.get(nextId) ?? Infinity) || !canHorseTraverse(engine,node,p,clearance)) continue;
      best.set(nextId,g); heap.push({ ...p,ix,iy,g,f:g + heuristic(p),parent:node });
    }
  }
  if (!found) return { path: [], visited, reason: visited >= maxNodes ? 'search_limit' : 'blocked' };
  const raw = [finish];
  while (found.parent) { raw.push({ x: found.x,y: found.y }); found = found.parent; }
  raw.reverse();
  const path = []; let from = start;
  for (let i = 0; i < raw.length;) {
    let last = i;
    for (let j = i + 1; j < Math.min(raw.length,i + 8); j++) if (canHorseTraverse(engine,from,raw[j],clearance)) last = j; else break;
    path.push(raw[last]); from = raw[last]; i = last + 1;
    if (path.length % 4 === 0) yield { visited };
  }
  return { path, visited, reason: 'route' };
}

// Synchronous helper for geometry audits. Runtime advances the same search in small frame batches.
export function planHorsePath(engine,start,goals,options) {
  const search=searchHorsePath(engine,start,goals,options); let step;
  do { step=search.next(); } while (!step.done);
  return step.value;
}

export class HorseNavigator {
  constructor(engine) {
    this.engine = engine; this.state = 'idle'; this.message = ''; this.path = []; this.speed = 0;
    this.cooldown = 0; this.target = null; this.planCount = 0; this.lastVisited = 0;
    this.search = null; this.stuckTime = 0;
  }
  setState(state,message) {
    this.state = state; this.message = message;
    if (state !== 'coming') { this.engine.callingHorse = false; this.speed = 0; this.path = []; this.search = null; }
    return message;
  }
  cancel() { return this.setState('cancelled','Подзыв отменён. Жеребец ждёт на месте.'); }
  request() {
    const e = this.engine;
    if (e.isMounted) return this.setState('mounted','Ты уже в седле.');
    if (this.state === 'planning') return this.message;
    if (this.state !== 'coming') this.stuckTime = 0;
    if (Math.hypot(e.x-e.horseX,e.y-e.horseY) > MAX_RANGE) return this.setState('out_of_range','Жеребец слишком далеко. Подойди ближе, чтобы он услышал свист.');
    const goals = goalsNearPlayer(e), start = { x:e.horseX,y:e.horseY };
    if (!goals.length) return this.setState('waiting','Жеребец ждёт: выйди на сухую свободную площадку и позови снова.');
    if (Math.hypot(e.x-e.horseX,e.y-e.horseY) <= 54 && canHorseStand(e,start.x,start.y)
      && canHorseTraverse(e,start,e,7)) return this.setState('ready','Жеребец рядом. Нажми F, чтобы сесть в седло.');
    this.search = searchHorsePath(e,start,goals); this.planCount++; this.lastVisited = 0;
    this.cooldown = 1; this.target = { x:e.x,y:e.y };
    this.path = []; this.speed = 0; e.callingHorse = false;
    this.state = 'planning'; this.message = 'Свист! Жеребец ищет безопасный путь. G — отменить подзыв.';
    return this.message;
  }
  update(dt) {
    const e = this.engine;
    if (this.state === 'planning' && !e.isMounted && Number.isFinite(dt) && dt > 0) {
      const step = this.search.next(); this.lastVisited = step.value?.visited || this.lastVisited;
      if (!step.done) return null;
      this.search = null;
      if (!step.value.path.length) return this.setState('blocked','Жеребец не нашёл безопасного пути. Подойди к дороге или мосту и позови снова.');
      this.path = step.value.path; this.state = 'coming'; e.callingHorse = true;
      this.message = 'Жеребец идёт к тебе по безопасному пути. G — отменить подзыв.';
      return this.message;
    }
    if (this.state !== 'coming' || !e.callingHorse || e.isMounted || !Number.isFinite(dt) || dt <= 0) return null;
    this.cooldown = Math.max(0,this.cooldown-dt);
    if (!this.cooldown && Math.hypot(e.x-this.target.x,e.y-this.target.y) > 64) {
      const message = this.request(); if (!e.callingHorse) return message;
    }
    let remaining = Math.min(dt,.15), blocked = false;
    while (remaining > 0 && this.path.length) {
      const stepDt = Math.min(remaining,.025); remaining -= stepDt;
      const next = this.path[0], dx = next.x-e.horseX, dy = next.y-e.horseY, distance = Math.hypot(dx,dy);
      if (distance < 2.2) { this.path.shift(); continue; }
      const finalDistance = Math.hypot(e.horseX-this.path.at(-1).x,e.horseY-this.path.at(-1).y);
      const desired = Math.min(210,Math.sqrt(Math.max(0,finalDistance-1) * 480));
      this.speed = Math.min(desired,this.speed + 390 * stepDt);
      const travel = Math.min(distance,this.speed*stepDt);
      const p = { x:e.horseX+dx/distance*travel,y:e.horseY+dy/distance*travel };
      if (Math.hypot(p.x-e.x,p.y-e.y) < 25 || !canHorseTraverse(e,{x:e.horseX,y:e.horseY},p)) { blocked = true; this.speed = 0; break; }
      e.horseX = p.x; e.horseY = p.y;
      this.stuckTime = 0;
      let turn = (Math.atan2(dy,dx)-e.horseYaw+Math.PI) % TAU; if (turn < 0) turn += TAU; turn -= Math.PI;
      e.horseYaw += Math.max(-7*stepDt,Math.min(7*stepDt,turn));
      e.horseFacing = Math.abs(dx)>Math.abs(dy) ? (dx>0?'right':'left') : (dy>0?'down':'up');
    }
    if (!this.path.length) return this.setState('ready','Жеребец подошёл. Нажми F, чтобы сесть в седло.');
    if (blocked) this.stuckTime += Math.min(dt,.15);
    if (this.stuckTime > 2.5) return this.setState('blocked','Путь жеребца перекрыт. Он ждёт на безопасном месте — подойди ближе и позови снова.');
    if (blocked && !this.cooldown) { const message=this.request(); if (!e.callingHorse) return message; }
    return null;
  }
  status() {
    const e=this.engine;
    return { state:e.isMounted?'mounted':this.state,message:e.isMounted?'В седле':this.message,
      calling:e.callingHorse || this.state==='planning',distance:Math.round(Math.hypot(e.x-e.horseX,e.y-e.horseY)),speed:this.speed,
      waypoints:this.path.length,visited:this.lastVisited };
  }
}
