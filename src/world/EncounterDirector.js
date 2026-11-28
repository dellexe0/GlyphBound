import { WORLD_SIZE, createRng } from './WorldSketchMap.js';

const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const finitePoint = p => p && Number.isFinite(p.x) && Number.isFinite(p.y);
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

const BIOME_FAMILIES = Object.freeze({
  sunken_bastion: 'bastion', sunken_crypt: 'crypt', crimson_crag: 'crimson',
  mire_harbor: 'mire', ashen_peak: 'ashen', pale_citadel: 'citadel',
  obelisk_sanctum: 'crimson', elderwood_ridge: 'darkwood', spider_hollow: 'darkwood'
});

export const SPAWN_RULES = Object.freeze({
  sanctuary: 340, campfire: 140, portal: 100, road: 34,
  bridge: 135, bossArena: 190, memberSpacing: 55, groupSpacing: 195,
  respawnPlayer: 560, respawnKnight: 220
});

export function speciesFitsBiome(species, biome) {
  return !!species?.biomes?.some(id => id === biome || id === BIOME_FAMILIES[biome]);
}

function defaultBossArenas(map) {
  return ['bastionPos', 'wyrmPeakPos', 'spiderHollowPos', 'cryptPos', 'highGroundPos', 'harborPos', 'obeliskPos', 'citadelPos']
    .map(key => map[key]).filter(finitePoint).map(p => ({ ...p, radius: SPAWN_RULES.bossArena }));
}

function spawnContext(map, options = {}) {
  const campfires = (options.campfires || []).filter(finitePoint);
  const portal = options.portal || (campfires[0] ? { x: campfires[0].x + 145, y: campfires[0].y - 8 } : null);
  return {
    ...options,
    _spawnPrepared: true,
    campfires,
    portal,
    bossArenas: options.bossArenas || defaultBossArenas(map),
    settlements: options.settlements || map.settlements || [],
    colliders: options.colliders || [],
    bounds: Number.isFinite(options.worldSize) ? options.worldSize * .477 : WORLD_SIZE * .477
  };
}

// Called for both original placement and later returns to a camp. The body has
// clearance, rather than merely testing one water/cliff sample at its centre.
export function canSpawnAt(map, x, y, options = {}) {
  if (!Number.isFinite(x) || !Number.isFinite(y) || map.isDungeon) return false;
  const c = options._spawnPrepared ? options : spawnContext(map, options);
  if (Math.abs(x) > c.bounds || Math.abs(y) > c.bounds) return false;
  const point = { x, y }, body = options.bodyRadius ?? 13;
  if (finitePoint(map.spawnPos) && distance(point, map.spawnPos) < (c.sanctuaryRadius ?? SPAWN_RULES.sanctuary)) return false;
  if (c.campfires.some(f => distance(point, f) < (f.safeRadius ?? SPAWN_RULES.campfire))) return false;
  if (finitePoint(c.portal) && distance(point, c.portal) < SPAWN_RULES.portal) return false;
  if (c.settlements.some(s => finitePoint(s) && distance(point, s) < (s.radius || 170) + 35)) return false;
  if (c.bossArenas.some(p => finitePoint(p) && distance(point, p) < (p.radius || SPAWN_RULES.bossArena))) return false;
  for (const key of ['bridgePos', 'bridgeNorthPos']) {
    const b = map[key];
    if (finitePoint(b) && distance(point, b) < SPAWN_RULES.bridge) return false;
  }
  if (map.getRoadDistance ? map.getRoadDistance(x, y) < (c.roadClearance ?? SPAWN_RULES.road) : map.getRoadFactor?.(x, y) > .05) return false;
  for (const collider of c.colliders) {
    if (!finitePoint(collider)) continue;
    const r = (collider.r || 15) + body + 7;
    if (Math.abs(x - collider.x) < r && Math.abs(y - collider.y) < r && distance(point, collider) < r) return false;
  }
  for (const [ox, oy] of [[0, 0], [body, 0], [-body, 0], [0, body], [0, -body]]) {
    if (map.isWater(x + ox, y + oy) || map.isCliffBlocked(x + ox, y + oy) || map.isOnBridge?.(x + ox, y + oy)) return false;
  }
  return true;
}

