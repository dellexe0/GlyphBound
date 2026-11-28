import { rollLootDrop } from './ArpgSystem.js';
import { createRng } from '../world/WorldSketchMap.js';

const integer = (n, lo, hi, fallback = lo) => Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.floor(n))) : fallback;
const totalKills = engine => Math.max(0, Number(engine.kills) || 0) + Math.max(0, Number(engine.surfaceKills) || 0);
const TYPES = new Set(['hunt', 'survey', 'guardian']);
const safeId = value => typeof value === 'string' && /^[a-zA-Z0-9_:-]{1,100}$/.test(value);
const hash = text => { let h = 2166136261; for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; };

export function campBoard(engine, radius = 110) {
  if (engine.worldMap.isDungeon || engine.sceneId === 'archive') return null;
  let nearest = null, distance = radius;
  for (const [index, camp] of engine.campfires.entries()) {
    const d = Math.hypot(camp.x - engine.x, camp.y - engine.y);
    if (d <= distance) { nearest = { ...camp, index }; distance = d; }
  }
  if (!nearest) return null;
  const place = (engine.worldMap.settlements || []).find(p => Math.hypot(p.x - nearest.x, p.y - nearest.y) < 280);
  return { ...nearest, key: Math.trunc(engine.worldMap.seed) + ':c' + nearest.index,
    name: place?.name || 'Wayfarer Camp', nameRu: place?.nameRu || 'Лагерь странников' };
}

function reward(contract) {
  const level = contract.level;
  return contract.type === 'guardian'
    ? { xp: 280 + level * 50, gold: 180 + level * 22, item: true }
    : contract.type === 'survey'
      ? { xp: 170 + level * 30, gold: 100 + level * 16 }
      : { xp: 110 + level * 24, gold: 75 + level * 12 };
}

function restoreActive(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !TYPES.has(value.type)
    || !Number.isInteger(value.seed) || !safeId(value.id) || !safeId(value.boardKey)) return null;
  const active = { id: value.id, type: value.type, seed: value.seed, boardKey: value.boardKey,
    campIndex: integer(value.campIndex, 0, 31), cycle: integer(value.cycle, 0, 100000),
    level: integer(value.level, 1, 1000), goal: integer(value.goal, 1, 30),
    killStart: integer(value.killStart, 0, 1e9), progress: 0,
    targetIds: Array.isArray(value.targetIds) ? value.targetIds.filter(safeId).slice(0, 3) : [],
    bossId: safeId(value.bossId) ? value.bossId : null, visited: [] };
  if (active.type === 'survey') {
    if (!active.targetIds.length) return null;
    active.goal = active.targetIds.length;
    active.visited = [...new Set((Array.isArray(value.visited) ? value.visited : []).filter(id => active.targetIds.includes(id)))];
    active.progress = active.visited.length;
  } else if (active.type === 'guardian') {
    if (!active.bossId) return null;
    active.goal = 1; active.progress = integer(value.progress, 0, 1);
  } else active.progress = integer(value.progress, 0, active.goal);
  return active;
}

