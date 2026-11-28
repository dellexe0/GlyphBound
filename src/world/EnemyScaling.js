const finiteLevel = value => Math.max(1, Math.min(1000, Math.floor(Number(value) || 1)));

export function rememberEnemyBaseline(enemy, anchorLevel = 1) {
  if (!enemy._scalingBase) Object.defineProperty(enemy, '_scalingBase', {
    configurable: true, value: Object.freeze({
      anchorLevel: finiteLevel(anchorLevel), level: enemy.lv, hp: enemy.maxHp,
      damage: enemy.baseDmg ?? enemy.dmg, armor: enemy.baseArmor ?? enemy.armor,
      speed: enemy.baseSpeed ?? enemy.speed, xp: enemy.xpReward
    })
  });
  return enemy._scalingBase;
}

export function scaleEnemyToLevel(enemy, heroLevel, { anchorLevel = 1, defer = false } = {}) {
  const base = rememberEnemyBaseline(enemy, anchorLevel);
  const target = finiteLevel(heroLevel);
  if (target <= (enemy.scaledForLevel || base.anchorLevel)) return false;
  // Do not move the goalposts during an ongoing fight or revive a corpse.
  if (defer || !enemy.alive || enemy.hp < enemy.maxHp - .01 || enemy.engaged || enemy.windup > 0 || enemy.strikeTimer > 0) {
    enemy.pendingScaleLevel = Math.max(enemy.pendingScaleLevel || 1, target);
    return false;
  }
  const gain = Math.max(0, target - base.anchorLevel);
  enemy.lv = base.level + gain;
  enemy.maxHp = Math.round(base.hp * (1 + gain * .095 + Math.pow(gain, 1.12) * .007));
  enemy.hp = enemy.maxHp;
  enemy.baseDmg = Math.round(base.damage * (1 + gain * .055));
  enemy.baseArmor = enemy.armor = Math.round(base.armor + gain * 3);
  enemy.baseSpeed = base.speed * (1 + Math.min(.16, gain * .004));
  const phase = enemy.isBoss ? enemy.bossPhase || 1 : 1;
  enemy.dmg = Math.round(enemy.baseDmg * (phase === 3 ? 1.48 : phase === 2 ? 1.25 : 1));
  enemy.speed = phase === 1 ? enemy.baseSpeed : Math.round(enemy.baseSpeed * (phase === 3 ? 1.38 : 1.24));
  enemy.xpReward = Math.round(base.xp * (1 + gain * .065));
  enemy.scaledForLevel = target;
  enemy.pendingScaleLevel = 0;
  return true;
}

export function scaleWorldEnemies(world, { force = false } = {}) {
  if (world.coopGuest) return 0;
  const peers = (world.remotePlayers || []).filter(p => p.scene === (world.sceneId || 'surface'));
  const level = Math.max(finiteLevel(world.build.level), ...peers.map(p => finiteLevel(p.lv ?? p.level)));
  let changed = 0;
  for (const enemy of world.enemies) {
    const anchorLevel = world.sceneId === 'archive' ? enemy.scalingAnchorLevel || level : 1;
    if (world.sceneId === 'archive') enemy.scalingAnchorLevel ??= level;
    rememberEnemyBaseline(enemy, anchorLevel);
    const close = !force && enemy.alive && Math.hypot(enemy.x - world.x, enemy.y - world.y) < 320;
    if (scaleEnemyToLevel(enemy, Math.max(level, enemy.pendingScaleLevel || 1), { anchorLevel, defer: close })) changed++;
  }
  return changed;
}
