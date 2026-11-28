import { ArpgBuild, ARCHETYPES, PASSIVE_TREE, CRAFT_MATERIALS, RUNE_PALETTE } from './ArpgSystem.js';
import { WORLD_SIZE } from '../world/WorldSketchMap.js';
import { scaleWorldEnemies } from '../world/EnemyScaling.js';
import { canHorseStand } from '../world/HorseNavigation.js';
const VERSION = 1;
export const SAVE_KEY = 'ashen_ascii_save_v1';
const finite = (value, min, max, fallback) => Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isSave = save => isRecord(save) && save.version === VERSION && Number.isFinite(save.seed)
  && isRecord(save.build) && isRecord(save.player) && isRecord(save.world);
const inBounds = point => isRecord(point) && Number.isFinite(point.x) && Number.isFinite(point.y)
  && Math.abs(point.x) <= WORLD_SIZE * 0.48 && Math.abs(point.y) <= WORLD_SIZE * 0.48;
const isWalkable = (engine, point, dry = false) => inBounds(point)
  && !engine.worldMap.isCliffBlocked(point.x, point.y)
  && (typeof engine._tryMove !== 'function' || engine._tryMove(point.x, point.y))
  && (!dry || !engine.worldMap.isWater(point.x, point.y));
export const validBossId = id => typeof id === 'string' && id.length <= 80 && /^(mob_\d+|archive_\d+_\d+)$/.test(id);

function parkedHorsePosition(engine, saved) {
  if (inBounds(saved) && canHorseStand(engine, saved.x, saved.y)) return saved;
  for (const origin of [engine, engine.worldMap.spawnPos]) {
    for (const radius of [32, 48, 72, 104, 144, 200, 280, 0]) for (let i = 0; i < 20; i++) {
      const angle = i * Math.PI / 10;
      const p = { x: origin.x + Math.cos(angle) * radius, y: origin.y + Math.sin(angle) * radius };
      if (canHorseStand(engine, p.x, p.y)) return p;
    }
  }
  return engine.worldMap.spawnPos;
}
const ITEM_MODS = new Set(['dmgMin', 'dmgMax', 'dmgFlat', 'dmgPct', 'critChance', 'critMult', 'atkSpdPct',
  'armor', 'armorPct', 'blockChance', 'evasion', 'maxHp', 'maxStamina', 'flaskBonusPct', 'maxFlasks',
  'moveSpdPct', 'lifeOnHit', 'lifeOnKill', 'bleedChance', 'bleedDmgPct', 'executePct', 'thornsPct',
  'dashCdPct', 'reachPct', 'stunBonus']);

export function captureGame(engine, campaign) {
  const b = engine.build;
  return {
    version: VERSION, savedAt: Date.now(), seed: engine.worldMap.seed,
    player: { x: engine.x, y: engine.y, hp: engine.hp, stamina: engine.stamina, flasks: engine.flasks, mounted: engine.isMounted, yaw: engine.yaw,
      combatMode: engine.combatMode, horse: { x: engine.horseX, y: engine.horseY, yaw: engine.horseYaw, facing: engine.horseFacing } },
    build: { archetypeId: b.archetypeId, level: b.level, xp: b.xp, xpToNext: b.xpToNext, gold: b.gold, passivePoints: b.passivePoints,
      unlockedNodes: [...b.unlockedNodes], equipment: b.equipment, backpack: b.backpack, armorMaterialId: b.armorMaterialId, socketedRunes: b.socketedRunes },
    world: { kills: engine.kills, loreDiscovered: engine.loreDiscovered, lastCampfire: engine.lastCampfire,
      chests: engine.chests.map(c => !!c.opened), lore: engine.loreTomes.map(t => !!t.read),
      defeatedBosses: [...engine.defeatedBosses], graves: engine.graveMarkers, loot: engine.lootDrops },
    campaign
  };
}

export function readSave(storage) {
  try {
    const raw = (storage || globalThis.localStorage)?.getItem(SAVE_KEY);
    if (!raw || raw.length > 2000000) return null;
    const save = JSON.parse(raw);
    if (!isSave(save)) return null;
    if (!isRecord(save.campaign)) save.campaign = {};
    return save;
  } catch { return null; }
}

export function writeSave(engine, campaign, storage) {
  try { (storage || globalThis.localStorage).setItem(SAVE_KEY, JSON.stringify(captureGame(engine, campaign))); return true; }
  catch { return false; }
}

export function validItem(item) {
  return isRecord(item) && typeof item.id === 'string' && item.id.length > 0 && item.id.length <= 160
    && typeof item.name === 'string' && item.name.length > 0 && item.name.length <= 240
    && ['weapon', 'armor', 'offhand', 'ring'].includes(item.slot)
    && Array.isArray(item.rgb) && item.rgb.length === 3 && item.rgb.every(v => Number.isFinite(v) && v >= 0 && v <= 1)
    && isRecord(item.mods) && Object.entries(item.mods).every(([key, value]) => ITEM_MODS.has(key)
      && Number.isFinite(value) && value >= 0 && value <= 1000000);
}