export class CampContracts {
  constructor(data = {}) {
    data = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    this.cycles = Object.fromEntries(Object.entries(data.cycles || {}).filter(([key, n]) => /^-?\d+:c\d{1,2}$/.test(key) && Number.isFinite(n)).slice(0, 32).map(([key, n]) => [key, integer(n, 0, 100000)]));
    this.completed = integer(data.completed, 0, 1000000, 0);
    this.active = restoreActive(data.active);
  }
  serialize() { return { cycles: { ...this.cycles }, completed: this.completed, active: this.active ? { ...this.active, targetIds: [...this.active.targetIds], visited: [...this.active.visited] } : null }; }
  offers(engine) {
    const board = campBoard(engine);
    if (!board || this.active) return [];
    const level = integer(engine.build.level, 1, 1000), cycle = this.cycles[board.key] || 0;
    const seed = Math.trunc(engine.worldMap.seed), prefix = board.key + ':' + cycle + ':';
    const make = (type, options) => ({ id: prefix + type, boardKey: board.key, campIndex: board.index,
      seed, cycle, level, type, progress: 0, visited: [], targetIds: [], bossId: null, ...options });
    const offers = [make('hunt', { goal: Math.min(14, 5 + Math.floor(level / 5) + hash(prefix) % 3) })];
    const targets = (engine.worldMap.landmarks || []).filter(p => p.id !== 'sanctuary'
      && Math.hypot(p.x - board.x, p.y - board.y) > 220 && (p.level || 1) <= level + 5
      && !engine.enemies.some(e => e.isBoss && Math.hypot(e.homeX - p.x, e.homeY - p.y) < 290))
      .sort((a, b) => Math.hypot(a.x - board.x, a.y - board.y) - Math.hypot(b.x - board.x, b.y - board.y));
    if (targets.length) {
      const start = hash(prefix + 'survey') % Math.min(3, targets.length);
      const selected = targets.slice(start, start + 2);
      offers.push(make('survey', { targetIds: selected.map(p => p.id), goal: selected.length }));
    }
    const bosses = engine.enemies.filter(e => e.isBoss && !engine.defeatedBosses.has(e.id) && (e._scalingBase?.level || e.lv) <= level + 7)
      .sort((a, b) => Math.hypot(a.homeX - board.x, a.homeY - board.y) - Math.hypot(b.homeX - board.x, b.homeY - board.y));
    if (bosses.length) offers.push(make('guardian', { goal: 1, bossId: bosses[hash(prefix + 'guardian') % Math.min(2, bosses.length)].id }));
    return offers;
  }
  accept(engine, id) {
    if (this.active) return false;
    const offer = this.offers(engine).find(c => c.id === id);
    if (!offer) return false;
    this.active = { ...offer, killStart: totalKills(engine) };
    return true;
  }
  advance(engine) {
    const active = this.active;
    if (!active || active.seed !== Math.trunc(engine.worldMap.seed)) return;
    if (active.type === 'hunt') active.progress = Math.max(active.progress, Math.min(active.goal, totalKills(engine) - active.killStart));
    else if (active.type === 'guardian') {
      if (engine.defeatedBosses.has(active.bossId)) active.progress = 1;
    } else if (!engine.worldMap.isDungeon && engine.sceneId !== 'archive') {
      for (const id of active.targetIds) {
        const point = engine.worldMap.landmarks.find(p => p.id === id);
        if (point && !active.visited.includes(id) && Math.hypot(point.x - engine.x, point.y - engine.y) <= 145) active.visited.push(id);
      }
      active.progress = active.visited.length;
    }
  }
  ready() { return !!this.active && this.active.progress >= this.active.goal; }
  canClaim(engine) {
    const board = campBoard(engine);
    return this.ready() && board?.key === this.active.boardKey;
  }
  claim(engine) {
    this.advance(engine);
    if (!this.canClaim(engine)) return null;
    const contract = this.active, payout = reward(contract);
    // Consume first so a repeated click or re-entrant notification cannot pay twice.
    this.active = null;
    this.cycles[contract.boardKey] = contract.cycle + 1;
    this.completed++;
    engine.grantXp(payout.xp); engine.build.gold += payout.gold;
    let item = null;
    if (payout.item) {
      item = rollLootDrop(createRng(hash(contract.id)), contract.level, 'runic');
      engine.build.backpack.unshift(item);
    }
    return { ...payout, item, contract };
  }
  abandon() { if (!this.active) return false; this.active = null; return true; }
  reward(contract = this.active) { return contract ? reward(contract) : null; }
  target(engine) {
    if (!this.active || this.active.seed !== Math.trunc(engine.worldMap.seed) || engine.worldMap.isDungeon) return null;
    const active = this.active;
    if (this.ready()) {
      const camp = engine.campfires[active.campIndex];
      return camp ? { ...camp, id: active.boardKey, name: 'Contract camp', nameRu: 'Сдать контракт' } : null;
    }
    if (active.type === 'survey') return engine.worldMap.landmarks.find(p => active.targetIds.includes(p.id) && !active.visited.includes(p.id)) || null;
    if (active.type === 'guardian') {
      const boss = engine.enemies.find(e => e.id === active.bossId);
      return boss ? { id: boss.id, x: boss.homeX, y: boss.homeY, name: boss.name, nameRu: boss.name } : null;
    }
    return null;
  }
}
