// Shared anatomical helpers for the knight's procedural animation rig.
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const finite = (v, fallback) => Number.isFinite(v) ? v : fallback;
const vector = (source, fallback, limits) => fallback.map((v, i) =>
  clamp(finite(source?.[i], v), limits[i][0], limits[i][1]));

export function normalizeHeroPose(source, mounted = false) {
  if (!source || typeof source !== 'object') return null;
  return {
    root: vector(source.root, [0, 0, 0], mounted ? [[-1.1, 1.1], [-.8, .8], [-.8, .2]] : [[-2.5, 2.5], [-2.5, 2.5], [-5, .2]]),
    torso: vector(source.torso, [0, 0, 0], [[-.6, .6], [-.18, .18], [-.15, .15]]),
    head: vector(source.head, [0, 0, 0], [[-.7, .7], [-.4, .4], [-.25, .25]]),
    leftHand: vector(source.leftHand, [4, -7.2, -8.5], [[-11, 12], [-12, 10], [-12, 9]]),
    rightHand: vector(source.rightHand, [7.0067, 6.5422, -8.2], [[-11, 12], [-10, 12], [-12, 9]]),
    sword: vector(source.sword, [mounted ? 1.2 : .8, mounted ? -.327 : -.168, 0], [[-Math.PI * 4, Math.PI * 4], [-1.5, 1.5], [-Math.PI, Math.PI]]),
    leftFoot: mounted ? [0, 0, 0] : vector(source.leftFoot, [0, 0, 0], [[-4, 4], [-2, 2], [0, 4]]),
    rightFoot: mounted ? [0, 0, 0] : vector(source.rightFoot, [0, 0, 0], [[-4, 4], [-2, 2], [0, 4]]),
    grip: clamp(finite(source.grip, 0), 0, 1),
    cape: clamp(finite(source.cape, 0), -2.5, 2.5)
  };
}

// Exact two-bone IK with a stable anatomical bend plane. Unreachable targets
// are clamped without scaling the bones or stretching a wrist away from its arm.
export function solveHeroLimb(start, target, upperLength, lowerLength, pole) {
  const delta = target.map((v, i) => v - start[i]);
  const distance = Math.hypot(...delta);
  const direction = distance > 1e-8 ? delta.map(v => v / distance) : [0, 0, -1];
  const reach = clamp(distance, Math.abs(upperLength - lowerLength) + 1e-5, upperLength + lowerLength - 1e-5);
  const end = start.map((v, i) => v + direction[i] * reach);
  let bend = pole.map((v, i) => v - start[i]);
  const dot = bend.reduce((sum, v, i) => sum + v * direction[i], 0);
  bend = bend.map((v, i) => v - direction[i] * dot);
  let length = Math.hypot(...bend);
  if (length < 1e-6) {
    const axis = Math.abs(direction[2]) < .9 ? [0, 0, 1] : [0, 1, 0];
    const projection = axis.reduce((sum, v, i) => sum + v * direction[i], 0);
    bend = axis.map((v, i) => v - direction[i] * projection);
    length = Math.hypot(...bend);
  }
  const along = (upperLength ** 2 - lowerLength ** 2 + reach ** 2) / (2 * reach);
  const rise = Math.sqrt(Math.max(0, upperLength ** 2 - along ** 2));
  const joint = start.map((v, i) => v + direction[i] * along + bend[i] / length * rise);
  return { start: start.slice(), joint, end };
}

// Both hands share one physical hilt. Project the requested sword hand into
// the intersection of the two arms' reachable volumes before solving either
// chain, so a strong two-handed cut cannot leave the supporting hand behind.
export function constrainHeroGrip(rightShoulder, leftShoulder, requested, direction, grip) {
  const right = requested.slice();
  const leftReachCenter = leftShoulder.map((v, i) => v + direction[i] * 3.15);
  const radius = 11.75; // A small margin inside the 6.2 + 5.7 bone lengths.
  for (let pass = 0; pass < 8; pass++) for (const center of [leftReachCenter, rightShoulder]) {
    const delta = right.map((v, i) => v - center[i]), distance = Math.hypot(...delta);
    if (distance > radius) for (let i = 0; i < 3; i++) right[i] = center[i] + delta[i] * radius / distance;
  }
  const amount = grip * grip * (3 - 2 * grip);
  return requested.map((v, i) => v + (right[i] - v) * amount);
}

export function rotateHeroPoint(point, angles, pivot = [0, 0, 0]) {
  let [x, y, z] = point.map((v, i) => v - pivot[i]);
  const [yaw, pitch, roll] = angles;
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  [x, z] = [x * cp + z * sp, z * cp - x * sp];
  const cr = Math.cos(roll), sr = Math.sin(roll);
  [y, z] = [y * cr + z * sr, z * cr - y * sr];
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  return [pivot[0] + x * cy - y * sy, pivot[1] + x * sy + y * cy, pivot[2] + z];
}
