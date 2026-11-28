// Visual and encounter metadata. Kinds are stable save/network identifiers.
export const CREATURE_CATALOG = Object.freeze({
  skeleton: { name: 'Hollow Swordsman', nameRu: 'Полый мечник', role: 'melee', biomes: ['darkwood', 'bastion'], span: 68 },
  skeleton_archer: { name: 'Hollow Archer', nameRu: 'Полый лучник', role: 'ranged', biomes: ['darkwood', 'bastion'], span: 68 },
  wolf: { name: 'Nightfang Wolf', nameRu: 'Ночной волк', role: 'pursuer', biomes: ['darkwood', 'waterfall_glade'], span: 64 },
  bog_stalker: { name: 'Bog Stalker', nameRu: 'Болотный ловчий', role: 'bruiser', biomes: ['mire'], span: 70 },
  ash_wraith: { name: 'Ash Wraith', nameRu: 'Пепельный призрак', role: 'ranged', biomes: ['ashen'], span: 74 },
  crimson_gargoyle: { name: 'Crimson Gargoyle', nameRu: 'Багровая горгулья', role: 'pursuer', biomes: ['crimson'], span: 82 },
  iron_sentinel: { name: 'Iron Sentinel', nameRu: 'Железный часовой', role: 'bruiser', biomes: ['citadel'], span: 74 },
  briar_fiend: { name: 'Briar Fiend', nameRu: 'Терновый бес', role: 'melee', biomes: ['darkwood'], span: 72 },
  grave_scarab: { name: 'Grave Scarab', nameRu: 'Могильный скарабей', role: 'bruiser', biomes: ['crypt', 'bastion'], span: 72, hp: 118, speed: 53, damage: 15 },
  frost_revenant: { name: 'Frost Revenant', nameRu: 'Ледяной мститель', role: 'melee', biomes: ['high_ground', 'citadel'], span: 84, hp: 108, speed: 63, damage: 17 },
  thorn_deer: { name: 'Thorn-Crowned Hart', nameRu: 'Терновый олень', role: 'pursuer', biomes: ['darkwood', 'waterfall_glade'], span: 86, hp: 92, speed: 86, damage: 15 },
  ember_imp: { name: 'Ember Imp', nameRu: 'Угольный бесёнок', role: 'ranged', biomes: ['ashen', 'crimson'], span: 72, hp: 68, speed: 80, damage: 13 },
  tide_crab: { name: 'Tidebound Crab', nameRu: 'Приливный краб', role: 'bruiser', biomes: ['mire', 'mirror_lake', 'waterfall_glade'], span: 76, hp: 132, speed: 49, damage: 17 },
  cultist: { name: 'Moonless Acolyte', nameRu: 'Послушник безлунья', role: 'ranged', biomes: ['crypt', 'crimson', 'citadel'], span: 82, hp: 84, speed: 61, damage: 15 }
});

export const BOSS_MODEL_FRAMES = Object.freeze({
  warden_boss: { span: 176, cols: 94, rows: 100, tagZ: 90 },
  spider_boss: { span: 148, cols: 86, rows: 80, tagZ: 57 },
  lich_boss: { span: 176, cols: 90, rows: 100, tagZ: 94 },
  golem_boss: { span: 160, cols: 90, rows: 98, tagZ: 88 },
  dragon: { span: 212, cols: 112, rows: 110, tagZ: 96 },
  hydra_boss: { span: 188, cols: 102, rows: 106, tagZ: 98 },
  reaper_boss: { span: 188, cols: 100, rows: 110, tagZ: 104 },
  behemoth_boss: { span: 196, cols: 104, rows: 110, tagZ: 104 }
});

const DEFAULT_FRAME = Object.freeze({ span: 78, cols: 52, rows: 58, tagZ: 44 });

export const HERO_MODEL_FRAMES = Object.freeze({
  foot: Object.freeze({ span: 94, samplingSpan: 80, cols: 92, rows: 82, tagZ: 54 }),
  horse: Object.freeze({ span: 102, cols: 112, rows: 90, tagZ: 62 }),
  mounted: Object.freeze({ span: 112, samplingSpan: 108, cols: 120, rows: 96, tagZ: 72 })
});

export function getHeroModelFrame({ isMounted = false, showMountBody = isMounted } = {}) {
  return showMountBody ? (isMounted ? HERO_MODEL_FRAMES.mounted : HERO_MODEL_FRAMES.horse) : HERO_MODEL_FRAMES.foot;
}

export function getEntityModelFrame(entity) {
  const boss = BOSS_MODEL_FRAMES[entity.kind];
  if (boss) return boss;
  const creature = CREATURE_CATALOG[entity.kind];
  if (!creature) return DEFAULT_FRAME;
  return { span: creature.span * (entity.isElite ? 1.08 : 1), cols: 54, rows: 60, tagZ: entity.kind === 'thorn_deer' ? 50 : 44 };
}
