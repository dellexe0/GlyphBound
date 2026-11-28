import { getHorseStride } from '../entities/HorseGait.js';

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const angleDelta = (a, b) => Math.atan2(Math.sin(b - a), Math.cos(b - a));
const damp = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));

// Presentation state stays separate from authoritative physics and network state.
// Sampling a reflection and its actor at the same time never advances animation twice.
export class VisualMotion {
  constructor() { this.actors = new WeakMap(); }
  sample(actor, elapsed, { x = actor.x, y = actor.y, moving = actor.moving, yaw = Math.atan2(actor.dirY ?? 0, actor.dirX ?? 1), mounted = actor.mounted, referenceSpeed = 90, gallopBlend = actor.gallopBlend ?? 0 } = {}) {
    let s = this.actors.get(actor);
    if (!s) {
      s = { time: elapsed, x, y, yaw, visualMove: moving ? .15 : 0, turnLean: 0,
        visualGaitPhase: Number(actor.phase) || 0, visualWindup: 0, visualStrike: 0, visualSpecial: 0, visualAttackProgress: 1 };
      this.actors.set(actor, s);
    }
    const elapsedDelta = elapsed - s.time;
    if (elapsedDelta > 0) {
      const dt = Math.min(elapsedDelta, .1), distance = Math.hypot(x - s.x, y - s.y);
      const teleport = distance > Math.max(100, referenceSpeed * elapsedDelta * 4) || elapsedDelta > .8;
      if (teleport) { s.yaw = yaw; s.visualMove = 0; s.turnLean = 0; }
      const speed = teleport ? 0 : Math.min(referenceSpeed * 2.5, distance / elapsedDelta);
      const targetMove = moving ? clamp(speed / Math.max(1, referenceSpeed), mounted ? .16 : .38, 1) : 0;
      s.visualMove = damp(s.visualMove, targetMove, moving ? 9 : 12, dt);
      const turn = angleDelta(s.yaw, yaw);
      s.turnLean = damp(s.turnLean, clamp(turn * 2, -1, 1) * s.visualMove, 8, dt);
      s.yaw += turn * (1 - Math.exp(-14 * dt));
      // Use travelled distance rather than wall time. The small carried cadence
      // keeps interpolated network actors from freezing between snapshots.
      const stride = mounted ? getHorseStride(s.visualMove, gallopBlend) : actor.isBoss ? 52 : 48;
      const travel = teleport ? 0 : Math.max(distance, dt * referenceSpeed * s.visualMove * .28);
      s.visualGaitPhase += Math.min(travel, referenceSpeed * dt * 2.5) / stride * Math.PI * 2;
      const winding = actor.windup > 0 || String(actor.animState || '').includes('windup');
      const striking = actor.animState === 'strike' || actor.animState === 'special';
      s.visualWindup = damp(s.visualWindup, winding ? 1 : 0, winding ? 12 : 17, dt);
      s.visualStrike = damp(s.visualStrike, striking ? 1 : 0, striking ? 28 : 9, dt);
      s.visualSpecial = damp(s.visualSpecial, actor.animState === 'special' || actor.specialWindup ? 1 : 0, 10, dt);
      if (winding) s.visualAttackProgress = 0;
      else if (striking) s.visualAttackProgress = clamp(1 - (actor.strikeTimer || 0) / .44, 0, 1);
      else if (s.visualStrike > .002) s.visualAttackProgress = damp(s.visualAttackProgress, 1, 18, dt);
      else s.visualAttackProgress = 1;
      Object.assign(s, { time: elapsed, x, y });
    }
    return { visualYaw: s.yaw, visualMove: s.visualMove, visualGaitPhase: s.visualGaitPhase,
      turnLean: s.turnLean, visualWindup: s.visualWindup, visualStrike: s.visualStrike,
      visualSpecial: s.visualSpecial, visualAttackProgress: s.visualAttackProgress };
  }
}
