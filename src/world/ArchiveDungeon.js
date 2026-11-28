import { WorldSketchMap } from './WorldSketchMap.js';
import { WorldEngine } from './WorldEngine.js';
import { configureBoss } from './BossCombat.js';
const TRAVELLING_STATE = ['stamina', 'combatMode', 'slashCooldown', 'bashCooldown', 'rendCooldown', 'bloodCooldown', 'dashCooldown',
  'playerBleedTimer', 'playerBleedDps', 'guardShield', 'combatTimer', 'evadeIframeTimer'];

export class ArchiveDungeon {
  constructor() { this.active = false; this.wave = 0; this.completed = false; this.surface = null; this.timer = 0; }
  entrance(engine) { const f = engine.campfires[0] || engine.worldMap.spawnPos; return { x: f.x + 145, y: f.y - 8 }; }
  enter(surface) {
    this.surface = surface;
    const map = new WorldSketchMap(surface.worldMap.seed);
    map.isDungeon = true;
    map.landmarks = [];
    map.spawnPos = { x: 0, y: 112 };
    map.getElevation = () => 0.18; map.getTerrainZ = () => 0; map.getWalkZ = () => 0;
    map.isWater = map.isRenderWater = () => false;
    map.getRoadFactor = () => 1; map.isOnBridge = () => false;
    map.isCliffBlocked = (x, y) => Math.abs(x) > 265 || Math.abs(y) > 185;
    map.getBiomeId = () => 'darkwood'; map.getBiomeName = () => 'THE SUNKEN ARCHIVE';
    map.renderMinimap = (ctx, width, height) => {
      ctx.fillStyle = '#081019'; ctx.fillRect(0, 0, width, height);
      ctx.fillStyle = '#1d3039'; ctx.fillRect(width * 0.06, height * 0.12, width * 0.88, height * 0.76);
      ctx.strokeStyle = '#61767c'; ctx.strokeRect(width * 0.06, height * 0.12, width * 0.88, height * 0.76);
    };
    for (const key of Object.keys(map)) if (key.endsWith('Pos') && key !== 'spawnPos') map[key] = { x: 100000, y: 100000 };
    map.waterfallX = map.plungePoolX = map.mirrorLakeX = 100000;
    map.waterfallTopY = map.waterfallBaseY = map.plungePoolY = map.mirrorLakeY = 100000;
    const arena = new WorldEngine(map, surface.build.archetypeId);
    this.templates = [...surface.enemies, ...arena.enemies]; arena.coopTemplates = this.templates;
    arena.build = surface.build; arena.hp = surface.hp; arena.flasks = surface.flasks; arena.isMounted = false;
    for (const key of TRAVELLING_STATE) if (surface[key] !== undefined) arena[key] = surface[key];
    arena.surfaceKills = surface.kills;
    arena.surfaceLoreRead = surface.loreTomes.filter(t => t.read).length;
    arena.sceneId = 'archive'; arena.quality = surface.quality;
    arena.trees = []; arena.waterfallBoulders = []; arena.autumnCliffs = []; arena.destructibles = [];
    arena.loreTomes = []; arena.chests = []; arena.adventurers = []; arena.enemies = []; arena.ambientMotifs.length = 40;
    arena.campfires = [{ x: -190, y: -100 }, { x: 190, y: -100 }];
    arena.boulders = [];
    for (let x = -300; x <= 300; x += 55) for (const y of [-225, 225]) arena.boulders.push({ x, y, rx: 30, ry: 28, moss: false, autumn: false });
    for (let y = -170; y <= 170; y += 55) for (const x of [-305, 305]) arena.boulders.push({ x, y, rx: 30, ry: 28, moss: false, autumn: false });
    arena.colliders = [];
    arena.setWeatherMode('clear');
    this.active = true; this.wave = 0; this.completed = false; this.timer = 2;
    this.engine = arena;
    return arena;
  }
  spawnWave() {
    this.wave++;
    this.engine.dungeonWave = this.wave;
    const kinds = this.wave === 1 ? ['skeleton', 'grave_scarab', 'wolf'] : this.wave === 2 ? ['frost_revenant', 'skeleton_archer', 'cultist', 'grave_scarab'] : ['lich_boss'];
    this.engine.enemies = kinds.map((kind, i) => {
      const template = this.templates.find(e => e.kind === kind) || this.templates[0];
      const e = structuredClone(template);
      e.kind = kind;
      e.id = `archive_${this.wave}_${i}`; e.x = e.homeX = (i - (kinds.length - 1) / 2) * 90; e.y = e.homeY = -100;
      e.lv = Math.max(1, this.engine.build.level); e.maxHp = e.hp = this.wave === 3 ? 480 + e.lv * 55 : 55 + e.lv * 16;
      e.dmg = this.wave === 3 ? 28 : 12 + e.lv * 2; e.armor = this.wave === 3 ? 25 : 8;
      e.xpReward = this.wave === 3 ? 200 : 35; e.aggroRange = 900; e.speed = this.wave === 3 ? 52 : 62;
      e.baseDmg = e.dmg; e.baseSpeed = e.speed;
      e.alive = true; e.isBoss = this.wave === 3; e.dialogue = null; e.talkedOnce = false;
      e.isElite = false;
      e.homeRadius = 700; // An archive wave can pursue across the entire arena.
      e.pendingScaleLevel = 0;
      e.scaledForLevel = e.scalingAnchorLevel = this.engine.build.level;
      if (e.isBoss) { e.visualVariant = 'archivist'; configureBoss(e, { archiveLevel: e.lv }); }
      this.engine._resetEnemy(e);
      e.name = this.wave === 3 ? 'THE ARCHIVIST' : 'Archive ' + ({wolf:'Hound', skeleton_archer:'Sentinel', grave_scarab:'Scarab', frost_revenant:'Revenant', cultist:'Acolyte'}[kind] || 'Hollow');
      return e;
    });
  }
  update(dt, campaign, notify) {
    if (!this.active || this.completed || this.engine.coopGuest) return;
    // Cleared waves stay cleared, including when waiting for the next encounter.
    for (const e of this.engine.enemies) if (!e.alive) e.respawnTimer = 9999;
    if (this.engine.enemies.some(e => e.alive)) return;
    this.timer -= dt;
    if (this.timer > 0) return;
    if (this.wave < 3) { this.spawnWave(); this.timer = 2.5; notify('wave', this.wave); }
    else {
      this.completed = true;
      this.engine.dungeonCompleted = true;
      if (!campaign.archiveCleared) {
        campaign.archiveCleared = true;
        this.engine.build.backpack.unshift({ id: 'archive_moonblade', slot: 'weapon', name: 'Moon-script: Archivist’s Edge', rarity: 'relic', rgb: [0.45, 0.85, 1], swordFx: 'frost', mods: { dmgMin: 26, dmgMax: 39, critChance: 9, critMult: 35, lifeOnHit: 3 } });
      }
      notify('complete');
    }
  }
  persistenceState() {
    const arena = this.engine, surface = this.surface, entrance = this.entrance(surface);
    const recovery = { x: entrance.x - 90, y: entrance.y + 8 };
    return { build: arena.build, hp: Math.max(1, arena.hp), stamina: arena.stamina, flasks: arena.flasks,
      ...Object.fromEntries(TRAVELLING_STATE.map(key => [key, arena[key]])),
      kills: surface.kills + arena.kills, loreDiscovered: surface.loreDiscovered + arena.loreDiscovered,
      graveMarkers: [...surface.graveMarkers, ...arena.graveMarkers.map(g => ({ ...g, ...recovery }))],
      lootDrops: [...surface.lootDrops, ...arena.lootDrops.map(d => ({ ...d, ...recovery }))],
      defeatedBosses: new Set([...surface.defeatedBosses, ...arena.defeatedBosses]) };
  }
  leave() {
    const arena = this.engine, surface = this.surface;
    Object.assign(surface, this.persistenceState());
    this.active = false; this.engine = null;
    return surface;
  }
  nearby(engine, ru) {
    const p = this.active ? { x: 0, y: 130 } : this.entrance(engine);
    return Math.hypot(engine.x - p.x, engine.y - p.y) < 54 ? { type: 'rift', target: p, label: ru ? this.active ? '[E] Вернуться из архива' : '[E] Войти в Затонувший архив' : this.active ? '[E] Leave the Archive' : '[E] Enter the Sunken Archive' } : null;
  }
  render(renderer, cam, time, engine) {
    const p = this.active ? { x: 0, y: 130 } : this.entrance(engine);
    const zoom = cam.zoom;
    const z = engine.worldMap.getTerrainZ(p.x, p.y);
    const cx = (p.x - cam.x) * zoom + cam.vw / 2;
    const cy = ((p.y - cam.y) * 0.62 - z * 0.92) * zoom + cam.vh / 2;
    for (let i = 0; i < 36; i++) {
      const angle = i / 36 * Math.PI * 2, pulse = 0.75 + Math.sin(time * 3 + angle * 3) * 0.25;
      renderer.drawGlyph(cx + Math.cos(angle) * 22 * zoom, cy + Math.sin(angle) * 29 * zoom - 26 * zoom, 3 * zoom, i % 3 ? ':' : '.', 0.36, 0.62, .72, pulse * .7, true);
    }
    renderer.drawText(cx, cy + 15 * zoom, 3.8 * zoom, this.active ? 'RETURN' : 'THE SUNKEN ARCHIVE', 0.55, 0.75, .8, 0.8);
  }
}
