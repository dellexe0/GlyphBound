// The room host owns enemy simulation and shared pickups. Combat commands are
// retried until acknowledged; duplicate delivery over MQTT + BC is harmless.
import { validItem, validBossId } from '../rpg/SaveGame.js';
import { WORLD_SIZE } from '../world/WorldSketchMap.js';
const ENEMY_FIELDS = ['id', 'kind', 'name', 'x', 'y', 'hp', 'maxHp', 'alive', 'lv', 'isBoss', 'isElite', 'hitFlash', 'stunTimer', 'bleedTimer', 'windup', 'windupMax', 'strikeTimer', 'specialActive', 'specialWindup', 'dirX', 'dirY', 'animState', 'moving', 'enraged', 'speed', 'dmg', 'armor', 'xpReward', 'homeX', 'homeY', 'bossPhase', 'attackPattern', 'attackAimX', 'attackAimY', 'visualVariant', 'returningHome'];
const isCounter = value => Number.isFinite(value) && value >= 0 && value <= 1e12;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const identifier = value => typeof value === 'string' && value.length > 0 && value.length <= 160;
const coordinate = value => Number.isFinite(value) && Math.abs(value) <= WORLD_SIZE;
const bounded = (value, min, max, fallback) => Number.isFinite(value) ? Math.max(min, Math.min(max, value)) : fallback;
const ENEMY_BOOLEANS = ['alive', 'isBoss', 'isElite', 'specialActive', 'specialWindup', 'moving', 'enraged', 'returningHome'];
const ANIMATIONS = ['idle', 'walk', 'windup', 'special_windup', 'strike', 'special', 'stagger'];

function enemyUpdate(data, template) {
  const clean = { id: data.id, x: data.x, y: data.y, hp: data.hp, isBoss: !!template.isBoss };
  for (const key of ENEMY_BOOLEANS) if (key !== 'isBoss' && typeof data[key] === 'boolean') clean[key] = data[key];
  for (const key of ['maxHp', 'speed', 'dmg', 'armor', 'xpReward']) if (isCounter(data[key]) && (key !== 'maxHp' || data[key] > 0)) clean[key] = data[key];
  clean.hp = bounded(clean.hp, 0, clean.maxHp || template.maxHp, 0);
  if (clean.hp === 0) clean.alive = false;
  if (Number.isFinite(data.lv)) clean.lv = Math.floor(bounded(data.lv, 1, 10000, template.lv));
  for (const key of ['hitFlash', 'stunTimer', 'bleedTimer', 'windup', 'strikeTimer']) if (Number.isFinite(data[key])) clean[key] = bounded(data[key], 0, 60, 0);
  if (Number.isFinite(data.windupMax) && data.windupMax > 0) clean.windupMax = Math.min(60, data.windupMax);
  for (const key of ['homeX', 'homeY']) if (coordinate(data[key])) clean[key] = data[key];
  for (const key of ['attackAimX', 'attackAimY']) if (coordinate(data[key]) || data[key] === null) clean[key] = data[key];
  for (const key of ['dirX', 'dirY']) if (Number.isFinite(data[key])) clean[key] = bounded(data[key], -1, 1, 0);
  if (typeof data.name === 'string' && data.name.length) clean.name = data.name.slice(0, 160);
  if (ANIMATIONS.includes(data.animState)) clean.animState = data.animState;
  if ([1, 2, 3].includes(data.bossPhase)) clean.bossPhase = data.bossPhase;
  if ([0, 1].includes(data.attackPattern)) clean.attackPattern = data.attackPattern;
  if (data.visualVariant === 'archivist') clean.visualVariant = 'archivist';
  return clean;
}