// Respawns wait off screen and outside combatants' personal space. Callers keep
// a dead enemy dead and retry later when this returns false.
export function canRespawnEnemy(map, enemy, options = {}) {
  const x = enemy?.homeX ?? enemy?.x, y = enemy?.homeY ?? enemy?.y;
  // Named guardians return to their own reserved arena. Ordinary packs must
  // obey every sanctuary rule, but applying that rule to a boss's own home
  // would prevent it from ever returning.
  const placement = enemy?.isBoss ? { ...options, bossArenas: [], campfires: [], settlements: [], portal: null, roadClearance: 0 } : options;
  if (!canSpawnAt(map, x, y, placement)) return false;
  const point = { x, y };
  const players = [options.player, ...(options.players || []), ...(options.peers || []), ...(options.observers || [])];
  if (players.some(p => finitePoint(p) && p.alive !== false && p.hp !== 0 && distance(point, p) < (options.playerClearance || SPAWN_RULES.respawnPlayer))) return false;
  if ((options.adventurers || []).some(p => finitePoint(p) && p.alive !== false && distance(point, p) < SPAWN_RULES.respawnKnight)) return false;
  const bounds = options.visibleBounds;
  if (bounds && x >= bounds.minX - 100 && x <= bounds.maxX + 100 && y >= bounds.minY - 150 && y <= bounds.maxY + 150) return false;
  const camera = options.camera;
  if (camera && Number.isFinite(camera.zoom) && camera.zoom > 0) {
    const hx = camera.vw / camera.zoom * .5 + 100, hy = camera.vh / camera.zoom / .62 * .5 + 180;
    if (Math.abs(x - camera.x) <= hx && Math.abs(y - camera.y) <= hy) return false;
  }
  return true;
}

function fallbackZones(map) {
  const definitions = [
    ['glade', map.spawnPos, 900, 1], ['darkwood', map.darkwoodPos, 620, 3],
    ['hollow', map.spiderHollowPos, 540, 6], ['bastion', map.bastionPos, 600, 7],
    ['crypt', map.cryptPos, 540, 10], ['mesa', map.highGroundPos, 560, 12],
    ['harbor', map.harborPos, 540, 9], ['wyrm', map.wyrmPeakPos, 680, 10],
    ['citadel', map.citadelPos, 640, 20], ['obelisk', map.obeliskPos, 620, 18],
    ['elderwood', map.elderwoodPos, 620, 8]
  ];
  return definitions.filter(([, p]) => finitePoint(p)).map(([id, p, radius, level]) => ({ id, ...p, radius, level, population: 20 }));
}

