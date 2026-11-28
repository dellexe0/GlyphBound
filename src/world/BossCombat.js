// World boss identities stay stable for saves; combat profiles are deliberately
// separate from ordinary encounter scaling and from the presentation models.
export const BOSS_COMBAT_PROFILES = Object.freeze({
  warden_boss: { hp: 1680, damage: 58, armor: 62, speed: 74, windup: .88, specialWindup: 1.2, cooldown: 5.4, range: 235, leash: 390, recovery: 1.3, combo: true, label: 'OATHBREAKER CLEAVE' },
  dragon: { hp: 3400, damage: 76, armor: 82, speed: 72, windup: 1.02, specialWindup: 1.35, cooldown: 5.2, range: 310, leash: 430, recovery: 1.5, label: 'ASHEN CATACLYSM' },
  spider_boss: { hp: 4050, damage: 78, armor: 65, speed: 91, windup: .8, specialWindup: 1.12, cooldown: 4.9, range: 280, leash: 410, recovery: 1.1, combo: true, label: 'WIDOW’S EXECUTION' },
  lich_boss: { hp: 3650, damage: 72, armor: 64, speed: 73, windup: .94, specialWindup: 1.22, cooldown: 4.9, range: 300, leash: 410, recovery: 1.35, label: 'SEPULCHRAL EDICT' },
  golem_boss: { hp: 6300, damage: 108, armor: 106, speed: 66, windup: 1.08, specialWindup: 1.4, cooldown: 5.8, range: 285, leash: 420, recovery: 1.65, label: 'WORLD-SHATTERING SLAM' },
  hydra_boss: { hp: 5150, damage: 88, armor: 76, speed: 80, windup: .91, specialWindup: 1.22, cooldown: 5.0, range: 300, leash: 420, recovery: 1.3, combo: true, label: 'THREEFOLD DELUGE' },
  reaper_boss: { hp: 7900, damage: 118, armor: 88, speed: 87, windup: .85, specialWindup: 1.18, cooldown: 4.7, range: 310, leash: 440, recovery: 1.2, combo: true, label: 'SOLAR REQUIEM' },
  behemoth_boss: { hp: 11200, damage: 136, armor: 112, speed: 82, windup: 1.0, specialWindup: 1.45, cooldown: 5.5, range: 330, leash: 450, recovery: 1.6, label: 'CROWN OF FALLING STARS' },
  archivist: { hp: 1250, damage: 46, armor: 42, speed: 64, windup: .96, specialWindup: 1.24, cooldown: 5.0, range: 310, leash: 470, recovery: 1.4, label: 'THE FINAL SENTENCE' }
});

export function getBossCombatProfile(enemy) {
  const archivist = enemy.visualVariant === 'archivist' || String(enemy.id || '').startsWith('archive_');
  return BOSS_COMBAT_PROFILES[archivist ? 'archivist' : enemy.kind] || BOSS_COMBAT_PROFILES.warden_boss;
}

export function configureBoss(enemy, { archiveLevel = null } = {}) {
  const p = getBossCombatProfile(enemy);
  const level = archiveLevel === null ? 0 : Math.max(1, archiveLevel);
  enemy.maxHp = enemy.hp = p.hp + (level ? level * 90 : 0);
  enemy.dmg = enemy.baseDmg = p.damage + (level ? Math.round(level * 2.2) : 0);
  enemy.armor = enemy.baseArmor = p.armor + (level ? Math.round(level * 1.4) : 0);
  enemy.speed = enemy.baseSpeed = p.speed;
  enemy.windupMax = p.windup;
  enemy.aggroRange = enemy.kind === 'warden_boss' ? 175 : 240;
  enemy.specialCooldown = 2.6;
  enemy.bossPhase = 1;
  enemy.attackPattern = 0;
  enemy.bossCastCount = 0;
  enemy.comboRemaining = 0;
  enemy.engaged = false;
  enemy.disengageTimer = 0;
  enemy.stunImmuneTimer = 0;
  return enemy;
}