export function restoreGame(engine, save) {
  if (!isSave(save) || engine.worldMap.seed !== save.seed) return false;
  const data = save.build, b = new ArpgBuild(Object.hasOwn(ARCHETYPES, data.archetypeId) ? data.archetypeId : 'knight');
  b.level = Math.floor(finite(data.level, 1, 1000, 1)); b.setArchetype(b.archetypeId);
  b.xp = finite(data.xp, 0, 1e9, 0); b.xpToNext = finite(data.xpToNext, 1, 1e12, 100);
  b.gold = finite(data.gold, 0, 1e12, 0); b.passivePoints = Math.floor(finite(data.passivePoints, 0, 1000, 0));
  const nodes = new Set(PASSIVE_TREE.map(n => n.id));
  b.unlockedNodes = new Set(['root', ...(Array.isArray(data.unlockedNodes) ? data.unlockedNodes.filter(id => nodes.has(id)) : [])]);
  for (const slot of ['weapon', 'armor', 'offhand', 'ring']) if (validItem(data.equipment?.[slot]) && data.equipment[slot].slot === slot) b.equipment[slot] = data.equipment[slot];
  b.backpack = Array.isArray(data.backpack) ? data.backpack.filter(validItem).slice(0, 500) : [];
  if (CRAFT_MATERIALS.some(m => m.id === data.armorMaterialId)) b.armorMaterialId = data.armorMaterialId;
  b.socketedRunes = Array.isArray(data.socketedRunes) ? data.socketedRunes.filter(ch => RUNE_PALETTE.some(r => r.ch === ch)).slice(0, 8) : [];
  b.recompute(); engine.build = b;
  const position = isWalkable(engine, save.player) ? save.player : engine.worldMap.spawnPos;
  engine.x = position.x; engine.y = position.y;
  engine.z = engine.worldMap.getWalkZ(engine.x, engine.y); engine.yaw = finite(save.player.yaw, -100, 100, 0);
  engine.dirX = Math.cos(engine.yaw); engine.dirY = Math.sin(engine.yaw);
  engine.facing = Math.abs(engine.dirX) >= Math.abs(engine.dirY) ? (engine.dirX < 0 ? 'left' : 'right') : (engine.dirY < 0 ? 'up' : 'down');
  engine.hp = finite(save.player.hp, 1, b.computed.maxHp, b.computed.maxHp);
  engine.stamina = finite(save.player.stamina, 0, b.computed.maxStamina, b.computed.maxStamina);
  engine.flasks = Math.floor(finite(save.player.flasks, 0, b.computed.maxFlasks || 3, 3));
  engine.isMounted = save.player.mounted === true;
  engine.combatMode = save.player.combatMode === 'action' ? 'action' : 'tab';
  const horse = engine.isMounted ? engine : parkedHorsePosition(engine, save.player.horse);
  engine.horseX = horse.x; engine.horseY = horse.y;
  engine.horseYaw = finite(save.player.horse?.yaw, -100, 100, engine.yaw);
  engine.horseFacing = ['left', 'right', 'up', 'down'].includes(save.player.horse?.facing) ? save.player.horse.facing : 'right';
  engine.callingHorse = false;
  const w = save.world;
  engine.kills = finite(w.kills, 0, 1e9, 0); engine.loreDiscovered = finite(w.loreDiscovered, 0, 10000, 0);
  const checkpoint = isWalkable(engine, w.lastCampfire, true) ? w.lastCampfire : engine.lastCampfire;
  engine.lastCampfire = { x: checkpoint.x, y: checkpoint.y };
  engine.chests.forEach((c, i) => { c.opened = Array.isArray(w.chests) && w.chests[i] === true; });
  engine.loreTomes.forEach((t, i) => { t.read = Array.isArray(w.lore) && w.lore[i] === true; });
  engine.defeatedBosses = new Set(Array.isArray(w.defeatedBosses) ? w.defeatedBosses.filter(validBossId).slice(0, 500) : []);
  engine.graveMarkers = Array.isArray(w.graves) ? w.graves.filter(g => inBounds(g) && Number.isFinite(g.gold)
    && g.gold >= 0 && g.gold <= 1e12).slice(0, 50).map(g => ({ x: g.x, y: g.y, gold: g.gold, age: finite(g.age, 0, 1e9, 0) })) : [];
  engine.lootDrops = Array.isArray(w.loot) ? w.loot.filter(d => inBounds(d) && validItem(d.item))
    .slice(0, 100).map(d => ({ x: d.x, y: d.y, item: d.item, age: finite(d.age, 0, 1e9, 0) })) : [];
  scaleWorldEnemies(engine, { force: true });
  engine.vx = engine.vy = engine.currentSpeed = engine.dashTimer = 0;
  engine.isGalloping = false;
  engine.resetHeroAnimation?.();
  return true;
}