// The same road network that the player traverses supplies a useful difficulty
// measure. Small endpoint gaps through landmark clearings are connected locally.
function makeRouteDistance(map) {
  const nodes = [], byPosition = new Map(), edges = [];
  const node = (x, y) => {
    const key = `${Math.round(x)},${Math.round(y)}`;
    if (byPosition.has(key)) return byPosition.get(key);
    const id = nodes.length; nodes.push({ x, y }); edges.push([]); byPosition.set(key, id); return id;
  };
  const connect = (a, b) => {
    const cost = distance(nodes[a], nodes[b]); edges[a].push([b, cost]); edges[b].push([a, cost]);
  };
  for (const s of map.roadSegments || []) connect(node(s[0], s[1]), node(s[2], s[3]));
  const start = node(map.spawnPos?.x || 0, map.spawnPos?.y || 0);
  for (let a = 0; a < nodes.length; a++) for (let b = 0; b < a; b++) {
    if (distance(nodes[a], nodes[b]) < 190 && !map.isWater((nodes[a].x + nodes[b].x) / 2, (nodes[a].y + nodes[b].y) / 2)) connect(a, b);
  }
  const costs = nodes.map(() => Infinity), visited = new Set(); costs[start] = 0;
  for (let i = 0; i < nodes.length; i++) {
    let best = -1;
    for (let k = 0; k < nodes.length; k++) if (!visited.has(k) && (best < 0 || costs[k] < costs[best])) best = k;
    if (best < 0 || !Number.isFinite(costs[best])) break;
    visited.add(best);
    for (const [to, cost] of edges[best]) costs[to] = Math.min(costs[to], costs[best] + cost);
  }
  return point => {
    let best = Infinity, nearest = Infinity;
    for (let i = 0; i < nodes.length; i++) if (Number.isFinite(costs[i])) {
      const offset = distance(point, nodes[i]);
      if (offset < nearest) { nearest = offset; best = costs[i] + offset; }
    }
    return Number.isFinite(best) ? best : distance(point, map.spawnPos || { x: 0, y: 0 });
  };
}

