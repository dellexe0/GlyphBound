const TAU = Math.PI * 2;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const wrap = p => ((p % 1) + 1) % 1;

// Phase offsets are touchdown times, not four independent sine waves. A walk
// has four beats, a trot diagonal pairs, a canter three beats, a gallop four
// closely spaced contacts followed by suspension. The near foreleg leads.
const GAITS = [
  { duty: .70, stride: 30, lift: 4.2, offsets: [0, .5, .75, .25] },
  { duty: .44, stride: 62, lift: 5.8, offsets: [0, .5, .5, 0] },
  { duty: .34, stride: 76, lift: 7.3, offsets: [-.17, 0, -.36, -.17] },
  { duty: .28, stride: 94, lift: 8.7, offsets: [-.14, 0, -.52, -.38] }
];

export function horseGaitSpec(activity = 0, gallop = 0) {
  activity = clamp(activity, 0, 1); gallop = clamp(gallop, 0, 1);
  const trot = smooth((activity - .37) / .34);
  const canter = smooth((gallop - .06) / .53);
  const run = smooth((gallop - .58) / .42);
  const weights = [(1 - trot) * (1 - canter), trot * (1 - canter), canter * (1 - run), canter * run];
  // A settled slow walk still takes a full step. Fade only the final start/stop
  // interval, otherwise shortening stride with speed makes walking shuffle fast.
  const motion = smooth(activity / .20);
  const sum = key => GAITS.reduce((v, g, i) => v + g[key] * weights[i], 0);
  // Blend unwrapped neighbouring offsets; this avoids a half-cycle snap when a
  // lead crosses the 0/1 seam during acceleration. All four feet share one clock.
  const offsets = [0, 1, 2, 3].map(leg => {
    const walk = GAITS[0].offsets[leg], trotting = GAITS[1].offsets[leg];
    let slow = lerp(walk, trotting, trot);
    let fast = lerp(GAITS[2].offsets[leg], GAITS[3].offsets[leg], run);
    fast += Math.round(slow - fast);
    return lerp(slow, fast, canter);
  });
  return { weights, motion, duty: sum('duty'), stride: sum('stride') * motion,
    lift: sum('lift') * motion, offsets };
}

// VisualMotion uses this same length to advance phase from real displacement.
// During stance dx/dphase is exactly -stride, so a planted hoof does not skate
// forward with the body. The floor only matters while a stopped pose settles.
export const getHorseStride = (activity, gallop) => Math.max(8, horseGaitSpec(activity, gallop).stride);

export function sampleHorseFoot(phase, duty, stride, lift) {
  const p = wrap(phase), reach = stride * duty * .5;
  if (p < duty) return { x: reach - stride * p, lift: 0, swing: 0, contact: true, phase: p };
  const t = (p - duty) / (1 - duty), s = t * t * (3 - 2 * t);
  // Hermite endpoints match the constant stance velocity at both joins.
  const tangent = -stride * (1 - duty);
  const x = lerp(-reach, reach, s) + (2 * t ** 3 - 3 * t * t + t) * tangent;
  return { x, lift: Math.sin(Math.PI * t) ** 2 * lift,
    swing: Math.sin(Math.PI * t), contact: false, phase: p };
}

export function transformHorseBody(x, z, pose) {
  const c = Math.cos(pose.pitch), s = Math.sin(pose.pitch), dz = z - 26.2;
  return [x * c - dz * s, 26.2 + x * s + dz * c + pose.bodyBob];
}

function lowerJoint(root, target, upper, lower, bend) {
  const dx = target.x - root.x, dz = target.z - root.z;
  const d = Math.max(.001, Math.hypot(dx, dz));
  const along = (upper * upper - lower * lower + d * d) / (2 * d);
  const away = Math.sqrt(Math.max(0, upper * upper - along * along));
  return { x: root.x + dx / d * along - dz / d * away * bend,
    z: root.z + dz / d * along + dx / d * away * bend };
}

export function sampleHorseGait(gaitPhase = 0, { activity = 0, gallop = 0, elapsed = 0, turnLean = 0 } = {}) {
  const spec = horseGaitSpec(activity, gallop), p = gaitPhase / TAU;
  const [walk, trot, canter, run] = spec.weights, m = spec.motion;
  const breath = Math.sin(elapsed * 2.4) * .16;
  const pose = {
    bodyBob: breath * (1 - m * .7) + m * (-.26 * Math.cos(gaitPhase * 2) * walk
      + .63 * Math.cos(gaitPhase * 2 + .12) * trot
      + .92 * Math.cos(gaitPhase + .8) * canter + 1.12 * Math.cos(gaitPhase + .5) * run),
    pitch: m * (.009 * Math.sin(gaitPhase) * walk + .012 * Math.sin(gaitPhase * 2 - .3) * trot
      + .030 * Math.sin(gaitPhase + .6) * canter + .043 * Math.sin(gaitPhase + .6) * run),
    roll: clamp(turnLean, -1, 1) * m * .018 + Math.sin(gaitPhase) * m * .007 * walk,
    headNod: m * (.85 * Math.sin(gaitPhase + .4) * walk + .26 * Math.sin(gaitPhase * 2 - .7) * trot
      + .72 * Math.sin(gaitPhase - .9) * canter + .90 * Math.sin(gaitPhase - .9) * run),
    neckReach: m * (.3 * walk + .45 * trot + 1.25 * canter + 1.8 * run),
    maneFlow: Math.sin(elapsed * 2.3 - gaitPhase) * (.15 + m * .42),
    tailFlow: Math.sin(elapsed * 1.3 - gaitPhase - .8) * (.55 + m * 1.05) - clamp(turnLean, -1, 1) * m,
    spec, legs: []
  };
  for (let i = 0; i < 4; i++) {
    const rear = i < 2, side = i % 2 ? 1 : -1;
    const x = rear ? -13 : 11.8, y = side * (rear ? 4.4 : 4.1);
    const foot = sampleHorseFoot(p + spec.offsets[i], spec.duty, spec.stride, spec.lift);
    const hoof = { x: x + (rear ? 1.9 : .8) + foot.x, y, z: 1.05 + foot.lift };
    const fetlock = { x: hoof.x - (rear ? .9 : .8), y, z: 4.4 + foot.lift };
    const [rootX, rootZ] = transformHorseBody(x, 26.4, pose);
    const root = { x: rootX, y: y + pose.roll * 18, z: rootZ };
    const [topX, topZ] = transformHorseBody(x + (rear ? 3.8 : -3.0) + foot.x * .60,
      rear ? 20.1 : 20.0, pose);
    const top = { x: topX, y: y + pose.roll * 12, z: topZ };
    const upperLength = rear ? 9.2 : 8.8, lowerLength = rear ? 8.2 : 8.0;
    // Let the muscular upper joint yield when the leg reaches far underneath.
    // The two long lower bones retain their length and their anatomical bend.
    const distance = Math.hypot(fetlock.x - top.x, fetlock.z - top.z);
    const reach = upperLength + lowerLength - .12;
    if (distance > reach) {
      const adjust = 1 - reach / distance;
      top.x += (fetlock.x - top.x) * adjust; top.z += (fetlock.z - top.z) * adjust;
    }
    const joint = { ...lowerJoint(top, fetlock, upperLength, lowerLength, rear ? -1 : 1), y };
    pose.legs.push({ rear, side, root, top, joint, fetlock, hoof, foot });
  }
  return pose;
}
