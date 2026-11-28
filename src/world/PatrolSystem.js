const TAU = Math.PI * 2;

export function canPatrolStand(engine, x, y, radius = 9) {
  const map = engine.worldMap;
  if (map.isWater(x, y) || map.isCliffBlocked(x, y)) return false;
  if (map.isWater(x + radius, y) || map.isWater(x - radius, y)
    || map.isWater(x, y + radius) || map.isWater(x, y - radius)) return false;
  return !(engine.colliders || []).some(c => Math.hypot(c.x - x, c.y - y) < c.r + radius);
}

export function findPatrolPosition(engine, x, y) {
  if (canPatrolStand(engine, x, y)) return { x, y };
  for (let r = 14; r <= 180; r += 14) for (let i = 0; i < 16; i++) {
    const angle = i / 16 * TAU, nx = x + Math.cos(angle) * r, ny = y + Math.sin(angle) * r;
    if (canPatrolStand(engine, nx, ny)) return { x: nx, y: ny };
  }
  return { ...engine.worldMap.spawnPos };
}

export function createAdventurer(engine, data, index) {
  const p = findPatrolPosition(engine, data.x, data.y);
  return { ...data, ...p, id: `patrol_${index}`, homeX: p.x, homeY: p.y,
    dirX: 1, dirY: 0, moving: false, phase: index * 1.7, slashTimer: 0,
    maxHp: 170 + data.lv * 30, hp: 170 + data.lv * 30, armor: 16 + data.lv * 3,
    damage: 15 + data.lv * 3.8, state: 'patrol', targetId: null,
    attackCooldown: 0, windup: 0, respawnTimer: 0, hitFlash: 0, patrolIndex: index % 4,
    leash: data.patrolRadius || 420 };
}

export function movePatrol(engine, actor, tx, ty, distance) {
  const dx = tx - actor.x, dy = ty - actor.y, d = Math.hypot(dx, dy);
  if (d < 1 || distance <= 0) { actor.moving = false; return false; }
  const angle = Math.atan2(dy, dx), step = Math.min(distance, d);
  // Test a short fan so patrols can skirt trunks without crossing water or rocks.
  for (const offset of [0, .55, -.55, 1.05, -1.05, 1.5, -1.5]) {
    const vx = Math.cos(angle + offset), vy = Math.sin(angle + offset);
    const nx = actor.x + vx * step, ny = actor.y + vy * step;
    if (!canPatrolStand(engine, nx, ny)) continue;
    actor.x = nx; actor.y = ny; actor.dirX = vx; actor.dirY = vy;
    actor.moving = true; return true;
  }
  actor.moving = false; return false;
}

export function damageAdventurer(engine, actor, rawDamage) {
  if (!actor || actor.hp <= 0 || engine.coopGuest) return 0;
  const damage = Math.max(1, Math.round(rawDamage * 100 / (100 + actor.armor)));
  actor.hp = Math.max(0, actor.hp - damage); actor.hitFlash = .18;
  if (!actor.hp) {
    actor.state = 'downed'; actor.targetId = null; actor.windup = actor.slashTimer = 0;
    actor.moving = false; actor.respawnTimer = 40;
  }
  return damage;
}

export function updateAdventurers(engine, dt, elapsed, out) {
  if (engine.coopGuest || dt <= 0) return;
  for (const a of engine.adventurers) {
    a.slashTimer = Math.max(0, a.slashTimer - dt);
    a.attackCooldown = Math.max(0, a.attackCooldown - dt);
    a.hitFlash = Math.max(0, a.hitFlash - dt);
    if (a.hp <= 0) {
      a.respawnTimer -= dt;
      const camera = engine.renderCamera;
      const visible = camera && Math.abs(camera.x - a.homeX) < camera.vw / camera.zoom / 2 + 100
        && Math.abs(camera.y - a.homeY) < camera.vh / camera.zoom / 1.24 + 160;
      const peerNearby = engine.remotePlayers.some(p => p.scene === (engine.sceneId || 'surface') && Math.hypot(p.x - a.homeX, p.y - a.homeY) < 500);
      if (a.respawnTimer <= 0 && !visible && !peerNearby && Math.hypot(engine.x - a.homeX, engine.y - a.homeY) > 500) {
        Object.assign(a, findPatrolPosition(engine, a.homeX, a.homeY));
        a.hp = a.maxHp; a.state = 'return';
      }
      continue;
    }
    // Distant patrols sleep; a large world does not imply simulating every fight.
    if (Math.hypot(engine.x - a.x, engine.y - a.y) > 1100
      && !engine.remotePlayers.some(p => p.scene === (engine.sceneId || 'surface') && Math.hypot(p.x - a.x, p.y - a.y) < 1100)) {
      a.moving = false; continue;
    }
    let target = engine.enemies.find(e => e.id === a.targetId && e.alive && !e.isBoss
      && Math.hypot(e.x - a.homeX, e.y - a.homeY) < a.leash);
    if (!target && Math.hypot(a.x - a.homeX, a.y - a.homeY) < a.leash) {
      let nearest = 255;
      for (const e of engine.enemies) {
        if (!e.alive || e.isBoss || Math.hypot(e.x - a.homeX, e.y - a.homeY) > a.leash) continue;
        const d = Math.hypot(e.x - a.x, e.y - a.y);
        if (d < nearest) { target = e; nearest = d; }
      }
      a.targetId = target?.id || null;
    }
    if (target) {
      const dx = target.x - a.x, dy = target.y - a.y, dist = Math.hypot(dx, dy);
      a.dirX = dx / Math.max(1, dist); a.dirY = dy / Math.max(1, dist);
      const range = a.mounted ? 48 : 39;
      if (a.windup > 0) {
        a.state = 'windup'; a.moving = false; a.windup = Math.max(0, a.windup - dt);
        if (!a.windup) {
          a.slashTimer = .25; a.attackCooldown = 1.05; a.state = 'strike';
          if (dist <= range + 16) {
            const damage = Math.max(2, Math.round(a.damage * 100 / (100 + target.armor)));
            target.hp = Math.max(0, target.hp - damage); target.hitFlash = .14;
            target.aggroPatrolId = a.id;
            engine._spawnParticles(target.x, target.y - 9, 4, '✧', 8, .46, .88, 1, 55);
            if (target.hp <= 0) {
              const reward = engine._defeatEnemy(target, { npc: true });
              out.xpGained += reward.xp;
              if (reward.msg) out.messages.push(reward.msg);
            }
          }
        }
      } else if (dist > range) {
        a.state = 'pursue'; movePatrol(engine, a, target.x, target.y, (a.mounted ? 87 : 66) * dt);
      } else {
        a.state = 'guard'; a.moving = false;
        if (!a.attackCooldown) a.windup = .3;
      }
      continue;
    }
    a.targetId = null; a.windup = 0;
    a.hp = Math.min(a.maxHp, a.hp + dt * 3.5);
    const away = Math.hypot(a.x - a.homeX, a.y - a.homeY);
    const angle = a.phase + a.patrolIndex * Math.PI * .5;
    const radius = 65 + (a.mounted ? 35 : 0);
    const tx = a.homeX + Math.cos(angle) * radius, ty = a.homeY + Math.sin(angle) * radius * .65;
    a.state = away > 160 ? 'return' : 'patrol';
    if (Math.hypot(a.x - tx, a.y - ty) < 12) a.patrolIndex = (a.patrolIndex + 1) % 4;
    movePatrol(engine, a, tx, ty, (a.mounted ? 56 : 42) * dt);
  }
}