export function generateEncounters(map, speciesCatalog, options = {}) {
  if (map.isDungeon) return [];
  const maxMobs = Math.floor(clamp(options.maxMobs ?? 260, 0, 420));
  if (!maxMobs) return [];
  const rng = createRng((map.seed || 1) + (options.seedOffset ?? 17033));
  const c = spawnContext(map, options), routeDistance = makeRouteDistance(map);
  const zones = (map.encounterZones?.length ? map.encounterZones : fallbackZones(map)).filter(finitePoint).map((zone, index) => ({
    ...zone, id: String(zone.id || `zone_${index}`), radius: Math.max(220, zone.radius || 540),
    population: Math.max(2, zone.population || 16), count: 0, routeDistance: routeDistance(zone)
  }));
  if (!zones.length) return [];
  const species = Object.entries(speciesCatalog || {}).filter(([, s]) => s?.name && Array.isArray(s.biomes));
  const records = [], groups = [];
  const biomeAt = point => map.getBiomeId(point.x, point.y);
  const membersFit = (x, y) => !records.some(m => Math.abs(m.x - x) < 60 && Math.abs(m.y - y) < 60 && Math.hypot(m.x - x, m.y - y) < SPAWN_RULES.memberSpacing);
  const poolAt = point => species.filter(([, s]) => speciesFitsBiome(s, biomeAt(point)));
  const groupFits = point => !groups.some(g => Math.abs(g.x - point.x) < 195 && Math.abs(g.y - point.y) < 195 && distance(g, point) < SPAWN_RULES.groupSpacing);
  let nextGroup = 1;

  const addGroup = (zone, requiredKind = null, forcedCenter = null) => {
    if (records.length >= maxMobs) return false;
    let center = null, pool = null;
    for (let attempt = 0; attempt < (requiredKind ? 190 : 64); attempt++) {
      const angle = rng() * Math.PI * 2, radius = Math.sqrt(.06 + rng() * .94) * zone.radius;
      const p = forcedCenter || { x: zone.x + Math.cos(angle) * radius, y: zone.y + Math.sin(angle) * radius };
      if (!canSpawnAt(map, p.x, p.y, c) || !membersFit(p.x, p.y) || !groupFits(p)) { if (forcedCenter) break; continue; }
      const candidates = poolAt(p);
      if (!candidates.length || (requiredKind && !candidates.some(([id]) => id === requiredKind))) continue;
      center = p; pool = candidates; break;
    }
    if (!center) return false;
    const leader = requiredKind ? pool.find(([id]) => id === requiredKind) : pool[Math.floor(rng() * pool.length)];
    const groupId = `enc_${zone.id}_${(nextGroup++).toString(36)}`;
    const localRoute = routeDistance(center), fromSpawn = distance(center, map.spawnPos);
    const nearCap = fromSpawn < 850 ? 2 : fromSpawn < 1350 ? 3 : 25;
    const baseLevel = Math.min(nearCap, clamp(zone.level ?? (1 + Math.floor(localRoute / 500)), 1, 25));
    const memberCount = Math.min(maxMobs - records.length, leader[1].role === 'bruiser' ? 2 + (rng() > .65 ? 1 : 0) : 2 + Math.floor(rng() * 3));
    const eliteLeader = fromSpawn > 1400 && baseLevel >= 5 && rng() < .18;
    let made = 0;
    for (let member = 0; member < memberCount; member++) {
      let point = member === 0 ? center : null;
      let selected = leader;
      if (member && leader[1].role === 'ranged') selected = pool.find(([, s]) => s.role === 'melee' || s.role === 'bruiser') || leader;
      for (let attempt = 0; !point && attempt < 34; attempt++) {
        const a = rng() * Math.PI * 2, r = 66 + rng() * 45;
        const p = { x: center.x + Math.cos(a) * r, y: center.y + Math.sin(a) * r };
        if (canSpawnAt(map, p.x, p.y, c) && membersFit(p.x, p.y) && speciesFitsBiome(selected[1], biomeAt(p))) point = p;
      }
      if (!point) continue;
      const level = Math.min(nearCap, clamp(baseLevel + (baseLevel > 2 && rng() > .7 ? 1 : 0), 1, 25));
      records.push({ kind: selected[0], name: selected[1].name, x: point.x, y: point.y,
        level, isElite: member === 0 && eliteLeader, encounterId: groupId, zoneId: zone.id,
        biome: biomeAt(point), role: selected[1].role, routeDistance: Math.round(localRoute),
        homeRadius: 135 + rng() * 45, respawnDelay: 44 + level + rng() * 10 });
      made++; zone.count++;
    }
    if (made) groups.push({ ...center, id: groupId });
    return made > 0;
  };

  // Each species receives a native-biome encounter before density filling. It
  // cannot be guaranteed by merely adding its ID to a random selection pool.
  for (const [kind, creature] of species) {
    if (records.some(m => m.kind === kind)) continue;
    const ordered = zones.slice().sort((a, b) => {
      const af = speciesFitsBiome(creature, a.biome || biomeAt(a)) ? 0 : 1;
      const bf = speciesFitsBiome(creature, b.biome || biomeAt(b)) ? 0 : 1;
      return af - bf || (a.level || 1) - (b.level || 1) || a.routeDistance - b.routeDistance;
    });
    for (const zone of ordered) if (addGroup(zone, kind)) break;
  }

  // Cycle regions instead of filling the first landmass and exhausting the
  // global budget before distant regions receive any encounters.
  for (let round = 0; round < 18 && records.length < maxMobs; round++) {
    let added = false;
    for (const zone of zones) {
      if (zone.count >= zone.population) continue;
      added = addGroup(zone) || added;
      if (records.length >= maxMobs) break;
    }
    if (!added) break;
  }

  // Interior points of real land cores fill gaps between the named regions;
  // never sample the entire square repeatedly hoping to hit an island.
  const cores = (map.islandCores || []).filter(p => finitePoint(p) && p.rx > 0 && p.ry > 0);
  for (let attempt = 0; cores.length && attempt < 1200 && records.length < maxMobs; attempt++) {
    const core = cores[attempt % cores.length], angle = rng() * Math.PI * 2, radius = Math.sqrt(rng()) * .86;
    const center = { x: core.x + Math.cos(angle) * core.rx * radius, y: core.y + Math.sin(angle) * core.ry * radius };
    let zone = zones[0];
    for (const candidate of zones) if (distance(candidate, center) < distance(zone, center)) zone = candidate;
    if (zone.count > Math.max(zone.population * 1.6, 26)) continue;
    addGroup(zone, null, center);
  }
  return records;
}