function validEffect(effect) {
  if (!record(effect) || !coordinate(effect.x) || !coordinate(effect.y) || !isCounter(effect.dmg)
    || !Number.isFinite(effect.life) || effect.life <= 0 || effect.life > 60) return null;
  if (effect.kind === 'bolt' && (!Number.isFinite(effect.vx) || !Number.isFinite(effect.vy)
    || Math.abs(effect.vx) > 3000 || Math.abs(effect.vy) > 3000 || !(effect.radius > 0 && effect.radius <= 300))) return null;
  if (effect.kind === 'ring' && !(Number.isFinite(effect.maxRadius) && effect.maxRadius > 0 && effect.maxRadius <= 1000)) return null;
  if (!['bolt', 'ring'].includes(effect.kind)) return null;
  const clean = { kind: effect.kind, x: effect.x, y: effect.y, dmg: effect.dmg, life: effect.life,
    age: bounded(effect.age, 0, effect.life, 0), delay: bounded(effect.delay, 0, 15, 0),
    r: bounded(effect.r, 0, 1, .65), g: bounded(effect.g, 0, 1, .85), b: bounded(effect.b, 0, 1, 1),
    ch: typeof effect.ch === 'string' && Array.from(effect.ch).length === 1 ? effect.ch : '✦' };
  if (effect.kind === 'bolt') Object.assign(clean, { vx: effect.vx, vy: effect.vy, radius: effect.radius });
  else Object.assign(clean, { maxRadius: effect.maxRadius, warningRadius: bounded(effect.warningRadius, 1, 1000, effect.maxRadius) });
  return clean;
}
export class CoopSession {
  constructor(room, getEngine, changeScene, campaign, notify) {
    this.room = room; this.getEngine = getEngine; this.changeScene = changeScene; this.getCampaign = campaign; this.notify = notify;
    this.pending = new Map(); this.seen = new Map(); this.sequence = 0; this.lastSnapshot = 0; this.lastReceived = 0;
    this.rewardXp = null; this.rewardGold = null; this.lastScene = null; this.lastRoom = '';
    this.hostEvents = [];
    this.receivedEvents = new Set(); // Remains valid when reconnecting to the same host.
    room.onGame = (msg) => this.receive(msg);
  }
  send(data) { this.room.sendGame(data); }
  syncRoom() {
    if (this.lastRoom === this.room.roomCode) return;
    this.lastRoom = this.room.roomCode; this.pending.clear(); this.seen.clear();
    this.rewardXp = this.rewardGold = null; this.lastScene = null;
    this.lastReceived = this.lastSnapshot = 0; this.hostEvents = [];
  }
  command(data) {
    this.syncRoom();
    const packet = { ...data, id: this.room.myId + ':' + (++this.sequence), scene: this.getEngine().sceneId || 'surface' };
    this.pending.set(packet.id, { packet, time: 0, created: performance.now() });
    this.send({ action: 'command', command: packet });
  }
  receive(msg) {
    const engine = this.getEngine(), room = this.room;
    if (!msg || msg.senderId === room.myId || !room.roomCode) return;
    this.syncRoom();
    if (msg.action === 'snapshot' && !room.isHost && msg.senderId === room.hostId) {
      if (!['surface', 'archive'].includes(msg.scene) || !Number.isFinite(msg.time) || msg.time <= this.lastReceived) return;
      this.lastReceived = msg.time;
      if (msg.scene !== this.lastScene) { this.rewardXp = this.rewardGold = null; this.lastScene = msg.scene; }
      if (msg.scene !== (engine.sceneId || 'surface')) { this.changeScene(msg.scene); }
      const active = this.getEngine();
      active.coopGuest = true;
      if (Array.isArray(msg.enemies)) {
        active.coopTemplates ||= active.enemies.slice();
        const byId = new Map(active.enemies.map(e => [e.id, e]));
        const ids = new Set();
        active.enemies = msg.enemies.slice(0, 360).flatMap(values => {
          const data = Array.isArray(values) ? Object.fromEntries(ENEMY_FIELDS.map((key, i) => [key, values[i]])) : values;
          if (!record(data) || !identifier(data.id) || ids.has(data.id) || !coordinate(data.x) || !coordinate(data.y) || !Number.isFinite(data.hp)) return [];
          let e = byId.get(data.id);
          if (!e) { const template = (active.coopTemplates || active.enemies).find(t => t.kind === data.kind); if (!template) return []; e = { ...template }; }
          if (data.kind !== undefined && data.kind !== e.kind) return [];
          ids.add(data.id);
          Object.assign(e, enemyUpdate(data, e)); return [e];
        });
      }
      if (Array.isArray(msg.adventurers)) {
        const patrols = new Map(active.adventurers.map(a => [a.id, a]));
        for (const data of msg.adventurers.slice(0, 32)) {
          if (!record(data)) continue;
          const a = patrols.get(data.id);
          if (!a || !coordinate(data.x) || !coordinate(data.y) || !Number.isFinite(data.hp)) continue;
          a.x = data.x; a.y = data.y; a.hp = bounded(data.hp, 0, a.maxHp, 0);
          for (const key of ['dirX', 'dirY']) if (Number.isFinite(data[key])) a[key] = bounded(data[key], -1, 1, 0);
          for (const key of ['slashTimer', 'hitFlash']) if (Number.isFinite(data[key])) a[key] = bounded(data[key], 0, 5, 0);
          if (typeof data.moving === 'boolean') a.moving = data.moving;
          if (['patrol', 'pursue', 'guard', 'windup', 'strike', 'downed', 'return'].includes(data.state)) a.state = data.state;
          if (data.targetId === null || identifier(data.targetId)) a.targetId = data.targetId;
        }
      }
      if (Array.isArray(msg.chests)) active.chests.forEach((c, i) => { if (typeof msg.chests[i] === 'boolean') c.opened = msg.chests[i]; });
      if (Array.isArray(msg.loot)) active.lootDrops = msg.loot.filter(d => record(d) && coordinate(d.x)
        && coordinate(d.y) && validItem(d.item)).slice(0, 150).map(d => ({ x: d.x, y: d.y, item: d.item, age: bounded(d.age, 0, 1e9, 0) }));
      if (Array.isArray(msg.effects)) active.bossEffects = msg.effects.slice(0, 100).map(validEffect).filter(Boolean);
      if (Array.isArray(msg.defeatedBosses)) for (const id of msg.defeatedBosses.slice(0, 500)) if (validBossId(id)) active.defeatedBosses.add(id);
      if (isCounter(msg.kills)) active.kills = Math.max(active.kills, Math.floor(msg.kills));
      if (isCounter(msg.loreDiscovered)) active.loreDiscovered = Math.max(active.loreDiscovered, Math.floor(msg.loreDiscovered));
      if (Array.isArray(msg.lore)) active.loreTomes.forEach((t, i) => { if (msg.lore[i] === true) t.read = true; });
      // Synchronize quest conditions, while keeping each player's completion
      // ledger local so Campaign.update grants their rewards exactly once.
      if (msg.rested === true) this.getCampaign().rested = true;
      if (isCounter(msg.xp)) {
        if (this.rewardXp !== null) active.grantXp(Math.max(0, msg.xp - this.rewardXp));
        this.rewardXp = Math.max(this.rewardXp ?? 0, msg.xp);
      }
      if (isCounter(msg.gold)) {
        if (this.rewardGold !== null) active.build.gold += Math.max(0, msg.gold - this.rewardGold);
        this.rewardGold = Math.max(this.rewardGold ?? 0, msg.gold);
      }
      if (Array.isArray(msg.acks)) for (const id of msg.acks) this.pending.delete(id);
      if (Array.isArray(msg.events)) for (const event of msg.events) this.applyHostEvent(event);
      if (Number.isInteger(msg.wave) && msg.wave >= 0 && msg.wave <= 3) active.dungeonWave = msg.wave;
      if (typeof msg.completed === 'boolean') active.dungeonCompleted = msg.completed;
      if (msg.archiveCleared === true && !this.getCampaign().archiveCleared) {
        this.getCampaign().archiveCleared = true;
        if (![...active.build.backpack, ...Object.values(active.build.equipment)].some(item => item?.id === 'archive_moonblade')) active.build.backpack.unshift({ id: 'archive_moonblade', slot: 'weapon', name: 'Moon-script: Archivist’s Edge', rarity: 'relic', rgb: [0.45, 0.85, 1], swordFx: 'frost', mods: { dmgMin: 26, dmgMax: 39, critChance: 9, critMult: 35, lifeOnHit: 3 } });
      }
    } else if (msg.action === 'command' && room.isHost) {
      const cmd = msg.command, peer = room.remoteMap.get(msg.senderId);
      if (!cmd || typeof cmd.id !== 'string' || !cmd.id.startsWith(msg.senderId + ':') || cmd.id.length > 100 || !peer || !Number.isFinite(peer.x)
        || !Number.isFinite(peer.y) || (Number.isFinite(peer.hp) && peer.hp <= 0)
        || peer.scene !== (engine.sceneId || 'surface') || cmd.scene !== peer.scene) return;
      if (this.seen.has(cmd.id)) return;
      this.seen.set(cmd.id, performance.now());
      if (cmd.kind === 'hit') {
        const e = engine.enemies.find(e => e.id === cmd.target && e.alive);
        if (!e || Math.hypot(peer.x - e.x, peer.y - e.y) > 190 || !record(peer.stats)) return;
        const stats = {};
        for (const [key, value] of Object.entries(peer.stats)) if (Number.isFinite(value)) stats[key] = Math.max(0, Math.min(10000, value));
        stats.minDmg = stats.minDmg || 10; stats.maxDmg = Math.max(stats.minDmg, stats.maxDmg || 20); stats.critMult = stats.critMult || 150;
        const result = engine._applyHeroHit(e, Math.max(0.1, Math.min(3, Number(cmd.mult) || 1)), Math.min(50, Number(cmd.crit) || 0), Math.min(3, Number(cmd.stun) || 0), !!cmd.bleed, { computed: stats });
        if (result.xp) engine.grantXp(result.xp);
      } else if (cmd.kind === 'take') {
        const index = engine.lootDrops.findIndex(d => d.item.id === cmd.item && Math.hypot(peer.x - d.x, peer.y - d.y) < 70);
        if (index < 0) return;
        const drop = engine.lootDrops.splice(index, 1)[0];
        this.hostEvents.push({ kind: 'grant', id: cmd.id + ':grant', player: msg.senderId, item: drop.item, scene: cmd.scene });
      } else if (cmd.kind === 'chest') {
        const chest = Number.isInteger(cmd.index) ? engine.chests[cmd.index] : null;
        if (!chest || chest.opened || Math.hypot(peer.x - chest.x, peer.y - chest.y) > 70) return;
        chest.opened = true; engine.build.gold += chest.gold; engine.grantXp(chest.xp); engine.coopGold += chest.gold; engine.coopXp += chest.xp;
      } else if (cmd.kind === 'lore') {
        const tome = Number.isInteger(cmd.index) ? engine.loreTomes[cmd.index] : null;
        if (!tome || tome.read || Math.hypot(peer.x - tome.x, peer.y - tome.y) > 70) return;
        tome.read = true; engine.loreDiscovered++; engine.grantXp(45); engine.coopXp += 45;
      }
    }
  }
  applyHostEvent(event) {
    if (!record(event) || !identifier(event.id) || this.receivedEvents.has(event.id) || event.player !== this.room.myId) return;
    if (event.kind === 'hurt' && (!Number.isFinite(event.damage) || event.damage < 0)) return;
    if (event.kind !== 'hurt' && (event.kind !== 'grant' || !validItem(event.item))) return;
    this.receivedEvents.add(event.id);
    if (this.receivedEvents.size > 2048) this.receivedEvents.delete(this.receivedEvents.values().next().value);
    const engine = this.getEngine();
    if (event.kind === 'hurt' && (!event.scene || event.scene === (engine.sceneId || 'surface')) && engine.hp > 0) engine._resolvePlayerDamage(null, Math.max(0, Math.min(1000, event.damage)), { damageToPlayer: 0 }, engine.build.computed);
    if (event.kind === 'grant' && ![...engine.build.backpack, ...Object.values(engine.build.equipment)].some(item => item?.id === event.item.id)) { engine.build.backpack.unshift(event.item); this.notify('LOOT: ' + event.item.name); }
  }
  tick(now) {
    const room = this.room, engine = this.getEngine();
    this.syncRoom();
    engine.coopGuest = !!room.roomCode && !room.isHost;
    if (!room.roomCode) { engine.coopEvents.length = 0; return; }
    this.hostEvents ||= [];
    if (engine.coopGuest) {
      for (const event of engine.coopEvents.splice(0)) this.command(event);
      for (const [id, entry] of this.pending) {
        if (now - entry.created > 7000) { this.pending.delete(id); continue; }
        if (now - entry.time > 300) { this.send({ action: 'command', command: entry.packet }); entry.time = now; }
      }
      return;
    }
    for (const event of engine.coopEvents.splice(0)) this.hostEvents.push({ ...event, scene: engine.sceneId || 'surface', id: room.myId + ':event:' + (++this.sequence) });
    if (now - this.lastSnapshot < 125) return;
    this.lastSnapshot = now;
    this.send({ action: 'snapshot', scene: engine.sceneId || 'surface', time: now,
      enemies: engine.enemies.map(e => ENEMY_FIELDS.map(k => e[k])),
      adventurers: engine.adventurers.map(a => Object.fromEntries(['id', 'x', 'y', 'hp', 'dirX', 'dirY', 'slashTimer', 'moving', 'state', 'targetId', 'hitFlash'].map(k => [k, a[k]]))),
      effects: engine.bossEffects.map(({ owner, _peerHits, _npcHits, ...effect }) => effect),
      loot: engine.lootDrops, chests: engine.chests.map(c => !!c.opened), xp: engine.coopXp, gold: engine.coopGold,
      kills: engine.kills, defeatedBosses: [...engine.defeatedBosses], lore: engine.loreTomes.map(t => !!t.read), loreDiscovered: engine.loreDiscovered, rested: this.getCampaign().rested,
      events: this.hostEvents.slice(-40), wave: engine.dungeonWave, completed: engine.dungeonCompleted, acks: [...this.seen.keys()].slice(-100), archiveCleared: this.getCampaign().archiveCleared });
    if (this.hostEvents.length > 80) this.hostEvents.splice(0, this.hostEvents.length - 80);
    for (const [id, seenAt] of this.seen) if (now - seenAt > 20000) this.seen.delete(id);
  }
}