// Always derive buffs from the unmodified baseline: no stacking after healing,
// reloads, stagger, or a wipe. Bleeding and thorns use the same phase transition.
export function advanceBossPhase(enemy) {
  if (!enemy.isBoss || !enemy.alive || enemy.hp <= 0) return false;
  const ratio = enemy.hp / enemy.maxHp;
  const next = ratio <= .22 ? 3 : ratio <= .5 ? 2 : 1;
  if (next <= (enemy.bossPhase || 1)) return false;
  enemy.baseSpeed ??= enemy.speed;
  enemy.baseDmg ??= enemy.dmg;
  enemy.baseArmor ??= enemy.armor;
  enemy.bossPhase = next;
  enemy.enraged = true;
  enemy.speed = Math.round(enemy.baseSpeed * (next === 3 ? 1.38 : 1.24));
  enemy.dmg = Math.round(enemy.baseDmg * (next === 3 ? 1.48 : 1.25));
  enemy.specialCooldown = Math.min(enemy.specialCooldown ?? 1, .8);
  return true;
}

export function bossSpecialCooldown(enemy) {
  return getBossCombatProfile(enemy).cooldown * ((enemy.bossPhase || 1) === 3 ? .68 : enemy.enraged ? .82 : 1);
}

export function bossAttackWindup(enemy, special, combo = false) {
  const p = getBossCombatProfile(enemy);
  // Enrage changes pressure and patterns, never removes the dodge cue.
  return special ? p.specialWindup : Math.max(.58, p.windup * (combo ? .72 : 1));
}

export function createBossSpecialEffects(enemy, target) {
  const effects = [], phase = enemy.bossPhase || (enemy.enraged ? 2 : 1);
  const angle = Math.atan2(target.y - enemy.y, target.x - enemy.x);
  const alternate = (enemy.attackPattern || 0) % 2;
  const archive = enemy.visualVariant === 'archivist' || String(enemy.id || '').startsWith('archive_');
  const color = archive ? [.48, .85, 1] : ({ warden_boss: [1, .66, .24], dragon: [1, .3, .08], spider_boss: [.56, 1, .48], lich_boss: [.56, .72, 1], golem_boss: [1, .62, .22], hydra_boss: [.25, 1, .76], reaper_boss: [1, .8, .28], behemoth_boss: [.6, .86, 1] }[enemy.kind] || [1, .6, .3]);
  const ring = (x, y, radius, mult = 1.25, delay = 0, life = .68, glyph = '✦') => effects.push({
    kind: 'ring', owner: enemy, x, y, maxRadius: radius, warningRadius: radius,
    dmg: Math.round(enemy.dmg * mult), ch: glyph, r: color[0], g: color[1], b: color[2],
    age: 0, life, delay, hitPlayer: false
  });
  const bolt = (a, speed = 240, mult = 1.0, radius = 14, delay = 0, ox = 0, oy = 0, glyph = '✧') => effects.push({
    kind: 'bolt', owner: enemy, x: enemy.x + ox, y: enemy.y + oy,
    vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, radius,
    dmg: Math.round(enemy.dmg * mult), ch: glyph, r: color[0], g: color[1], b: color[2],
    age: 0, life: 1.55, delay, hitPlayer: false
  });
  const fan = (count, spread, a = angle, speed = 245, delay = 0, mult = 1.05) => {
    for (let i = 0; i < count; i++) bolt(a + (i - (count - 1) / 2) * spread, speed, mult, 14, delay);
  };
  const stars = (count, rotation = angle, speed = 220, delay = 0) => {
    for (let i = 0; i < count; i++) bolt(rotation + i * Math.PI * 2 / count, speed, 1.05, 13, delay);
  };
  const mark = (radius = 66, mult = 1.35, delay = .95, x = target.x, y = target.y) => ring(x, y, radius, mult, delay, .5, '◇');

  if (archive) {
    if (!alternate) {
      ring(enemy.x, enemy.y, 122, 1.22, 0, .82, '∴');
      stars(6 + (phase - 1) * 2, angle + .25, 190);
      if (phase > 1) mark(66, 1.4, 1.05);
    } else {
      for (let i = -1; i <= 1; i++) mark(48, 1.3, .9 + (i + 1) * .22,
        target.x - Math.sin(angle) * i * 82, target.y + Math.cos(angle) * i * 82);
      fan(3 + phase * 2, .24, angle, 205);
    }
  } else if (enemy.kind === 'warden_boss') {
    if (!alternate) {
      ring(enemy.x, enemy.y, 108, 1.4, 0, .62, '/');
      if (phase > 1) ring(enemy.x, enemy.y, 147, 1.2, .78, .76, '╳');
      if (phase === 3) fan(3, .48, angle, 260, .28, 1.1);
    } else {
      mark(74, 1.55, .9);
      fan(3 + (phase - 1) * 2, .31, angle, 250, 0, 1.15);
    }
  } else if (enemy.kind === 'dragon') {
    if (!alternate) {
      fan(5 + (phase - 1) * 2, .19, angle, 280, 0, 1.25);
      if (phase > 1) fan(5, .22, angle + .11, 245, .62, 1.05);
      if (phase === 3) mark(82, 1.5, 1.25);
    } else {
      for (let i = 0; i < phase + 1; i++) mark(70, 1.45, .85 + i * .3,
        target.x + Math.cos(angle + Math.PI * .5) * (i - phase / 2) * 100,
        target.y + Math.sin(angle + Math.PI * .5) * (i - phase / 2) * 100);
      fan(3, .35, angle, 230);
    }
  } else if (enemy.kind === 'spider_boss') {
    if (!alternate) {
      fan(3 + (phase - 1) * 2, .25, angle, 265, 0, 1.12);
      if (phase > 1) fan(3, .32, angle + .16, 235, .62);
    } else {
      mark(68, 1.4, .82);
      fan(3 + phase * 2, .32, angle, 220);
      if (phase === 3) ring(enemy.x, enemy.y, 112, 1.2, .8, .7, '×');
    }
  } else if (enemy.kind === 'lich_boss') {
    if (!alternate) {
      ring(enemy.x, enemy.y, 150, 1.3, 0, .88, '+');
      stars(8 + (phase - 1) * 2, angle + .15, 210);
      if (phase > 1) stars(6, angle + .45, 195, .78);
    } else {
      for (let i = 0; i < phase + 1; i++) mark(56, 1.4, .9 + i * .32,
        target.x + Math.cos(angle) * i * 64, target.y + Math.sin(angle) * i * 64);
      fan(3, .4, angle, 245);
    }
  } else if (enemy.kind === 'golem_boss') {
    if (!alternate) {
      ring(enemy.x, enemy.y, 135, 1.5, 0, .8, '⌁');
      fan(3 + (phase - 1) * 2, .38, angle, 235, 0, 1.2);
      if (phase > 1) ring(enemy.x, enemy.y, 186, 1.3, .85, .95, '^');
    } else {
      mark(83, 1.65, 1.0);
      fan(3 + (phase - 1) * 2, .3, angle, 270);
      if (phase === 3) mark(110, 1.35, 1.7);
    }
  } else if (enemy.kind === 'hydra_boss') {
    if (!alternate) {
      ring(enemy.x, enemy.y, 126, 1.3, 0, .82, '≈');
      fan(3 + (phase - 1) * 2, .26, angle, 255, 0, 1.15);
      if (phase > 1) fan(3, .34, angle + .17, 230, .7);
    } else {
      for (const side of [-1, 0, 1]) {
        const a = angle + side * .38;
        bolt(a, 245, 1.25, 17, Math.abs(side) * .25, -Math.sin(angle) * side * 18, Math.cos(angle) * side * 18, '◈');
      }
      mark(76, 1.4, 1.0);
      if (phase > 1) stars(6 + phase * 2, angle + .35, 200, .5);
    }
  } else if (enemy.kind === 'reaper_boss') {
    if (!alternate) {
      ring(enemy.x, enemy.y, 142, 1.38, 0, .82, '✦');
      stars(phase > 1 ? 6 : 4, angle, 290);
      if (phase > 1) stars(6, angle + Math.PI / 6, 245, .75);
    } else {
      mark(74, 1.55, .85);
      fan(5 + (phase - 1) * 2, .28, angle, 270);
      if (phase === 3) mark(105, 1.35, 1.6);
    }
  } else if (enemy.kind === 'behemoth_boss') {
    if (!alternate) {
      ring(enemy.x, enemy.y, 166, 1.45, 0, .94, '✦');
      stars(10 + (phase - 1) * 2, angle + .13, 240);
      if (phase > 1) ring(enemy.x, enemy.y, 218, 1.25, .95, 1.05, '◈');
      if (phase === 3) stars(10, angle + .4, 215, 1.25);
    } else {
      for (let i = 0; i < phase + 2; i++) {
        const a = i * Math.PI * 2 / (phase + 2);
        mark(61, 1.5, .95 + i * .16, target.x + Math.cos(a) * 70, target.y + Math.sin(a) * 70);
      }
      stars(8, angle, 225);
    }
  }
  return effects;
}

export function distanceToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - ax - dx * t, py - ay - dy * t);
}
