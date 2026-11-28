import { Ascii3DBuffer, CHARACTER_SURFACE_MATERIALS, TILT_Y, rotZ, clamp, lerp } from '../engine/Ascii3DRasterizer.js';
import { sampleHorseGait, transformHorseBody } from './HorseGait.js';
import { normalizeHeroPose, solveHeroLimb, constrainHeroGrip, rotateHeroPoint } from './HeroRig.js';

const sharedBuf = new Ascii3DBuffer(64, 64, 110, 110, false);
const animationBuffers = new Map();
const bladeCoverageTargets = new WeakSet();
const bladeCoverageBuf = new Ascii3DBuffer(4, 4, 1, 1, false);
const bladeVisibilityBuf = new Ascii3DBuffer(4, 4, 1, 1, false);
let bladeCoverageHits = new Int32Array(0);
let bladeCoverageScores = new Float32Array(0);
let bladeCoverageDepths = new Float32Array(0);

// A thin blade can cross a large glyph cell without intersecting its centre
// ray. Test subcells internally, then retain one real surface hit in the same
// large-letter grid, with the same depth test and opaque mask as the whole body.
function preserveBladeCoverage(buf, capsules, modelOptions) {
  const factor = 8;
  const radius = Math.max(...capsules.flatMap(args => [args[6], args[7]])) + .5;
  const xs = capsules.flatMap(args => [args[0], args[3]]);
  const ys = capsules.flatMap(args => [args[1], args[4]]);
  const zs = capsules.flatMap(args => [args[2], args[5]]);
  const [col0, col1, row0, row1] = buf._projRect(Math.min(...xs) - radius, Math.max(...xs) + radius,
    Math.min(...ys) - radius, Math.max(...ys) + radius, Math.min(...zs) - radius, Math.max(...zs) + radius, 0);
  if (col1 < col0 || row1 < row0) return;
  const patchCols = col1 - col0 + 1, patchRows = row1 - row0 + 1;
  for (const patch of [bladeCoverageBuf, bladeVisibilityBuf]) {
    patch.resize(patchCols * factor, patchRows * factor, patchCols * buf.stepX, patchRows * buf.stepY, buf.mirrorZ);
    patch.originX = buf.originX + col0 * buf.stepX;
    patch.originY = buf.originY + row0 * buf.stepY;
  }
  for (const args of capsules) bladeCoverageBuf.addCapsule(...args);
  // The same fine ray must also clear the real body and horse. This bounded
  // patch uses the unchanged rig; it is not an opted-in coarse target, so the
  // recursive build cannot request another coverage pass.
  buildHeroKnight3D(bladeVisibilityBuf, modelOptions);
  if (bladeCoverageHits.length < buf.len) {
    bladeCoverageHits = new Int32Array(buf.len);
    bladeCoverageScores = new Float32Array(buf.len);
    bladeCoverageDepths = new Float32Array(buf.len);
  }
  bladeCoverageHits.fill(-1, 0, buf.len);
  bladeCoverageScores.fill(Infinity, 0, buf.len);
  const fine = bladeCoverageBuf;
  for (let row = 0; row < fine.rows; row++) for (let col = 0; col < fine.cols; col++) {
    const hit = row * fine.cols + col;
    if (fine.depth[hit] >= 1e8 || fine.depth[hit] !== bladeVisibilityBuf.depth[hit]) continue;
    const parentRow = row0 + Math.floor(row / factor);
    const cell = parentRow * buf.cols + col0 + Math.floor(col / factor);
    const sampleY = fine.originY + (row + .5) * fine.stepY;
    const cellY = buf.originY + (parentRow + .5) * buf.stepY;
    // Ray origins differ within a cell. Express the hit depth relative to the
    // parent ray before comparing it with body/horse geometry already there.
    const rayDY = (fine.wy[hit] - sampleY / TILT_Y) / fine.depth[hit];
    const depth = fine.depth[hit] + rayDY * (sampleY - cellY) / TILT_Y;
    if (!Number.isFinite(depth) || depth >= buf.depth[cell]) continue;
    const dx = (col % factor + .5) / factor - .5;
    const dy = (row % factor + .5) / factor - .5;
    const score = dx * dx + dy * dy;
    if (score < bladeCoverageScores[cell]) {
      bladeCoverageScores[cell] = score;
      bladeCoverageHits[cell] = hit;
      bladeCoverageDepths[cell] = depth;
    }
  }
  for (let cell = 0; cell < buf.len; cell++) {
    const hit = bladeCoverageHits[cell];
    if (hit < 0) continue;
    buf._writePixel(cell, bladeCoverageDepths[cell], fine.wx[hit], fine.wy[hit], fine.wz[hit],
      fine.nx[hit], fine.ny[hit], fine.nz[hit], {
        r: fine.ar[hit], g: fine.ag[hit], b: fine.ab[hit], typeId: fine.mat[hit],
        emissive: fine.em[hit], sizeBias: fine.sz[hit], surfaceStyle: fine.surfaceStyle[hit],
        surfaceMaterial: fine.surfaceMaterial[hit]
      }, fine.noise[hit]);
  }
}

export function hexToRgb(hex) {
  const h = typeof hex === 'string' ? hex.replace(/^#/, '') : '';
  if (!/^[0-9a-f]{6}$/i.test(h)) return [0.62, 0.66, 0.72];
  return [
    parseInt(h.slice(0, 2), 16) / 255,
    parseInt(h.slice(2, 4), 16) / 255,
    parseInt(h.slice(4, 6), 16) / 255
  ];
}

export function matHex(hex, typeId = 2, emissive = 0, sizeBias = 1.0) {
  const [r, g, b] = hexToRgb(hex);
  return { r, g, b, typeId, emissive, sizeBias };
}

export function matRgb(r, g, b, typeId = 2, emissive = 0, sizeBias = 1.0) {
  return { r, g, b, typeId, emissive, sizeBias };
}

export function getSwordFxMaterial(swordFx) {
  switch (swordFx) {
    case 'ember':
      return {
        blade: matRgb(1.0, 0.56, 0.16, 2, 0.65),
        edge: matRgb(1.0, 0.94, 0.7, 2, 0.85),
        hilt: matRgb(0.55, 0.35, 0.14, 2, 0.15)
      };
    case 'frost':
      return {
        blade: matRgb(0.42, 0.78, 1.0, 2, 0.58),
        edge: matRgb(0.92, 0.98, 1.0, 2, 0.78),
        hilt: matRgb(0.45, 0.58, 0.74, 2, 0.1)
      };
    case 'crimson':
      return {
        blade: matRgb(0.88, 0.22, 0.3, 2, 0.55),
        edge: matRgb(1.0, 0.84, 0.86, 2, 0.72),
        hilt: matRgb(0.42, 0.14, 0.18, 2, 0.1)
      };
    default:
      return {
        blade: matRgb(0.64, 0.72, 0.82, 2, 0.12),
        edge: matRgb(0.95, 0.97, 1.0, 2, 0.25),
        hilt: matRgb(0.68, 0.54, 0.24, 2, 0.08)
      };
  }
}

export function addEllipRot(buf, lx, ly, lz, rx, ry, rz, mat, yaw = 0, ox = 0, oy = 0, oz = 0, furAmt = 0) {
  const [wx, wy, wz] = rotZ(lx, ly, lz, yaw);
  buf.addEllipsoid(ox + wx, oy + wy, oz + wz, rx, ry, rz, mat, yaw, furAmt);
}

export function addBoneRot(buf, ax, ay, az, bx, by, bz, rA, rB, mat, yaw = 0, ox = 0, oy = 0, oz = 0, furAmt = 0) {
  const [waX, waY, waZ] = rotZ(ax, ay, az, yaw);
  const [wbX, wbY, wbZ] = rotZ(bx, by, bz, yaw);
  buf.addCapsule(ox + waX, oy + waY, oz + waZ, ox + wbX, oy + wbY, oz + wbZ, rA, rB, mat, furAmt);
}

export function addBoxRot(buf, lx, ly, lz, hx, hy, hz, mat, yaw = 0, ox = 0, oy = 0, oz = 0, extraYaw = 0) {
  const [wx, wy, wz] = rotZ(lx, ly, lz, yaw);
  buf.addBox(ox + wx, oy + wy, oz + wz, hx, hy, hz, mat, yaw + extraYaw);
}

export function addTriRot(buf, ax, ay, az, bx, by, bz, cx, cy, cz, mat, yaw = 0, ox = 0, oy = 0, oz = 0) {
  const [waX, waY, waZ] = rotZ(ax, ay, az, yaw);
  const [wbX, wbY, wbZ] = rotZ(bx, by, bz, yaw);
  const [wcX, wcY, wcZ] = rotZ(cx, cy, cz, yaw);
  buf.addTri(ox + waX, oy + waY, oz + waZ, ox + wbX, oy + wbY, oz + wbZ, ox + wcX, oy + wcY, oz + wcZ, mat);
}

/**
 * Emit any 3D Entity/Model via the pure-ASCII Z-buffered 3D Rasterizer.
 */
export function emitPureAscii3DSprite({
  renderer,
  toScreenX,
  toScreenY,
  worldX = 0,
  worldY = 0,
  worldZ = 0,
  worldTiltY = 1.0,
  cols = 58,
  rows = 58,
  worldSpan = 104,
  samplingSpan = worldSpan,
  cellScreenSize = 3.2,
  alphaMult = 0.98,
  isReflection = false,
  mirrorClipCheck = null,
  rimColor = null,
  lanternPos = null,
  elapsed = 0,
  glowMask = false,
  enableMultiSize = false,
  surfaceDetail = 0,
  cacheKey = null,
  buildModel
}) {
  if (renderer.queueWorldObject && !renderer.drawingWorldObjects && !isReflection && !glowMask) {
    const options = arguments[0];
    renderer.queueWorldObject(worldY, () => emitPureAscii3DSprite(options));
    return;
  }
  // Match a narrow monospace character to its actual surface sample spacing.
  // The previous oversized square cells merged limbs and armour into blobs.
  cols = Math.round(cols * 1.8);
  rows = Math.round(rows * 1.18);
  const screenScale = Math.abs(toScreenX(worldX + 1) - toScreenX(worldX));
  const detail = Number.isFinite(surfaceDetail) ? clamp(surfaceDetail, 0, 1) : 0;
  const sampleSpan = Number.isFinite(samplingSpan) && samplingSpan > 0 && samplingSpan <= worldSpan ? samplingSpan : worldSpan;
  if (detail > 0) {
    const pixelSpan = sampleSpan * screenScale;
    if (isReflection) {
      // Reflections retain their existing sampling and small distorted marks.
      cols = Math.max(cols, Math.min(Math.round(cols * (1 + detail * .4)), Math.floor(pixelSpan * 1.92 / 1.02)));
      rows = Math.max(rows, Math.min(Math.round(rows * (1 + detail * .7)), Math.floor(pixelSpan / .56)));
    } else {
      // A stable, material-sized weave is visible when the character is enlarged.
      // Do not keep filling a closer silhouette with ever smaller pixel-font
      // samples: rings need room inside their letters, not just more samples.
      const maxCols = Math.round(cols * (1 + detail * .4));
      const maxRows = Math.round(rows * (1 + detail * .7));
      const targetHeight = lerp(8, Math.min(10, Math.max(8, screenScale * 1.35)), detail);
      cols = Math.min(maxCols, Math.max(16, Math.floor(pixelSpan * 1.92 / targetHeight)));
      const glyphHeight = pixelSpan / cols * 1.92;
      rows = Math.min(maxRows, Math.max(10, Math.floor(pixelSpan / (glyphHeight * .80))));
    }
  }
  const stepX = sampleSpan / cols, stepY = sampleSpan / rows, baseRowCount = rows;
  cellScreenSize = stepX * 1.92 * screenScale;
  // More room for raised blades must not move every surface ray through the
  // body. Pad with whole cells while retaining the old pitch and grid phase.
  const extra = worldSpan - sampleSpan, topFactor = isReflection ? .24 : .72;
  const padX = Math.ceil(extra * .5 / stepX), padTop = Math.ceil(extra * topFactor / stepY);
  const padBottom = Math.ceil(extra * (1 - topFactor) / stepY);
  const originX = -sampleSpan * .5 - padX * stepX;
  const originY = -sampleSpan * topFactor - padTop * stepY;
  cols += padX * 2; rows += padTop + padBottom;
  const spanX = cols * stepX, spanY = rows * stepY;
  let buffer = sharedBuf;
  let needsBuild = true;
  if (cacheKey) {
    const key = `${cacheKey}_${cols}_${rows}_${worldSpan}_${sampleSpan}_${isReflection}`;
    let entry = animationBuffers.get(key);
    if (!entry) {
      if (animationBuffers.size >= 72) animationBuffers.delete(animationBuffers.keys().next().value);
      entry = { buffer: new Ascii3DBuffer(cols, rows, spanX, spanY, isReflection), frame: -1 };
      animationBuffers.set(key, entry);
    }
    buffer = entry.buffer;
    const frame = Math.floor(elapsed * 30);
    needsBuild = frame !== entry.frame;
    entry.frame = frame;
  }
  if (needsBuild) {
    buffer.resize(cols, rows, spanX, spanY, isReflection);
    buffer.originX = originX; buffer.originY = originY;
    buffer.reflectionRowOffset = padTop; buffer.reflectionRowCount = baseRowCount;
    if (detail > 0 && !isReflection && Math.max(buffer.stepX, buffer.stepY) > 2) bladeCoverageTargets.add(buffer);
    try { buildModel(buffer); }
    finally { bladeCoverageTargets.delete(buffer); }
  }
  buffer.flushToAscii({
    renderer,
    toScreenX,
    toScreenY,
    anchorX: worldX,
    anchorY: worldY,
    anchorZ: worldZ,
    worldTiltY,
    cellScreenSize,
    alphaMult,
    rimColor,
    lanternPos,
    mirrorClipCheck,
    elapsed,
    glowMask,
    enableMultiSize
  });
}

/**
 * True Semi-3D Articulated Warhorse + Plate Armor Knight Model!
 * Local frame: +X = forward direction, +Y = right side, +Z = upward vertical height above ground.
 */
export function buildHeroKnight3D(
  buf,
  {
    facing = 'right',
    headingYaw = null,
    isMounted = true,
    isMoving = false,
    moveBlend = null,
    turnLean = 0,
    gaitPhase = 0,
    gallopBlend = 0,
    slashProgress = 0,
    isDashing = false,
    swordFx = 'steel',
    armorMaterial = null,
    cloakTone = null,
    mountCoat = null,
    yawTurn = null,
    elapsed = 0,
    showMountBody = true,
    showRiderBody = true,
    previewFocusSlot = null,
    animationPose = null
  }
) {
  const bladeCapsules = bladeCoverageTargets.has(buf) ? [] : null;
  const yaw = yawTurn ?? headingYaw ?? ({ left: Math.PI, up: -Math.PI * .5, down: Math.PI * .5 }[facing] ?? 0);
  const smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
  const activity = moveBlend === null ? (isMoving ? 1 : 0) : clamp(moveBlend, 0, 1);
  const gallop = clamp(gallopBlend, 0, 1);
  const breath = Math.sin(elapsed * 2.4) * .16;
  const horsePose = showMountBody ? sampleHorseGait(gaitPhase, { activity, gallop, elapsed, turnLean }) : null;
  const bob = showMountBody ? horsePose.bodyBob
    : breath * (1 - activity * .7) + activity * (Math.cos(gaitPhase * 2) - 1) * .36;
  const turn = clamp(turnLean, -1, 1) * activity;
  // Stance travels at a constant ground speed; the lifted return follows a smooth arc.
  const footCycle = (angle, contact, reach, height) => {
    const p = ((angle / (Math.PI * 2)) % 1 + 1) % 1;
    if (p < contact) return { x: lerp(reach, -reach, p / contact) * activity, lift: 0, swing: 0, phase: p / contact };
    const t = (p - contact) / (1 - contact);
    const groundVelocity = -2 * reach * (1 - contact) / contact;
    const x = lerp(-reach, reach, smooth(t)) + (2 * t ** 3 - 3 * t * t + t) * groundVelocity;
    return { x: x * activity,
      lift: Math.pow(Math.sin(t * Math.PI), 1.8) * height * activity, swing: Math.sin(t * Math.PI), phase: t };
  };
  // C1 continuous poses give the blade a preparation, a cut, an extended follow-through and a relaxed return.
  const poseAt = (p, keys) => {
    if (p <= keys[0][0]) return keys[0][1];
    for (let i = 0; i < keys.length - 1; i++) if (p <= keys[i + 1][0]) {
      const a = keys[i], b = keys[i + 1], before = keys[Math.max(0, i - 1)], after = keys[Math.min(keys.length - 1, i + 2)];
      const d = b[0] - a[0], t = (p - a[0]) / d;
      const ma = i === 0 ? 0 : (b[1] - before[1]) / (b[0] - before[0]);
      const mb = i + 1 === keys.length - 1 ? 0 : (after[1] - a[1]) / (after[0] - a[0]);
      return (2 * t ** 3 - 3 * t * t + 1) * a[1] + (t ** 3 - 2 * t * t + t) * ma * d
        + (-2 * t ** 3 + 3 * t * t) * b[1] + (t ** 3 - t * t) * mb * d;
    }
    return keys[keys.length - 1][1];
  };
  const horseBody = mountCoat?.body || matRgb(.77, .81, .84, 4);
  const horseChest = mountCoat?.chest || matRgb(.9, .93, .94, 4);
  const horseShadow = mountCoat?.shadow || matRgb(.4, .45, .5, 4);
  const mane = mountCoat?.mane || matRgb(.12, .17, .23, 4);
  const hoof = matRgb(.11, .14, .19, 2);
  const leather = matRgb(.22, .13, .1, 1);
  const gold = matRgb(.81, .67, .39, 2, .015);
  const mail = !armorMaterial || ['as_forged', 'iron', 'silver'].includes(armorMaterial.id);
  const plate = matHex(armorMaterial?.hex || '#aebecb', 2, isDashing ? .12 : 0);
  const links = matHex(armorMaterial?.hex || '#8192a4', mail ? 9 : 2);
  const trim = matHex(armorMaterial?.trim || '#e3d4ad', 2, armorMaterial?.halo ? .1 : 0);
  const inset = matRgb(.14, .22, .31, 1);
  const steel = matRgb(.32, .43, .55, 2);
  const capeDark = cloakTone?.dark || matRgb(.055, .14, .27, 1);
  const capeBright = cloakTone?.bright || matRgb(.16, .34, .53, 1);
  const cloth = cloakTone?.barding || matRgb(.12, .27, .4, 1);
  const skin = matRgb(.87, .66, .49, 6);
  const skinLight = matRgb(.98, .79, .6, 6);
  const hair = matRgb(.19, .115, .075, 4);
  const eye = matRgb(.08, .19, .22, 2);
  const blade = getSwordFxMaterial(swordFx);
  const mounted = isMounted && showMountBody;
  const motion = normalizeHeroPose(animationPose, mounted);

  // A tall saddle horse: long clean legs, tucked belly and an elevated, arched neck.
  // The sparse tack follows the anatomy instead of concealing it under a skirt.
  if (showMountBody) {
    // Horse surfaces have their own coherent glyph treatment. Clone shared
    // materials so the rider's metal/leather do not inherit the coat pattern.
    const horseMaterials = new Map();
    const horseMaterial = material => {
      if (!horseMaterials.has(material)) horseMaterials.set(material, { ...material,
        surfaceStyle: 2, surfaceMaterial: material === mane ? 8
          : [horseBody, horseChest, horseShadow].includes(material) ? 7
          : material === cloth ? 4 : material === leather ? 3 : 1 });
      return horseMaterials.get(material);
    };
    const horseBuf = {
      addEllipsoid(x, y, z, rx, ry, rz, material, ...rest) { buf.addEllipsoid(x, y, z, rx, ry, rz, horseMaterial(material), ...rest); },
      addBox(x, y, z, hx, hy, hz, material, ...rest) { buf.addBox(x, y, z, hx, hy, hz, horseMaterial(material), ...rest); },
      addCapsule(ax, ay, az, bx, by, bz, ra, rb, material, ...rest) { buf.addCapsule(ax, ay, az, bx, by, bz, ra, rb, horseMaterial(material), ...rest); },
      addTri(ax, ay, az, bx, by, bz, cx, cy, cz, material, ...rest) { buf.addTri(ax, ay, az, bx, by, bz, cx, cy, cz, horseMaterial(material), ...rest); }
    };
    const hz = 26.2;
    const headBob = horsePose.headNod + breath * .7;
    for (const leg of horsePose.legs) {
      const { root, top, joint, fetlock, hoof: foot, rear } = leg;
      // Scapula/elbow and thigh/stifle are distinct from the carpus or hock.
      // Fixed-length lower bones fold in opposite directions for fore/hind legs.
      addBoneRot(horseBuf, root.x, root.y, root.z, top.x, top.y, top.z,
        rear ? 2.85 : 2.35, rear ? 1.95 : 1.7, horseBody, yaw);
      addBoneRot(horseBuf, top.x, top.y, top.z, joint.x, joint.y, joint.z,
        rear ? 1.85 : 1.6, 1.08, horseBody, yaw);
      addEllipRot(horseBuf, joint.x, joint.y, joint.z, 1.22, 1.18, 1.4, horseShadow, yaw);
      addBoneRot(horseBuf, joint.x, joint.y, joint.z, fetlock.x, fetlock.y, fetlock.z,
        .98, .68, horseShadow, yaw);
      addEllipRot(horseBuf, fetlock.x, fetlock.y, fetlock.z, .92, .85, 1.12, horseBody, yaw);
      addBoneRot(horseBuf, fetlock.x, fetlock.y, fetlock.z, foot.x, foot.y, foot.z + .55, .8, .66, horseChest, yaw);
      addEllipRot(horseBuf, foot.x, foot.y, foot.z, 1.8, 1.25, 1.05, hoof, yaw);
      addBoneRot(horseBuf, foot.x - .55, foot.y - .85, foot.z - .4, foot.x + 1.35, foot.y - .85, foot.z - .4, .20, .20, trim, yaw);
    }
    // Body pitch and roll are applied around the saddle, independently of the
    // planted feet. Rotated callers, reflections and the preview share this rig.
    const cy = Math.cos(yaw), sy = Math.sin(yaw);
    const bodyPoint = (x, y, z) => {
      const lx = x * cy + y * sy, ly = -x * sy + y * cy;
      const reach = horsePose.neckReach * smooth((z - 32) / 16);
      const [px, pz] = transformHorseBody(lx + reach, z, horsePose);
      const py = ly + horsePose.roll * (z - 26.2);
      return [px * cy - py * sy, px * sy + py * cy, pz];
    };
    const bodyBuf = {
      addEllipsoid(x, y, z, rx, ry, rz, material, ...rest) { horseBuf.addEllipsoid(...bodyPoint(x, y, z), rx, ry, rz, material, ...rest); },
      addBox(x, y, z, hx, hy, hz, material, ...rest) { horseBuf.addBox(...bodyPoint(x, y, z), hx, hy, hz, material, ...rest); },
      addCapsule(ax, ay, az, bx, by, bz, ra, rb, material, ...rest) { horseBuf.addCapsule(...bodyPoint(ax, ay, az), ...bodyPoint(bx, by, bz), ra, rb, material, ...rest); },
      addTri(ax, ay, az, bx, by, bz, cx, cy, cz, material, ...rest) { horseBuf.addTri(...bodyPoint(ax, ay, az), ...bodyPoint(bx, by, bz), ...bodyPoint(cx, cy, cz), material, ...rest); }
    };
    addEllipRot(bodyBuf, -12, 0, hz + .3, 7.6, 5.2, 5.9, horseBody, yaw);
    addEllipRot(bodyBuf, -1.5, 0, hz + .2, 13.5, 5.45, 5.6, horseBody, yaw);
    addEllipRot(bodyBuf, 11.8, 0, hz + 1.2, 6, 5.15, 6.7, horseChest, yaw);
    for (const side of [-1, 1]) {
      addBoneRot(bodyBuf, -13.2, side * 3.9, hz + 3, -10.5, side * 4.7, hz - 2.8, 2, 1.65, horseChest, yaw);
      addBoneRot(bodyBuf, 10.2, side * 3.9, hz + 4.6, 12.2, side * 4.3, hz - 2.2, 1.9, 1.35, horseBody, yaw);
      addBoneRot(bodyBuf, -8, side * 5.1, hz + 1.6, 4.5, side * 5.15, hz + 1.9, .4, .4, horseChest, yaw);
      // A short saddlecloth and a visible stirrup leave the belly and knees clear.
      addTriRot(bodyBuf, -7.8, side * 4.7, hz + 5.1, 3.7, side * 4.7, hz + 5.1, -6.7, side * 6.1, hz - .8, cloth, yaw);
      addTriRot(bodyBuf, 3.7, side * 4.7, hz + 5.1, -6.7, side * 6.1, hz - .8, 3, side * 5.8, hz - 1.1, cloth, yaw);
      addBoneRot(bodyBuf, -6.7, side * 6.15, hz - .8, 3, side * 5.85, hz - 1.1, .28, .28, gold, yaw);
      addBoneRot(bodyBuf, 7.2, side * 4.7, hz + 3.7, 11.4, side * 4.2, hz - 2.3, .46, .46, leather, yaw);
      addBoneRot(bodyBuf, .3, side * 4.4, hz + 6.2, 1.2, side * 6.75, hz - 6.5, .35, .35, leather, yaw);
      addBoxRot(bodyBuf, 1.3, side * 6.75, hz - 6.7, 1.4, .4, .3, steel, yaw);
    }
    addBoxRot(bodyBuf, -2.6, 0, hz + 5.2, 5.1, 4.3, .8, leather, yaw);
    addBoxRot(bodyBuf, -6.7, 0, hz + 6.1, .8, 4.15, 1.7, leather, yaw);
    addBoxRot(bodyBuf, 2, 0, hz + 5.7, .8, 3.6, 1.2, leather, yaw);
    addBoneRot(bodyBuf, -1.4, -5.4, hz + .8, -1.4, -3.6, hz - 4.9, .65, .65, leather, yaw);
    addBoneRot(bodyBuf, -1.4, -3.6, hz - 4.9, -1.4, 3.6, hz - 4.9, .65, .65, leather, yaw);
    addBoneRot(bodyBuf, -1.4, 3.6, hz - 4.9, -1.4, 5.4, hz + .8, .65, .65, leather, yaw);

    // Three tapered neck segments describe a proud stallion crest, not a thick cone.
    addBoneRot(bodyBuf, 11, 0, hz + 3, 14.4, 0, hz + 12.3 + headBob, 4.65, 3.7, horseChest, yaw);
    addBoneRot(bodyBuf, 14.4, 0, hz + 12.3 + headBob, 18.1, 0, hz + 20.2 + headBob, 3.7, 2.55, horseChest, yaw);
    addEllipRot(bodyBuf, 18.7, 0, hz + 20.1 + headBob, 3.4, 2.35, 3.4, horseBody, yaw);
    addBoneRot(bodyBuf, 19.4, 0, hz + 20.6 + headBob, 25.2, 0, hz + 13.9 + headBob, 2.5, 1.7, horseChest, yaw);
    addEllipRot(bodyBuf, 25.4, 0, hz + 13.5 + headBob, 2, 2.05, 1.7, horseShadow, yaw);
    // Forehead blaze, nostrils, dark eyes and two pointed ears.
    addBoneRot(bodyBuf, 21.2, 0, hz + 20.3 + headBob, 24.5, 0, hz + 15.2 + headBob, .48, .3, trim, yaw);
    for (const side of [-1, 1]) {
      addEllipRot(bodyBuf, 20.15, side * 2.12, hz + 20.4 + headBob, .72, .37, .6, mane, yaw);
      addEllipRot(bodyBuf, 20.4, side * 2.3, hz + 20.65 + headBob, .25, .16, .22, trim, yaw);
      addEllipRot(bodyBuf, 26.1, side * 1.55, hz + 13.8 + headBob, .55, .35, .45, mane, yaw);
      addBoneRot(bodyBuf, 17.2, side * 1.7, hz + 22.2 + headBob, 16.1, side * 2.2, hz + 27 + headBob, .93, .15, horseBody, yaw);
      addTriRot(bodyBuf, 17.3, side * 1.9, hz + 22.7 + headBob, 16.15, side * 2.2, hz + 26.3 + headBob, 15.9, side * 2.0, hz + 23.5 + headBob, mane, yaw);
      addBoneRot(bodyBuf, 17.4, side * 2.5, hz + 22 + headBob, 22.5, side * 2.1, hz + 16.4 + headBob, .33, .33, leather, yaw);
      addBoneRot(bodyBuf, 23.9, side * 1.9, hz + 15 + headBob, 25.4, side * 1.9, hz + 13.2 + headBob, .45, .45, leather, yaw);
      addEllipRot(bodyBuf, 24.5, side * 2.1, hz + 13.8 + headBob, .5, .3, .6, gold, yaw);
      const handHeight = mounted ? 44.5 + bob : hz + 7;
      addBoneRot(bodyBuf, 24.6, side * 2.1, hz + 13.8 + headBob, 4.6, side * 5, handHeight, .24, .24, leather, yaw);
    }
    // Thin flowing mane ribbons preserve the arch and keep the face unobscured.
    for (let i = 0; i < 9; i++) {
      const t = i / 8;
      const x = lerp(10.1, 16.5, t);
      const z = hz + lerp(5.8, 22.4, t) + headBob * t;
      const flow = Math.sin(elapsed * 2.3 - gaitPhase - i * .6) * (.18 + activity * .55);
      addBoneRot(bodyBuf, x, -.35, z, x - 3.6 - gallop * 2, -1.4 + flow, z - 3.8, .9, .2, mane, yaw);
    }
    const tailSway = horsePose.tailFlow;
    addBoneRot(bodyBuf, -18.4, 0, hz + 2.2, -24.2, tailSway * .4, hz - 1.8, 1.6, 1.8, mane, yaw);
    addBoneRot(bodyBuf, -24.2, tailSway * .4, hz - 1.8, -31 - gallop * 2, tailSway, 8 + gallop * 6, 1.8, .28, mane, yaw);
    addBoneRot(bodyBuf, -24, tailSway * .5 - .7, hz - 2.2, -29.5 - gallop * 2, tailSway - 1.2, 6 + gallop * 6, 1.15, .2, horseShadow, yaw);
  }

  if (showRiderBody) {
    // Character materials carry their own compact, consistent glyph treatment.
    // The horse uses several of the same colors, so never mutate shared mats or
    // make a material family globally denser merely to improve the protagonist.
    const riderMaterials = new Map();
    const surfaceFamilies = new Map([
      [links, mail ? 'mail' : 'plate'], [leather, 'leather'], [inset, 'leather'],
      [capeDark, 'cloth'], [capeBright, 'cloth'], [cloth, 'cloth'],
      [skin, 'face'], [skinLight, 'face'], [eye, 'face'], [hair, 'hair']
    ]);
    const riderMaterial = material => {
      if (!riderMaterials.has(material)) riderMaterials.set(material, { ...material, surfaceStyle: 1,
        surfaceMaterial: CHARACTER_SURFACE_MATERIALS[surfaceFamilies.get(material) || 'plate'] });
      return riderMaterials.get(material);
    };
    const riderBuf = {
      addEllipsoid(x, y, z, rx, ry, rz, material, ...rest) { buf.addEllipsoid(x, y, z, rx, ry, rz, riderMaterial(material), ...rest); },
      addBox(x, y, z, hx, hy, hz, material, ...rest) { buf.addBox(x, y, z, hx, hy, hz, riderMaterial(material), ...rest); },
      addCapsule(ax, ay, az, bx, by, bz, ra, rb, material, ...rest) {
        const args = [ax, ay, az, bx, by, bz, ra, rb, riderMaterial(material), ...rest];
        buf.addCapsule(...args);
        if (bladeCapsules && (material === blade.blade || material === blade.edge)) bladeCapsules.push(args);
      },
      addTri(ax, ay, az, bx, by, bz, cx, cy, cz, material, ...rest) { buf.addTri(ax, ay, az, bx, by, bz, cx, cy, cz, riderMaterial(material), ...rest); }
    };
    // Raised standing hips keep long legs and relaxed knees; mounted hips stay on the saddle.
    let pelvis = (mounted ? 34.2 : 20.2) + bob + (motion?.root[2] || 0);
    if (motion && !mounted) for (const side of [-1, 1]) {
      const f = footCycle(gaitPhase + (side < 0 ? 0 : Math.PI), .63, 4.8, 4);
      const foot = side < 0 ? motion.leftFoot : motion.rightFoot;
      const dx = f.x + foot[0] - (-.7 + motion.root[0]);
      const dy = side * 3 + foot[1] - (side * 2.65 + motion.root[1]);
      const ceiling = 2 + f.lift + foot[2] + Math.sqrt(Math.max(1, 18.3999 ** 2 - dx * dx - dy * dy));
      // A small smooth hip drop keeps a planted foot planted at full stride;
      // neither leg scales and the ankle is never lifted to fake extra reach.
      const over = pelvis - ceiling;
      pelvis -= .5 * (over + Math.sqrt(over * over + .0004));
    }
    const waist = pelvis + 2.7;
    const shoulder = pelvis + 13.1;
    const head = pelvis + 18.3;
    const walking = !mounted;
    for (const side of [-1, 1]) {
      const f = footCycle(gaitPhase + (side < 0 ? 0 : Math.PI), .63, 4.8, 4);
      const step = walking ? f.x : Math.sin(gaitPhase * 2 - .5) * activity * .3;
      const lift = walking ? f.lift : 0;
      const hipY = side * (mounted ? 5.1 : 2.65);
      const dx = step + .7, dz = 2 + lift - pelvis;
      const distance = Math.max(.01, Math.hypot(dx, dz));
      const along = clamp(distance / 2, 0, 9.2);
      const bend = Math.sqrt(Math.max(0, 9.2 ** 2 - along ** 2));
      let kneeX = mounted ? 3.2 + step : -.7 + dx * .5 - dz / distance * bend;
      let kneeY = side * (mounted ? 6.9 : 2.9);
      let kneeZ = mounted ? pelvis - 6 + Math.sin(gaitPhase * 2 - .5) * activity * .22 : pelvis + dz * .5 + dx / distance * bend;
      let ankleX = mounted ? .9 : step;
      let ankleY = side * (mounted ? 7.15 : 3);
      let ankleZ = mounted ? pelvis - 14.2 : 2 + lift;
      const hipX = -.7 + (motion?.root[0] || 0), shiftedHipY = hipY + (motion?.root[1] || 0);
      if (motion && !mounted) {
        const offset = side < 0 ? motion.leftFoot : motion.rightFoot;
        ankleX += offset[0]; ankleY += offset[1]; ankleZ += offset[2];
        const leg = solveHeroLimb([hipX, shiftedHipY, pelvis], [ankleX, ankleY, ankleZ], 9.2, 9.2,
          [7, side * 4.2, pelvis - 8]);
        [kneeX, kneeY, kneeZ] = leg.joint;
        [ankleX, ankleY, ankleZ] = leg.end;
      }
      addBoneRot(riderBuf, hipX, shiftedHipY, pelvis, kneeX, kneeY, kneeZ, 2.25, 1.8, links, yaw);
      addBoneRot(riderBuf, hipX + .4, shiftedHipY, pelvis - 1, kneeX + .3, kneeY, kneeZ + 1.3, 1.85, 1.5, plate, yaw);
      addEllipRot(riderBuf, kneeX + .55, kneeY, kneeZ, 1.85, 1.7, 1.85, trim, yaw);
      addBoneRot(riderBuf, kneeX, kneeY, kneeZ - (motion ? 0 : 1), ankleX, ankleY, ankleZ, 1.65, 1.15, steel, yaw);
      addBoneRot(riderBuf, kneeX + .6, kneeY, kneeZ - .9, ankleX + .6, ankleY, ankleZ + .7, .6, .45, plate, yaw);
      addEllipRot(riderBuf, ankleX + 1, ankleY, ankleZ - .8, 2.2, 1.28, .95, plate, yaw);
      // Raised knee boss, fitted calf straps and three overlapping sabaton lames
      // follow the existing animated joints rather than widening the long legs.
      addEllipRot(riderBuf, kneeX + 1.86, kneeY, kneeZ + .15, .34, .74, .72, steel, yaw);
      addBoneRot(riderBuf, kneeX + 1.1, kneeY - 1.2, kneeZ + .95, kneeX + 1.1, kneeY + 1.2, kneeZ + .95, .16, .16, plate, yaw);
      for (const t of [.32, .68]) {
        const sx = lerp(kneeX, ankleX, t), sy = lerp(kneeY, ankleY, t), sz = lerp(kneeZ - 1, ankleZ, t);
        addBoxRot(riderBuf, sx + .1, sy, sz, 1.45 - t * .25, 1.53 - t * .32, .18, leather, yaw);
        addBoxRot(riderBuf, sx + 1.48 - t * .25, sy, sz, .18, .34, .34, trim, yaw);
      }
      for (let lame = 0; lame < 3; lame++) addBoneRot(riderBuf, ankleX + .45 + lame * .72, ankleY - 1.12,
        ankleZ - .05 - lame * .22, ankleX + .45 + lame * .72, ankleY + 1.12, ankleZ - .05 - lame * .22, .14, .14, trim, yaw);
    }

    // Torso weight rolls over the planted leg and leans into travel/turns.
    // Apply the shear only above the hips, keeping the planted feet stationary.
    const attackTwist = motion?.torso[0] ?? poseAt(clamp(slashProgress, 0, 1), [[0, 0], [.2, -.14], [.57, .18], [.76, .11], [1, 0]]);
    const torsoYaw = yaw + Math.sin(gaitPhase) * activity * .055 + attackTwist;
    const forwardLean = activity * (mounted ? .018 + gallop * .025 : .035) - (mounted ? horsePose.pitch * .45 : 0);
    const sideLean = turn * .045 + (mounted ? horsePose.roll * .45 : Math.sin(gaitPhase) * activity * .014);
    const cYaw = Math.cos(yaw), sYaw = Math.sin(yaw);
    const shifted = (x, y, z) => {
      if (motion) {
        const local = [x * cYaw + y * sYaw, -x * sYaw + y * cYaw, z];
        const [px, py, pz] = rotateHeroPoint(local, [0, motion.torso[1] + forwardLean, motion.torso[2] + sideLean], [0, 0, waist]);
        return [(px + motion.root[0]) * cYaw - (py + motion.root[1]) * sYaw,
          (px + motion.root[0]) * sYaw + (py + motion.root[1]) * cYaw, pz];
      }
      const height = z - pelvis;
      return [x + height * (cYaw * forwardLean - sYaw * sideLean),
        y + height * (sYaw * forwardLean + cYaw * sideLean), z];
    };
    const torsoBuf = {
      addEllipsoid(x, y, z, ...rest) { riderBuf.addEllipsoid(...shifted(x, y, z), ...rest); },
      addBox(x, y, z, ...rest) { riderBuf.addBox(...shifted(x, y, z), ...rest); },
      addCapsule(ax, ay, az, bx, by, bz, ...rest) { riderBuf.addCapsule(...shifted(ax, ay, az), ...shifted(bx, by, bz), ...rest); },
      addTri(ax, ay, az, bx, by, bz, cx, cy, cz, ...rest) { riderBuf.addTri(...shifted(ax, ay, az), ...shifted(bx, by, bz), ...shifted(cx, cy, cz), ...rest); }
    };

    // Thin folded cloth falls behind the body; no inflated cape capsules.
    const flutter = Math.sin(elapsed * 2.8 + gaitPhase * .8 - .7) * (.65 + activity * 1.75) - turn * 1.2 + (motion?.cape || 0);
    const capeBottom = mounted ? pelvis - 5.8 : 7.5;
    const capeBack = mounted ? -10.8 - gallop * activity * 2 : -8.6 - activity * 2;
    for (const side of [-1, 1]) {
      addTriRot(torsoBuf, -2.6, side * 4.7, shoulder + .4, -3, 0, shoulder + .9, capeBack, side * 4.4 + flutter, capeBottom, capeDark, torsoYaw);
      addTriRot(torsoBuf, -3, 0, shoulder + .9, capeBack, side * 4.4 + flutter, capeBottom, capeBack - .65, flutter * .5, capeBottom + .5, capeBright, torsoYaw);
      addTriRot(torsoBuf, -3.1, side * 3.4, shoulder - .1, capeBack - .7, side * 3.2 + flutter * .75, capeBottom + .6, capeBack - .4, side * 4.4 + flutter, capeBottom, capeBright, torsoYaw);
      addBoneRot(torsoBuf, -2.8, side * 4.7, shoulder + .4, capeBack, side * 4.4 + flutter, capeBottom, .19, .19, gold, torsoYaw);
      // Woven inset panels and a narrow stitched hem stay on the cape surface.
      addTriRot(torsoBuf, -3.18, side * 1.1, shoulder - .5, capeBack - .78, side * 1.1 + flutter * .5, capeBottom + 1.4,
        capeBack - .73, side * 2.2 + flutter * .65, capeBottom + 1.1, cloth, torsoYaw);
      addBoneRot(torsoBuf, capeBack - .45, side * 4.1 + flutter, capeBottom + .55,
        capeBack - .75, side * .35 + flutter * .5, capeBottom + .8, .12, .12, trim, torsoYaw);
    }

    // A fitted hauberk carries the silhouette; plate is reserved for readable
    // shoulder/limb masses rather than many bright overlapping breast details.
    addBoxRot(torsoBuf, -.25, 0, waist + 3.8, 2.35, 3.35, 4.1, inset, torsoYaw);
    addEllipRot(torsoBuf, .4, 0, shoulder - 3.6, 3.2, 5.4, 4.7, links, torsoYaw);
    addTriRot(torsoBuf, 3.7, -5.15, shoulder - 1.2, 3.7, 5.15, shoulder - 1.2, 3.05, 0, waist - .1, links, torsoYaw);
    for (const side of [-1, 1]) {
      addTriRot(torsoBuf, 3.05, 0, waist, 3.7, side * 5.15, shoulder - 1.2, 1, side * 3.2, waist, steel, torsoYaw);
      addBoneRot(torsoBuf, 3.8, side * 4.1, shoulder - 1.6, 3.2, side * 1.3, waist + .6, .22, .22, trim, torsoYaw);
      addBoxRot(torsoBuf, -.5, side * (mounted ? 5.1 : 3.5), pelvis - 1.9,
        2.15, 1.45, 3.1, links, torsoYaw, 0, 0, 0, side * .12);
      addEllipRot(torsoBuf, -.2, side * 6.25, shoulder - .7, 2.55, 2.25, 1.95, plate, torsoYaw);
      addBoneRot(torsoBuf, .9, side * 7.25, shoulder -.3, -.8, side * 7.25, shoulder -.3, .3, .3, trim, torsoYaw);
      addEllipRot(torsoBuf, -.9, side * 4.55, shoulder + .1, .45, .45, .45, gold, torsoYaw);
      // A single overlapping shoulder lame remains legible on a small rider.
      for (let lame = 0; lame < 1; lame++) {
        const z = shoulder - .95 - lame * .6;
        addEllipRot(torsoBuf, -.15, side * 6.25, z, 2.48 - lame * .15, 2.12 - lame * .06, .57, lame & 1 ? steel : plate, torsoYaw);
        addBoneRot(torsoBuf, 1.84 - lame * .08, side * 5.35, z + .18, 1.84 - lame * .08, side * 7.6, z + .18, .13, .13, trim, torsoYaw);
      }
      // Tasset plates and riveted hems remain separate above each long thigh.
      for (let lame = 0; lame < 2; lame++) addBoxRot(torsoBuf, 1.76, side * 3.5, pelvis + .1 - lame * 1.1,
        .22, 1.1, .39, lame ? steel : plate, torsoYaw, 0, 0, 0, side * .12);
      addBoneRot(torsoBuf, 1.7, side * 2.55, pelvis - 2.65, 1.7, side * 4.45, pelvis - 2.65, .14, .14, trim, torsoYaw);
      addEllipRot(torsoBuf, 1.96, side * 3.5, pelvis + .55, .18, .19, .19, gold, torsoYaw);
    }
    // Three articulated fauld lames bridge chest and belt, never the leg gap.
    for (let lame = 0; lame < 2; lame++) {
      const z = waist + .85 + lame * .85, width = 3.55 + lame * .28;
      addBoxRot(torsoBuf, .45, 0, z, 2.48 + lame * .12, width, .35, lame & 1 ? steel : plate, torsoYaw);
      addBoneRot(torsoBuf, 3.07 + lame * .12, -width + .15, z + .26, 3.07 + lame * .12, width - .15, z + .26, .12, .12, trim, torsoYaw);
    }
    addBoxRot(torsoBuf, .2, 0, waist - .25, 2.9, 3.72, .7, leather, torsoYaw);
    addBoxRot(torsoBuf, 3.25, 0, waist - .25, .4, .8, .75, gold, torsoYaw);
    addBoxRot(torsoBuf, 3.7, 0, waist - .25, .12, .42, .4, steel, torsoYaw);
    for (const side of [-1, 1]) {
      addBoxRot(torsoBuf, 2.98, side * 2.35, waist - .2, .17, .25, .8, trim, torsoYaw);
      addTriRot(torsoBuf, 2.3, side * 1.45, pelvis + 1.8, 2.3, 0, pelvis + 1.8,
        2.3, side * .8, pelvis - 4.35, capeBright, torsoYaw);
      addBoneRot(torsoBuf, 2.36, side * 1.42, pelvis + 1.4, 2.36, side * .8, pelvis - 4.35, .1, .1, trim, torsoYaw);
    }
    // One quiet breast ridge and dark-blue split tabard give the mail a large,
    // coherent pattern; subpixel rivets no longer break it into white specks.
    addBoneRot(torsoBuf, 3.78, 0, waist + 1.8, 3.78, 0, shoulder - 1.9, .18, .18, steel, torsoYaw);
    addEllipRot(torsoBuf, 0, 0, shoulder + .8, 2.1, 2.5, 1.1, steel, torsoYaw);
    for (let ring = 0; ring < 2; ring++) addEllipRot(torsoBuf, .1, 0, shoulder + 1.1 + ring * .52,
      1.98 - ring * .14, 2.33 - ring * .15, .19, ring ? trim : plate, torsoYaw);
    addBoneRot(torsoBuf, 0, 0, shoulder + .9, .2, 0, head - 2.6, 1.5, 1.5, skin, torsoYaw);

    // Arched steel helm, recessed visor and a mail coif, studied from the
    // reference equipment clip. The dark face is opaque, never a hole through
    // which bright grass can show. Adult head proportions stay unchanged.
    const headPoint = (x, y, z) => {
      const c = Math.cos(torsoYaw), sn = Math.sin(torsoYaw);
      const local = [x * c + y * sn, -x * sn + y * c, z];
      const [px, py, pz] = rotateHeroPoint(local, motion.head, [0, 0, head - 3.1]);
      return [px * c - py * sn, px * sn + py * c, pz];
    };
    const headBuf = motion ? {
      addEllipsoid(x, y, z, rx, ry, rz, mat, shapeYaw = 0, ...rest) {
        torsoBuf.addEllipsoid(...headPoint(x, y, z), rx, ry, rz, mat, shapeYaw + motion.head[0], ...rest);
      },
      addBox(x, y, z, hx, hy, hz, mat, shapeYaw = 0, ...rest) {
        torsoBuf.addBox(...headPoint(x, y, z), hx, hy, hz, mat, shapeYaw + motion.head[0], ...rest);
      },
      addCapsule(ax, ay, az, bx, by, bz, ...rest) {
        torsoBuf.addCapsule(...headPoint(ax, ay, az), ...headPoint(bx, by, bz), ...rest);
      },
      addTri(ax, ay, az, bx, by, bz, cx, cy, cz, ...rest) {
        torsoBuf.addTri(...headPoint(ax, ay, az), ...headPoint(bx, by, bz), ...headPoint(cx, cy, cz), ...rest);
      }
    } : torsoBuf;
    const visor = { ...skin, r: .035, g: .049, b: .065 };
    surfaceFamilies.set(visor, 'face');
    addEllipRot(headBuf, -.25, 0, head - .1, 2.9, 2.7, 3.6, links, torsoYaw);
    addEllipRot(headBuf, 0, 0, shoulder + 1.8, 2.5, 3.05, 2.1, links, torsoYaw);
    addEllipRot(headBuf, -.25, 0, head + 2.1, 2.9, 2.8, 1.9, plate, torsoYaw);
    addBoxRot(headBuf, 2.25, 0, head - .15, .8, 1.9, 2.1, visor, torsoYaw);
    addBoneRot(headBuf, 2.3, -2.28, head + 1.5, 2.3, 2.28, head + 1.5, .24, .24, trim, torsoYaw);
    for (const side of [-1, 1]) {
      addBoneRot(headBuf, 1.9, side * 2.38, head + 1.6, 2.3, side * 2.25, head - 1.9, .46, .30, plate, torsoYaw);
      addEllipRot(headBuf, 1.65, side * 2.25, head - 1.25, .8, .55, 1.3, steel, torsoYaw);
    }
    addBoneRot(headBuf, 3.13, 0, head + .95, 3.13, 0, head - 1.95, .2, .27, steel, torsoYaw);
    addBoneRot(headBuf, 2.4, -1.8, head - 2.1, 2.4, 1.8, head - 2.1, .27, .27, steel, torsoYaw);
    addBoneRot(headBuf, -.2, 0, head + 3.7, -3.1, 0, head + 4.05, .7, .55, capeBright, torsoYaw);
    addBoneRot(headBuf, -3.1, 0, head + 4.05, -4.4, .25, head + 2.7, .55, .15, capeDark, torsoYaw);

    // Shield-free longsword stance. Each arm has a true shoulder/elbow/wrist
    // chain; the free hand balances travel, gestures, or joins the pommel.
    const armSwing = walking ? -Math.sin(gaitPhase) * activity * 2.8 : Math.sin(gaitPhase * 2 - .7) * activity * .35;
    const attack = clamp(slashProgress, 0, 1);
    const restAngle = mounted ? .65 : .25;
    const angle = poseAt(attack, [[0, restAngle], [.2, -1.65], [.57, 1.8], [.76, 2.05], [1, restAngle]]);
    const handRaise = poseAt(attack, [[0, 0], [.2, 5], [.57, -1.2], [.76, -2.3], [1, 0]]);
    const armCounter = walking ? Math.sin(gaitPhase) * activity * 1.9 * (1 - Math.sin(attack * Math.PI)) : 0;
    let rightArm = { start: [0, 5.9, shoulder - 1.2],
      joint: [2.2 + Math.cos(angle) * 1.6 + armCounter * .5, 5.5 + Math.sin(angle) * 1.8, shoulder - 5.3 + handRaise * .5],
      end: [4.1 + Math.cos(angle) * 3 + armCounter, 5.8 + Math.sin(angle) * 3, shoulder - 8.2 + handRaise] };
    let leftArm = { start: [0, -5.9, shoulder - 1.2],
      joint: [1.6 + armSwing, -7.4, shoulder - 6.2], end: [4 + armSwing, -7.2, shoulder - 8.5] };
    let direction = [Math.cos(angle + .55), Math.sin(angle + .55), 0];
    let guardSide = [-direction[1], direction[0], 0];
    if (motion) {
      const [sy, pitch, roll] = motion.sword;
      direction = [Math.cos(sy) * Math.cos(pitch), Math.sin(sy) * Math.cos(pitch), Math.sin(pitch)];
      const side = [-Math.sin(sy), Math.cos(sy), 0];
      const up = [-Math.cos(sy) * Math.sin(pitch), -Math.sin(sy) * Math.sin(pitch), Math.cos(pitch)];
      guardSide = side.map((v, i) => v * Math.cos(roll) + up[i] * Math.sin(roll));
      rightArm = solveHeroLimb(rightArm.start,
        [motion.rightHand[0], motion.rightHand[1], shoulder + motion.rightHand[2]], 6.2, 5.7, [-3, 10.5, shoulder - 4.2]);
      if (motion.grip > 0) rightArm = solveHeroLimb(rightArm.start,
        constrainHeroGrip(rightArm.start, leftArm.start, rightArm.end, direction, motion.grip),
        6.2, 5.7, [-3, 10.5, shoulder - 4.2]);
      const freeHand = [motion.leftHand[0], motion.leftHand[1], shoulder + motion.leftHand[2]];
      const support = rightArm.end.map((v, i) => v - direction[i] * 3.15);
      leftArm = solveHeroLimb(leftArm.start, freeHand.map((v, i) => lerp(v, support[i], motion.grip)),
        6.2, 5.7, [-3, -10.5, shoulder - 4.2]);
    }
    const drawArm = (arm, right) => {
      addBoneRot(torsoBuf, ...arm.start, ...arm.joint, 1.75, 1.3, links, torsoYaw);
      addBoneRot(torsoBuf, ...arm.joint, ...arm.end, 1.45, 1.1, links, torsoYaw);
      addEllipRot(torsoBuf, ...arm.joint, 1.5, 1.45, 1.2, steel, torsoYaw);
      addEllipRot(torsoBuf, ...arm.end, 1.15, 1.12, 1.06, links, torsoYaw);
      if (right || motion) for (const t of [.38, .72]) {
        const wrist = arm.end.map((v, i) => lerp(arm.joint[i], v, t));
        addBoxRot(torsoBuf, ...wrist, 1.1, 1.18, .2, trim, torsoYaw, 0, 0, 0,
          motion ? motion.sword[2] * .25 : angle * .25);
      }
    };
    drawArm(leftArm, false); drawArm(rightArm, true);
    const hand = rightArm.end;
    const dx = direction[0], dy = direction[1];
    const restLift = mounted ? -8 : -4;
    const bladeLift = poseAt(attack, [[0, restLift], [.2, 13.8], [.57, -2.5], [.76, -3.5], [1, restLift]]);
    const tip = motion ? hand.map((v, i) => v + direction[i] * 23.6)
      : [hand[0] + dx * 23.6, hand[1] + dy * 23.6, hand[2] + bladeLift];
    if (!previewFocusSlot || previewFocusSlot === 'Weapon') {
      const hilt = motion ? hand.map((v, i) => v - direction[i] * 3.2) : [hand[0] - dx * 3.2, hand[1] - dy * 3.2, hand[2] - 1.2];
      const pommel = motion ? hand.map((v, i) => v - direction[i] * 3.5) : [hand[0] - dx * 3.5, hand[1] - dy * 3.5, hand[2] - 1.35];
      addBoneRot(torsoBuf, ...hilt, ...hand, .65, .65, leather, torsoYaw);
      addEllipRot(torsoBuf, ...pommel, .9, .9, .9, gold, torsoYaw);
      const crossA = hand.map((v, i) => v + guardSide[i] * 3.3 + (i === 2 ? .2 : 0));
      const crossB = hand.map((v, i) => v - guardSide[i] * 3.3 + (i === 2 ? .2 : 0));
      addBoneRot(torsoBuf, ...crossA, ...crossB, .5, .5, gold, torsoYaw);
      addBoneRot(torsoBuf, ...hand, ...tip, 1.05, .12, blade.blade, torsoYaw);
      addBoneRot(torsoBuf, hand[0] + .3, hand[1], hand[2] + .4, tip[0], tip[1], tip[2] + .1, .35, .08, blade.edge, torsoYaw);
    }
  }
  if (bladeCapsules?.length) preserveBladeCoverage(buf, bladeCapsules, arguments[1]);
}

/**
 * Articulated creatures: distinct anatomy, material families and readable attack poses.
 */
export function buildBaseMob3D(buf, e, elapsed) {
  const flash = e.hitFlash > 0;
  const isStunned = e.stunTimer > 0 || e.animState === 'stagger';
  const yaw = (e.visualYaw ?? Math.atan2(e.dirY ?? 0, e.dirX ?? 1)) + (isStunned ? Math.sin(elapsed * 18) * .16 : 0);
  const move = clamp(e.visualMove ?? (e.moving ? 1 : 0), 0, 1);
  const gait = e.visualGaitPhase ?? elapsed * 8.5 + (e.phase || 0);
  const smooth = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
  const windAmount = clamp(e.visualWindup ?? (e.windup > 0 || e.animState === 'windup' ? 1 : 0), 0, 1);
  const strikeAmount = clamp(e.visualStrike ?? (e.animState === 'strike' || e.strikeTimer > 0 ? 1 : 0), 0, 1);
  const progress = clamp(e.visualAttackProgress ?? (strikeAmount ? 1 - (e.strikeTimer || 0) / .34 : 1), 0, 1);
  const impact = Math.sin(progress * Math.PI) * strikeAmount;
  const bob = e.alive === false ? 0 : Math.sin(elapsed * 2.5 + (e.phase || 0)) * .28 + (Math.cos(gait * 2) - 1) * move * .38;
  const stride = Math.sin(gait) * 5.2 * move;
  const legCycle = (offset = 0, reach = 4.5, height = 3, contact = .62) => {
    const p = (((gait + offset) / (Math.PI * 2)) % 1 + 1) % 1;
    if (p < contact) return { x: lerp(reach, -reach, p / contact) * move, lift: 0 };
    const t = (p - contact) / (1 - contact), velocity = -2 * reach * (1 - contact) / contact;
    return { x: (lerp(-reach, reach, smooth(t)) + (2 * t ** 3 - 3 * t * t + t) * velocity) * move,
      lift: Math.sin(Math.PI * t) ** 2 * height * move };
  };
  // The spine carries weight and recoil; planted extremities keep their separate foot trajectories.
  const raw = buf, c = Math.cos(yaw), s = Math.sin(yaw);
  const low = ['wolf', 'grave_scarab', 'thorn_deer', 'tide_crab'].includes(e.kind);
  const pose = (wx, wy, z) => {
    let x = wx * c + wy * s, y = -wx * s + wy * c;
    const weight = smooth((z - (low ? 7 : 10)) / (low ? 28 : 20));
    const twist = (Math.sin(gait) * move * .055 - windAmount * .08 + impact * .15) * weight;
    const ct = Math.cos(twist), st = Math.sin(twist), oldX = x;
    x = x * ct - y * st + (-1.1 * windAmount + 2.8 * impact + move * .45) * weight;
    y = oldX * st + y * ct + Math.sin(gait - .25) * move * .4 * weight;
    if (!low) {
      const armWeight = smooth((Math.abs(y) - 4.5) / 2) * smooth((z - 10) / 4) * (1 - smooth((z - 24) / 6));
      const arm = Math.sin(gait + (y > 0 ? Math.PI : 0)) * move * (1 - windAmount) * (1 - strikeAmount) * armWeight;
      x += arm * 1.4; z += arm * .35;
    }
    return [x * c - y * s, x * s + y * c, z];
  };
  buf = {
    addEllipsoid(x, y, z, ...rest) { raw.addEllipsoid(...pose(x, y, z), ...rest); },
    addBox(x, y, z, ...rest) { raw.addBox(...pose(x, y, z), ...rest); },
    addCapsule(ax, ay, az, bx, by, bz, ...rest) { raw.addCapsule(...pose(ax, ay, az), ...pose(bx, by, bz), ...rest); },
    addTri(ax, ay, az, bx, by, bz, cx, cy, cz, ...rest) { raw.addTri(...pose(ax, ay, az), ...pose(bx, by, bz), ...pose(cx, cy, cz), ...rest); }
  };
  const sc = e.isElite ? 1.18 : 1.0;

  if (buildExtendedMob3D(buf, e, elapsed, { yaw, bob, stride, sc, flash, gait, move, windAmount, strikeAmount, impact, progress, legCycle })) return;

  if (e.kind === 'skeleton' || e.kind === 'skeleton_archer') {
    const boneBright = flash ? matRgb(1, 1, 1, 6, 0.85) : isStunned ? matRgb(1, 0.92, 0.4, 6) : matRgb(0.96, 0.98, 1.0, 6);
    const boneDark = flash ? matRgb(1, 1, 1, 6, 0.85) : matRgb(0.62, 0.7, 0.82, 6);
    const ironRust = e.isElite ? matRgb(0.88, 0.7, 0.28, 2, 0.22) : matRgb(0.54, 0.6, 0.7, 2);
    const eyeGlow = matRgb(1.0, 0.28, 0.2, 2, 0.95);
    const cloakMat = e.isElite ? matRgb(0.55, 0.14, 0.22, 1) : matRgb(0.28, 0.34, 0.48, 1);

    const flap = Math.sin(elapsed * 4.2 + (e.phase || 0)) * 2.2;
    addBoneRot(buf, -1.5, 0, 21.5 + bob, -8.5, flap * 0.5, 5.5, 4.2, 3.2, cloakMat, yaw);

    const footL = legCycle(0), footR = legCycle(Math.PI);
    const kxL = footL.x * .45 + footL.lift * .4, kxR = footR.x * .45 + footR.lift * .4;
    const fzL = footL.lift, fzR = footR.lift;
    addBoneRot(buf, 0, -3.1, 12.2 + bob, kxL, -3.3, 6.2 + bob * 0.5 + fzL * 0.6, 1.75, 1.45, boneDark, yaw);
    addBoneRot(buf, kxL, -3.3, 6.2 + bob * 0.5 + fzL * 0.6, footL.x, -3.3, fzL + 0.9, 1.45, 1.25, boneDark, yaw);
    addBoxRot(buf, footL.x + 1.0, -3.3, fzL + 0.65, 1.7, 1.2, 0.85, boneBright, yaw);

    addBoneRot(buf, 0, 3.1, 12.2 + bob, kxR, 3.3, 6.2 + bob * 0.5 + fzR * 0.6, 1.75, 1.45, boneBright, yaw);
    addBoneRot(buf, kxR, 3.3, 6.2 + bob * 0.5 + fzR * 0.6, footR.x, 3.3, fzR + 0.9, 1.45, 1.25, boneBright, yaw);
    addBoxRot(buf, footR.x + 1.0, 3.3, fzR + 0.65, 1.7, 1.2, 0.85, boneBright, yaw);

    addEllipRot(buf, 0, 0, 12.6 + bob, 3.4, 4.4, 2.2, boneDark, yaw);
    addBoneRot(buf, -0.5, 0, 12.8 + bob, 0, 0, 23.0 + bob, 2.3, 2.0, boneDark, yaw);
    // Individual carved ribcage arches + collar armor
    for (let rib = 0; rib < 3; rib++) {
      const rz = 16.0 + rib * 2.2 + bob;
      addBoxRot(buf, 0.8, 0, rz, 3.2, 4.6 - rib * 0.2, 0.7, boneBright, yaw);
    }
    addBoxRot(buf, 0.2, 0, 22.0 + bob, 2.8, 5.4, 1.6, ironRust, yaw);
    addEllipRot(buf, 0.4, -5.4, 21.9 + bob, 2.8, 2.6, 2.4, ironRust, yaw);
    addEllipRot(buf, 0.4, 5.4, 21.9 + bob, 2.8, 2.6, 2.4, ironRust, yaw);

    addEllipRot(buf, 0.6, 0, 27.4 + bob, 4.6, 4.3, 4.5, boneBright, yaw);
    addBoxRot(buf, 2.8, 0, 24.4 + bob, 2.5, 2.8, 1.5, boneDark, yaw);
    addBoxRot(buf, 4.6, -1.6, 27.4 + bob, 1.25, 1.25, 1.25, eyeGlow, yaw);
    addBoxRot(buf, 4.6, 1.6, 27.4 + bob, 1.25, 1.25, 1.25, eyeGlow, yaw);
    if (e.isElite) {
      addBoxRot(buf, 0.6, 0, 32.0 + bob, 3.6, 3.6, 1.3, matRgb(1.0, 0.82, 0.26, 2, 0.65), yaw);
      addBoneRot(buf, 0.6, -2.4, 32.5 + bob, 0.6, -3.4, 36.2 + bob, 0.9, 0.35, matRgb(1.0, 0.82, 0.26, 2, 0.65), yaw);
      addBoneRot(buf, 0.6, 2.4, 32.5 + bob, 0.6, 3.4, 36.2 + bob, 0.9, 0.35, matRgb(1.0, 0.82, 0.26, 2, 0.65), yaw);
    }

    const windLift = windAmount * 7.5 - impact * 4.5;
    if (e.kind === 'skeleton_archer') {
      const wood = matRgb(0.72, 0.48, 0.24, 1);
      addBoneRot(buf, 0.4, -4.8, 21.4 + bob, 5.8, -1.8, 20.4 + bob, 1.45, 1.2, boneBright, yaw);
      addBoneRot(buf, 0.4, 4.8, 21.4 + bob, 3.8, 1.4, 20.2 + bob, 1.45, 1.2, boneBright, yaw);
      addBoneRot(buf, 6.2, -1.4, 12.5 + bob, 8.4, -1.4, 20.2 + bob, 1.2, 1.0, wood, yaw);
      addBoneRot(buf, 8.4, -1.4, 20.2 + bob, 6.2, -1.4, 28.0 + bob, 1.2, 1.0, wood, yaw);
      addBoneRot(buf, 5.8, -1.4, 12.8 + bob, 5.8, -1.4, 27.6 + bob, 0.65, 0.65, boneBright, yaw);
      addBoneRot(buf, 3.5, -1.2, 20.2 + bob, 12.2, -1.4, 20.4 + bob, 0.85, 0.55, matRgb(0.55, 0.95, 1.0, 2, 0.6), yaw);
    } else {
      addBoneRot(buf, 0.4, -4.8, 21.4 + bob, 3.6, -6.0, 17.6 + bob, 1.45, 1.2, boneBright, yaw);
      addEllipRot(buf, 4.6, -6.6, 17.6 + bob, 1.4, 3.8, 4.0, ironRust, yaw);
      addBoneRot(buf, 0.4, 4.8, 21.4 + bob, 5.0, 5.2, 18.4 + bob + windLift * 0.4, 1.5, 1.25, boneBright, yaw);
      addBoneRot(buf, 5.0, 3.6, 18.4 + bob + windLift * 0.4, 5.0, 6.8, 18.4 + bob + windLift * 0.4, 0.95, 0.95, ironRust, yaw);
      addBoneRot(buf, 5.0, 5.2, 18.4 + bob + windLift * 0.4, 15.6, 3.6, 22.8 + bob + windLift, 1.45, 0.65, matRgb(0.88, 0.92, 1.0, 2, 0.25), yaw);
    }
  } else if (e.kind === 'wolf') {
    const furDark = flash ? matRgb(1, 1, 1, 4, 0.8) : matRgb(0.38, 0.44, 0.58, 4);
    const furRim = flash ? matRgb(1, 1, 1, 4, 0.8) : e.isElite ? matRgb(0.9, 0.86, 0.98, 4) : matRgb(0.76, 0.84, 0.96, 4);
    const fangMat = matRgb(0.98, 0.99, 1.0, 6);
    const zBody = 10.2 + bob * 0.8;

    for (const side of [-1, 1]) {
      const fore = legCycle(side < 0 ? 0 : Math.PI, 5.1, 3.8, .49), rear = legCycle((side < 0 ? 0 : Math.PI) + Math.PI, 5.1, 3.5, .49);
      const pF = fore.x, pB = rear.x;
      addBoneRot(buf, 6.8, side * 3.4, zBody - 1, 6.4 + pF * 0.5, side * 3.6, 4.8 + fore.lift * .5, 2.2, 1.6, furDark, yaw);
      addBoneRot(buf, 6.4 + pF * 0.5, side * 3.6, 4.8 + fore.lift * .5, 7.0 + pF, side * 3.6, fore.lift + 0.8, 1.6, 1.25, furRim, yaw);
      addBoneRot(buf, -6.8, side * 3.4, zBody - 1, -8.0 + pB * 0.5, side * 3.6, 5.0 + rear.lift * .5, 2.3, 1.6, furDark, yaw);
      addBoneRot(buf, -8.0 + pB * 0.5, side * 3.6, 5.0 + rear.lift * .5, -6.6 + pB, side * 3.6, rear.lift + 0.8, 1.6, 1.25, furRim, yaw);
    }
    addEllipRot(buf, -5.0, 0, zBody, 7.2 * sc, 4.8 * sc, 5.0 * sc, furDark, yaw, 0, 0, 0, 0.38);
    addEllipRot(buf, 5.0, 0, zBody + 1.4, 6.6 * sc, 5.2 * sc, 5.4 * sc, furRim, yaw, 0, 0, 0, 0.45);
    addEllipRot(buf, 9.0, 0, zBody + 3.4, 4.2 * sc, 3.6 * sc, 3.5 * sc, furRim, yaw, 0, 0, 0, 0.35);
    addBoneRot(buf, 9.4, 0, zBody + 3.2, 16.5, 0, zBody + 2.4, 3.1, 1.55, furRim, yaw);
    addBoneRot(buf, 9.8, 0, zBody + 1.8, 15.6, 0, zBody + 1.4, 2.2, 1.2, furDark, yaw);
    addBoxRot(buf, 14.8, -1.0, zBody + 2.1, 0.7, 0.55, 0.95, fangMat, yaw);
    addBoxRot(buf, 14.8, 1.0, zBody + 2.1, 0.7, 0.55, 0.95, fangMat, yaw);
    addBoneRot(buf, 9.0, -2.5, zBody + 5.0, 8.4, -3.2, zBody + 9.4, 1.45, 0.5, furRim, yaw);
    addBoneRot(buf, 9.0, 2.5, zBody + 5.0, 8.4, 3.2, zBody + 9.4, 1.45, 0.5, furRim, yaw);
    addBoxRot(buf, 12.0, -1.8, zBody + 3.8, 1.0, 0.9, 0.9, matRgb(1.0, 0.25, 0.22, 2, 0.95), yaw);
    addBoxRot(buf, 12.0, 1.8, zBody + 3.8, 1.0, 0.9, 0.9, matRgb(1.0, 0.25, 0.22, 2, 0.95), yaw);
    addBoneRot(buf, -10.8, 0, zBody + 1.2, -15.4, Math.sin(elapsed * 2.2 + gait * .6 - .8) * 1.4, zBody + 0.6, 2.7, 1.9, furDark, yaw);
    addBoneRot(buf, -15.4, Math.sin(elapsed * 2.2 + gait * .6 - .8) * 1.4, zBody + 0.6, -19.6, Math.sin(elapsed * 2.2 + gait * .6 - .8) * 2.6, zBody - 1.8, 2.1, 1.1, furRim, yaw);
  } else if (e.kind === 'bog_stalker') {
    const hideDark = flash ? matRgb(1, 1, 1, 3, 0.85) : matRgb(0.24, 0.4, 0.28, 3);
    const mossCap = flash ? matRgb(1, 1, 1, 5, 0.85) : matRgb(0.35, 0.51, 0.31, 5);
    const eyeAmber = matRgb(1.0, 0.74, 0.18, 2, 0.95);
    for (const side of [-1, 1]) {
      const foot = legCycle(side < 0 ? 0 : Math.PI, 3.8, 2.7, .65);
      const kneeX = foot.x * .45 + foot.lift * .4, kneeZ = 12 * .5 + foot.lift * .5;
      addBoneRot(buf, 0, side * 4.4, 12 + bob, kneeX, side * 4.6, kneeZ, 3.2, 2.6, hideDark, yaw);
      addBoneRot(buf, kneeX, side * 4.6, kneeZ, foot.x, side * 4.6, 1.2 + foot.lift, 2.6, 2.08, hideDark, yaw);
    }
    addEllipRot(buf, 0, 0, 19 + bob, 6.8 * sc, 8.2 * sc, 7.6 * sc, hideDark, yaw);
    addEllipRot(buf, 0.6, 0, 24.5 + bob, 6.0 * sc, 7.4 * sc, 3.8 * sc, mossCap, yaw);
    addEllipRot(buf, 0, -9.2, 23 + bob, 4.4 * sc, 4.2 * sc, 4.2 * sc, mossCap, yaw);
    addEllipRot(buf, 0, 9.2, 23 + bob, 4.4 * sc, 4.2 * sc, 4.2 * sc, mossCap, yaw);
    addEllipRot(buf, 3.2, 0, 27 + bob, 4.4, 4.0, 4.2, hideDark, yaw);
    addBoxRot(buf, 7.2, -1.6, 27.2 + bob, 1.0, 1.0, 1.0, eyeAmber, yaw);
    addBoxRot(buf, 7.2, 1.6, 27.2 + bob, 1.0, 1.0, 1.0, eyeAmber, yaw);
    const smash = windAmount * 9 - impact * 5;
    addBoneRot(buf, 1, -9.5, 22 + bob, 6, -10.5, 11 + bob, 2.8, 3.2, hideDark, yaw);
    addBoneRot(buf, 1, 9.5, 22 + bob, 8, 10.5, 13 + bob + smash, 3.0, 3.8, mossCap, yaw);
    // Fungal shelf plates, hanging reeds and a tusked face distinguish the swamp brute.
    for (const side of [-1, 1]) {
      addBoneRot(buf, 5.6, side * 2.5, 24.5 + bob, 8.4, side * 3.4, 28.5 + bob, 1.0, 0.3, matRgb(0.68, 0.64, 0.39, 6), yaw);
      addBoneRot(buf, -1.4, side * 10, 24 + bob, 0.7, side * 12.4, 15 + bob, 0.7, 0.3, mossCap, yaw);
      for (let cap = 0; cap < 2; cap++) {
        addEllipRot(buf, -2 + cap * 4, side * (7.2 + cap), 27.1 + bob, 2.0, 2.2, 0.8, matRgb(0.57, 0.55, 0.31, 5), yaw);
      }
      const foot = legCycle(side < 0 ? 0 : Math.PI, 3.8, 2.7, .65);
      addEllipRot(buf, foot.x + 1.4, side * 4.6, 1 + foot.lift, 3.4, 2.4, 1.2, hideDark, yaw);
    }
  } else if (e.kind === 'ash_wraith') {
    const hz = 7 + Math.sin(elapsed * 3.4 + (e.phase || 0)) * 2.5;
    const shroud = flash ? matRgb(1, 1, 1, 1, 0.85) : matRgb(0.32, 0.24, 0.68, 1);
    const soul = matRgb(0.45, 0.94, 1.0, 2, 0.95);
    const skull = matRgb(0.92, 0.96, 1.0, 6);
    addBoneRot(buf, 0, 0, hz + 16, -2, 0, hz + 2, 4.5, 7.6, shroud, yaw);
    addEllipRot(buf, 2.2, 0, hz + 17, 3.0, 3.2, 3.6, soul, yaw);
    addEllipRot(buf, 0.5, 0, hz + 25, 4.4, 4.0, 4.6, shroud, yaw);
    addEllipRot(buf, 2.6, 0, hz + 25, 3.2, 3.0, 3.4, skull, yaw);
    addBoxRot(buf, 5.4, -1.3, hz + 25.2, 0.9, 0.9, 0.9, soul, yaw);
    addBoxRot(buf, 5.4, 1.3, hz + 25.2, 0.9, 0.9, 0.9, soul, yaw);
    addBoneRot(buf, 1, -7, hz + 20, 9, -8, hz + 16 + (windAmount * 6 - impact * 2), 1.8, 0.8, soul, yaw);
    addBoneRot(buf, 1, 7, hz + 20, 9, 8, hz + 16 + (windAmount * 6 - impact * 2), 1.8, 0.8, soul, yaw);
    for (let strip = -2; strip <= 2; strip++) {
      const flap = Math.sin(elapsed * 4.5 + strip + (e.phase || 0)) * 1.6;
      addTriRot(buf, -1, strip * 2, hz + 13, 2, strip * 2 + 1.8, hz + 13,
        -5 + flap, strip * 3, hz - 3 + Math.abs(strip), shroud, yaw);
    }
    addBoneRot(buf, -2.1, 0, hz + 19, -2.1, 0, hz + 28, 0.7, 0.7, skull, yaw);
    for (const side of [-1, 1]) {
      for (let finger = 0; finger < 2; finger++) {
        addBoneRot(buf, 9, side * 8, hz + 16 + (windAmount * 6 - impact * 2), 13 + finger,
          side * (7.4 + finger * 1.3), hz + 12 + (windAmount * 6 - impact * 2), 0.55, 0.2, skull, yaw);
      }
    }
  } else if (e.kind === 'crimson_gargoyle') {
    const rock = flash ? matRgb(1, 1, 1, 3, 0.85) : matRgb(0.48, 0.44, 0.56, 3);
    const ruby = matRgb(1.0, 0.24, 0.3, 2, 0.92);
    const wingZ = Math.sin(elapsed * 2.1 + gait * .7 - .4) * (1.4 + move * 2.6) + windAmount * 3 - impact * 3;
    for (const side of [-1, 1]) {
      const foot = legCycle(side < 0 ? 0 : Math.PI, 3.8, 2.7, .65);
      const kneeX = foot.x * .45 + foot.lift * .4, kneeZ = 12 * .5 + foot.lift * .5;
      addBoneRot(buf, 0, side * 4, 12 + bob, kneeX, side * 4.4, kneeZ, 2.6, 1.8, rock, yaw);
      addBoneRot(buf, kneeX, side * 4.4, kneeZ, foot.x, side * 4.4, 1.2 + foot.lift, 1.8, 1.4400000000000002, rock, yaw);
    }
    addEllipRot(buf, 0, 0, 19 + bob, 5.2, 6.0, 6.8, rock, yaw);
    addEllipRot(buf, 1.5, 0, 27.5 + bob, 4.2, 3.8, 4.0, rock, yaw);
    addBoneRot(buf, 1, -2.6, 30 + bob, -3.5, -5.8, 36 + bob, 1.4, 0.45, rock, yaw);
    addBoneRot(buf, 1, 2.6, 30 + bob, -3.5, 5.8, 36 + bob, 1.4, 0.45, rock, yaw);
    addBoxRot(buf, 5.2, -1.5, 27.5 + bob, 1.0, 1.0, 1.0, ruby, yaw);
    addBoxRot(buf, 5.2, 1.5, 27.5 + bob, 1.0, 1.0, 1.0, ruby, yaw);
    for (const side of [-1, 1]) {
      addTriRot(buf, -1, side * 5, 22 + bob, -4, side * 20, 31 + wingZ, -9, side * 14, 16 + wingZ * 0.5, rock, yaw);
      addBoneRot(buf, -1, side * 5, 22 + bob, -4, side * 20, 31 + wingZ, 1.8, 0.8, ruby, yaw);
    }
    const tail = Math.sin(elapsed * 2 + gait * .5 - .8) * (1.2 + move * 1.3);
    addBoneRot(buf, -4, 0, 16 + bob, -12, tail, 8, 1.7, 1.0, rock, yaw);
    addBoneRot(buf, -12, tail, 8, -17, tail + 2, 12, 1.0, 0.3, rock, yaw);
    for (const side of [-1, 1]) {
      addBoneRot(buf, 0, side * 5.5, 23 + bob, 7, side * 8, 14 + bob, 1.9, 1.2, rock, yaw);
      addBoneRot(buf, 7, side * 8, 14 + bob, 10.5, side * 9, 11 + bob, 1.1, 0.3, rock, yaw);
      const foot = legCycle(side < 0 ? 0 : Math.PI, 3.8, 2.7, .65);
      for (let toe = 0; toe < 2; toe++) addBoneRot(buf, foot.x + 1, side * 4.4 + toe, 1 + foot.lift, foot.x + 5, side * 4.4 + toe, .4 + foot.lift, .6, .2, rock, yaw);
      addBoneRot(buf, 4.7, side * 3, 20 + bob, 4.5, side * 2.5, 25 + bob, 0.5, 0.5, ruby, yaw);
    }
  } else if (e.kind === 'iron_sentinel') {
    const steel = flash ? matRgb(1, 1, 1, 2, 0.85) : matRgb(0.72, 0.8, 0.9, 2);
    const brass = matRgb(0.70, 0.58, 0.34, 2, 0.06);
    const core = matRgb(0.36, 0.92, 1.0, 2, 0.95);
    for (const side of [-1, 1]) {
      const foot = legCycle(side < 0 ? 0 : Math.PI, 3.8, 2.7, .65);
      const kneeX = foot.x * .45 + foot.lift * .4, kneeZ = 13 * .5 + foot.lift * .5;
      addBoneRot(buf, 0, side * 4.5, 13 + bob, kneeX, side * 4.8, kneeZ, 2.8, 2.4, steel, yaw);
      addBoneRot(buf, kneeX, side * 4.8, kneeZ, foot.x, side * 4.8, 1.2 + foot.lift, 2.4, 1.92, steel, yaw);
    }
    addBoxRot(buf, 0, 0, 20 + bob, 5.4, 7.2, 7.6, steel, yaw);
    addEllipRot(buf, 5.2, 0, 21 + bob, 2.4, 2.6, 2.8, core, yaw);
    addEllipRot(buf, 0.4, -9, 25 + bob, 3.8, 3.6, 3.4, brass, yaw);
    addEllipRot(buf, 0.4, 9, 25 + bob, 3.8, 3.6, 3.4, brass, yaw);
    addEllipRot(buf, 0.8, 0, 29.5 + bob, 3.8, 3.6, 4.2, steel, yaw);
    addBoxRot(buf, 4.4, 0, 29.5 + bob, 1.0, 2.8, 0.9, core, yaw);
    addBoneRot(buf, 1, 9, 23 + bob, 8, 9.5, 16 + bob + (windAmount * 8 - impact * 4), 2.2, 1.8, steel, yaw);
    addBoxRot(buf, 11, 9.5, 22 + bob + (windAmount * 8 - impact * 4), 2.8, 1.4, 5.6, brass, yaw);
    addBoneRot(buf, 0, -8, 23 + bob, 5, -10, 16 + bob, 2.3, 1.8, steel, yaw);
    addBoxRot(buf, 6, -10, 18 + bob, 1.3, 3.4, 6.6, steel, yaw, 0, 0, 0, 0.15);
    addBoxRot(buf, 7.1, -10, 18 + bob, 0.35, 0.6, 4.4, brass, yaw, 0, 0, 0, 0.15);
    for (const side of [-1, 1]) {
      addBoxRot(buf, 1, side * 5, 12 + bob, 3.5, 2.1, 2.1, brass, yaw);
      const foot = legCycle(side < 0 ? 0 : Math.PI, 3.8, 2.7, .65);
      addEllipRot(buf, foot.x + 1, side * 4.8, 1 + foot.lift, 3.1, 2.5, 1.1, steel, yaw);
      for (const height of [18, 23]) addEllipRot(buf, 5.5, side * 4.5, height + bob, 0.55, 0.55, 0.55, brass, yaw);
    }
  } else {
    const bark = flash ? matRgb(1, 1, 1, 1, 0.85) : matRgb(0.46, 0.3, 0.18, 1);
    const leaf = matRgb(0.31, 0.48, 0.29, 5);
    const heart = matRgb(0.45, 1.0, 0.56, 2, 0.92);
    for (const side of [-1, 1]) {
      const foot = legCycle(side < 0 ? 0 : Math.PI, 3.8, 2.7, .65);
      const kneeX = foot.x * .45 + foot.lift * .4, kneeZ = 12 * .5 + foot.lift * .5;
      addBoneRot(buf, 0, side * 4.4, 12 + bob, kneeX, side * 5.0, kneeZ, 2.8, 2.2, bark, yaw);
      addBoneRot(buf, kneeX, side * 5.0, kneeZ, foot.x, side * 5.0, 1.2 + foot.lift, 2.2, 1.7600000000000002, bark, yaw);
    }
    addBoneRot(buf, 0, 0, 12 + bob, 0, 0, 27 + bob, 5.6, 4.2, bark, yaw);
    addEllipRot(buf, 3.8, 0, 20 + bob, 2.4, 2.4, 2.6, heart, yaw);
    addEllipRot(buf, 0, 0, 30 + bob, 7.6, 7.6, 5.4, leaf, yaw);
    addEllipRot(buf, -2, -5, 28 + bob, 4.5, 4.5, 4.0, leaf, yaw);
    addEllipRot(buf, 2, 5, 28 + bob, 4.5, 4.5, 4.0, leaf, yaw);
    addBoneRot(buf, 1, -6.5, 22 + bob, 8, -8, 13 + bob + (windAmount * 7 - impact * 3), 2.4, 1.4, bark, yaw);
    addBoneRot(buf, 1, 6.5, 22 + bob, 8, 8, 13 + bob + (windAmount * 7 - impact * 3), 2.4, 1.4, bark, yaw);
    for (const side of [-1, 1]) {
      addBoneRot(buf, -1, side * 3.5, 31 + bob, -4, side * 8, 37 + bob, 1.1, 0.4, bark, yaw);
      addBoneRot(buf, -3, side * 6.5, 35 + bob, 1, side * 10, 38 + bob, 0.65, 0.2, bark, yaw);
      for (let claw = 0; claw < 3; claw++) addBoneRot(buf, 8, side * 8, 13 + bob + (windAmount * 7 - impact * 3),
        12 + claw * 0.5, side * (6.3 + claw * 1.5), 9 + bob + (windAmount * 7 - impact * 3), 0.7, 0.25, bark, yaw);
    }
  }
}

const ADVENTURER_STYLES = [
  { hex: '#9cb4cc', trim: '#f8fafc', dark: [0.5, 0.08, 0.16], bright: [0.95, 0.22, 0.3], coat: [0.9, 0.94, 1.0] },
  { hex: '#6da876', trim: '#e6f5d0', dark: [0.1, 0.38, 0.2], bright: [0.28, 0.84, 0.42], coat: [0.64, 0.46, 0.3] },
  { hex: '#c89b3c', trim: '#fff1b8', dark: [0.46, 0.22, 0.08], bright: [0.98, 0.56, 0.18], coat: [0.95, 0.9, 0.82] },
  { hex: '#7b78c9', trim: '#d8e4ff', dark: [0.24, 0.16, 0.54], bright: [0.54, 0.44, 0.98], coat: [0.36, 0.38, 0.48] },
  { hex: '#64a8be', trim: '#dff9ff', dark: [0.08, 0.32, 0.48], bright: [0.3, 0.82, 0.96], coat: [0.82, 0.88, 0.95] }
];

export function buildAdventurer3D(buf, p, elapsed) {
  const st = ADVENTURER_STYLES[(p.styleIdx || 0) % ADVENTURER_STYLES.length];
  buildHeroKnight3D(buf, {
    facing: p.dirX < -0.2 ? 'left' : 'right',
    headingYaw: p.visualYaw ?? Math.atan2(p.dirY ?? 0, p.dirX ?? 1),
    isMounted: p.mounted,
    isMoving: p.moving,
    gaitPhase: p.visualGaitPhase ?? elapsed * 7 + (p.phase || 0),
    moveBlend: p.visualMove,
    turnLean: p.turnLean,
    gallopBlend: 0.4,
    slashProgress: p.slashTimer > 0 ? 1 - p.slashTimer / 0.25 : 0,
    swordFx: p.swordFx,
    armorMaterial: { id: p.styleIdx === 2 ? 'emberstone' : 'steel', hex: st.hex, trim: st.trim, halo: true },
    cloakTone: {
      dark: matRgb(st.dark[0], st.dark[1], st.dark[2], 1),
      bright: matRgb(st.bright[0], st.bright[1], st.bright[2], 1, 0.14),
      barding: matRgb(st.bright[0] * 0.72, st.bright[1] * 0.72, st.bright[2] * 0.72, 1)
    },
    mountCoat: {
      body: matRgb(st.coat[0] * 0.92, st.coat[1] * 0.92, st.coat[2] * 0.92, 4),
      chest: matRgb(st.coat[0], st.coat[1], st.coat[2], 4),
      shadow: matRgb(st.coat[0] * 0.65, st.coat[1] * 0.65, st.coat[2] * 0.65, 4)
    },
    elapsed,
    showMountBody: p.mounted,
    showRiderBody: true
  });
}


/**
 * Volumetric articulated models for the eight world bosses.
 * Features real 3D height (Z), fur/stone/plate surface normals, Z-buffered self-occlusion,
 * and animated multi-pose state machines (idle / walk / windup / special_windup / strike / special / stagger).
 */
export function buildBoss3D(buf, e, elapsed) {
  const state = e.animState || (e.stunTimer > 0 ? 'stagger' : e.windup > 0 ? 'windup' : e.moving ? 'walk' : 'idle');
  const stunned = e.stunTimer > 0 || state === 'stagger';
  const wind = state === 'windup' || state === 'special_windup' || e.windup > 0;
  const charge = state === 'special_windup';
  const strike = state === 'strike';
  const special = state === 'special';
  const attack = strike || special;
  const move = clamp(e.visualMove ?? (e.moving ? 1 : 0), 0, 1);
  const gait = e.visualGaitPhase ?? (elapsed * 8 + (e.phase || 0));
  const windAmount = clamp(e.visualWindup ?? (wind ? 1 : 0), 0, 1);
  const strikeAmount = clamp(e.visualStrike ?? (attack ? 1 : 0), 0, 1);
  const specialAmount = clamp(e.visualSpecial ?? (special || charge ? 1 : 0), 0, 1);
  const progress = clamp(e.visualAttackProgress ?? (attack ? 1 - (e.strikeTimer || 0) / .44 : strikeAmount > 0 ? 1 : 0), 0, 1);
  const impact = Math.sin(progress * Math.PI) * strikeAmount;
  const flash = e.hitFlash > 0;
  const phase = Math.max(e.enraged ? 2 : 1, clamp(Number(e.bossPhase || e.combatPhase) || 1, 1, 3));
  const yaw = (e.visualYaw ?? Math.atan2(e.dirY ?? 0, e.dirX ?? 1)) + (stunned ? Math.sin(elapsed * 18) * .16 : 0);
  const bob = e.alive === false ? 0 : Math.sin(elapsed * 2.5 + (e.phase || 0)) * .35 + Math.cos(gait * 2) * move * .7;
  const stride = Math.sin(gait) * 5 * move;
  const upright = ['warden_boss','lich_boss','golem_boss','reaper_boss','behemoth_boss'].includes(e.kind);
  // A soft spine carries weight from planted feet through the pelvis to delayed head motion.
  // Endpoint deformation articulates capsules too; it does not bob an entire rigid statue.
  const posture = (x, y, z) => {
    if (!upright) return [x, y, z];
    const w=clamp((z-18)/40,0,1), softness=w*w*(3-2*w), head=z>62?.72:1;
    const twist=(Math.sin(gait)*move*.055 + windAmount*-.10 + impact*.17)*softness*head;
    const c=Math.cos(twist),s=Math.sin(twist);
    const lean=(-2.2*windAmount+6*impact+Math.sin(elapsed*2.2)*.25)*softness;
    const shift=Math.sin(gait)*move*1.3*softness;
    return [x*c-y*s+lean,x*s+y*c+shift,z-Math.abs(Math.sin(gait))*move*.5*softness];
  };
  const E = (x, y, z, rx, ry, rz, m, fur = 0) => { const p=posture(x,y,z); addEllipRot(buf, ...p, rx, ry, rz, m, yaw, 0, 0, 0, fur); };
  const B = (ax, ay, az, bx, by, bz, ra, rb, m) => addBoneRot(buf, ...posture(ax,ay,az), ...posture(bx,by,bz), ra, rb, m, yaw);
  const Q = (x, y, z, hx, hy, hz, m, angle = 0) => addBoxRot(buf, ...posture(x,y,z), hx, hy, hz, m, yaw, 0, 0, 0, angle);
  const T = (ax, ay, az, bx, by, bz, cx, cy, cz, m) => addTriRot(buf, ...posture(ax,ay,az), ...posture(bx,by,bz), ...posture(cx,cy,cz), m, yaw);
  const weaponAngle = (idle, ready, finish, turns = 2.2) => {
    const pattern = (Number(e.attackPattern) || 0) % 2;
    const recovery = lerp(ready - pattern*.18, finish + pattern*.3, progress*progress*(3-2*progress));
    const sweep = lerp(recovery, ready+progress*Math.PI*turns, specialAmount);
    return lerp(idle+(ready-idle)*windAmount,sweep,strikeAmount);
  };
  const M = (r, g, b, type = 2, glow = 0, bias = 1) => flash
    ? matRgb(.94, .97, 1, type, .48, bias)
    : matRgb(r, g, b, type, Math.min(.86, glow + (glow > 0 ? (phase - 1) * .065 : 0)), bias);
  // Four triangular facets give crystals sharp edges instead of luminous bubbles.
  const crystal = (x, y, z, r, h, m) => {
    T(x-r,y,z,x,y-r,z,x,y,z+h,m); T(x,y-r,z,x+r,y,z,x,y,z+h,m);
    T(x+r,y,z,x,y+r,z,x,y,z+h,m); T(x,y+r,z,x-r,y,z,x,y,z+h,m);
  };
  const ring = (x, y, z, ry, rz, m, count = 18, rotation = 0, thickness = .48) => {
    for (let n = 0; n < count; n++) {
      const a = n * Math.PI * 2 / count + rotation, b = a + Math.PI * 2 / count;
      B(x,y+Math.cos(a)*ry,z+Math.sin(a)*rz,x,y+Math.cos(b)*ry,z+Math.sin(b)*rz,thickness,thickness,m);
    }
  };

  if (e.kind === 'lich_boss' && (e.visualVariant === 'archivist' || String(e.id || '').startsWith('archive_'))) {
    buildArchivist3D(buf, e, elapsed, { yaw, bob, flash, isWindup: wind, isStrike: strike, isSpecial: special, phase });
    return;
  }

  if (e.kind === 'spider_boss') {
    // Dusk Widow: a black-violet royal carapace, eight knife legs and a scarlet hourglass.
    const shell = M(.22,.16,.32,7), plate = M(.45,.31,.53,7), edge = M(.70,.56,.68);
    const underside = M(.14,.15,.22,7), silk = M(.68,.77,.88,1,.04,.72);
    const ruby = M(.84,.12,.31,8,.18), eye = M(1,.63,.31,8,.62), fang = M(.82,.77,.65,6);
    const lunge = impact * 11 - windAmount * 3;
    const z = 17 + bob * .5;
    E(-15+lunge,0,z+3,18,12,12,shell,.18);
    E(-15+lunge,0,z+9,13.2,9.8,6.2,plate);
    E(7+lunge,0,z-2,10,8,7,underside);
    E(8+lunge,0,z+2,8.3,7.5,3.8,plate);
    B(-6+lunge,0,z,1+lunge,0,z,3.8,4.1,shell);
    for (let band = 0; band < 4; band++) {
      const x = -26 + band * 7 + lunge, h = z + 11.5 - Math.abs(band-1.6)*1.4;
      for (const side of [-1,1]) B(x,0,h,x+2.6,side*9,h-4,.55,.3,edge);
    }
    T(-24+lunge,-4.5,z+13,-24+lunge,4.5,z+13,-16+lunge,0,z+15,ruby);
    T(-9+lunge,-4.5,z+12.5,-9+lunge,4.5,z+12.5,-16+lunge,0,z+15,ruby);
    for (const side of [-1,1]) {
      for (let i = 0; i < 4; i++) {
        const rootX = 12-i*6+lunge;
        const wave = Math.sin(gait + i*1.7 + side*1.5);
        const step = wave*4*move + Math.sin(elapsed*2.1+i)*.35*(1-move);
        const lift = (i === 0 ? 17*windAmount + 12*(1-progress)*strikeAmount : 0) + Math.max(0,wave)*move*3.1;
        const kneeX = rootX + (1.5-i)*7 + step;
        const kneeY = side * (23 + (i===1 || i===2 ? 3 : 0));
        const toeX = rootX + (1.5-i)*13 + step;
        B(rootX,side*6,z,kneeX,kneeY,27+lift,2.3,1.7,plate);
        B(kneeX,kneeY,27+lift,toeX,side*(39+(i%2)*3),lift+1,1.65,.48,shell);
        B(toeX,side*(39+(i%2)*3),lift+1,toeX+3,side*(41+(i%2)*3),.5+lift,.55,.08,fang);
        B(kneeX,kneeY,27+lift,kneeX-2,side*(Math.abs(kneeY)+3),31+lift,1.0,.08,edge);
      }
      B(14+lunge,side*5.5,z-1,20+lunge,side*(10+windAmount*3),z-5,1.8,1.0,plate);
      B(17+lunge,side*3.4,z,24+lunge,side*4.6,z-5,2.1,1.2,fang);
      B(24+lunge,side*4.6,z-5,22+lunge,side*3.2,z-11,1.2,.08,fang);
      for (let crown = 0; crown < 3; crown++) {
        const cx=3+crown*4+lunge;
        B(cx,side*5,z+5,cx-2,side*(8-crown),z+11+crown,1.2,.12,edge);
      }
      for (let n=0;n<4;n++) E(16.8+lunge-n*.9,side*(1.4+n*1.4),z+2.6+n*.8,.85,.85,.85,eye);
      B(-31+lunge,side*2,z-4,-39+lunge,side*4,z-8,1.6,.6,shell);
      B(-38+lunge,side*3.8,z-8,-46+lunge,side*(6+Math.sin(elapsed*2)),3,.38,.15,silk);
    }
    return;
  }

  if (e.kind === 'warden_boss') {
    // Malakor: long articulated plate, a royal mantle and a physical crescent halberd.
    const steel=M(.61,.70,.78), dark=M(.15,.21,.29), trim=M(.87,.68,.34);
    const cloak=M(.34,.055,.13,1), lining=M(.64,.13,.21,1), bone=M(.82,.80,.69,6), coal=M(1,.32,.13,8,.55);
    const z=bob, sway=Math.sin(elapsed*3)*2;
    for (const side of [-1,1]) {
      T(-3,side*8.4,48+z,-5,0,47+z,-18,side*(11+sway),3,cloak);
      T(-5,0,47+z,-18,side*(11+sway),3,-27,side*4+sway,8,lining);
      const step = stride * side, lift=Math.max(0,Math.cos(gait+(side>0?0:Math.PI)))*move*3.4;
      B(0,side*5,28+z,step*.45+1.5,side*5.5,15+lift*.4,2.9,2.5,dark);
      E(step*.45+2.5,side*5.5,15+lift*.4,3.2,2.7,2.6,steel);
      B(step*.45+1.5,side*5.5,14+lift*.4,step,side*5.8,3+lift,2.45,1.9,steel);
      Q(step+2,side*5.8,2+lift,4.4,2.3,2,dark);
      B(step+2,side*5.8,5+lift,step*.45+3,side*5.5,13+lift*.4,.5,.55,trim);
      Q(0,side*4.9,28+z,3.5,2,6,steel,side*.13);
    }
    E(0,0,37+z,5.7,7,10,steel); E(-1,0,30+z,4.8,5.6,4.4,dark);
    for (const side of [-1,1]) {
      T(5,0,47+z,5.6,side*7.5,43+z,5.1,side*4,32+z,dark);
      B(5.3,side*1,45+z,5.4,side*5.6,35+z,.52,.34,trim);
      E(0,side*9,47+z,5.2,4.8,3.4,steel);
      Q(0,side*10,45+z,4.5,4,1,dark);
      T(-4,side*8,49+z,2,side*14.5,49+z,-6,side*15.5,54+z,steel);
      B(-1,side*10,49+z,-3,side*14,57+z,1.25,.14,trim);
    }
    E(.5,0,56+z,4.1,3.8,5.3,steel); Q(4.1,0,55.8+z,1.0,3.0,.8,dark);
    Q(4.9,0,56+z,.3,2.5,.28,coal); B(4.5,0,53+z,5.6,0,57+z,.65,.5,trim);
    for (const side of [-1,1]) {
      B(-1,side*3.1,60+z,-5,side*7,66+z,1.2,.6,trim);
      B(-5,side*7,66+z,-10,side*7.8,68+z,.6,.08,bone);
    }
    T(-2,-1,61+z,-2,1,61+z,-17,Math.sin(elapsed*3.5)*3,67+z,cloak);
    // Kite shield: open angles and an inlaid crest keep it from becoming a square slab.
    const sx=8+windAmount*3, sy=-13, sz=32+z;
    B(0,-9,45+z,5,-13,36+z,2.4,1.8,steel); B(5,-13,36+z,sx,sy,sz,1.7,1.4,dark);
    T(sx,sy-7,sz+13,sx,sy+7,sz+13,sx+1,sy,sz-15,dark);
    for (const side of [-1,1]) {
      B(sx+1,sy,sz-15,sx,sy+side*7,sz+13,.7,.7,trim);
      B(sx,sy,sz+14,sx,sy+side*7,sz+13,.65,.65,trim);
      T(sx+1.2,sy,sz+8,sx+1.2,sy+side*4,sz+1,sx+1.2,sy,sz-8,steel);
    }
    E(sx+1.7,sy,sz+3,1,1.8,2.6,coal);
    const a=weaponAngle(-.42,-2.15,1.1), attackLift=windAmount*11-strikeAmount*impact*8;
    const hx=6+Math.cos(a)*6, hy=10+Math.sin(a)*6, hz=38+z+attackLift;
    const tx=hx+Math.cos(a)*33, ty=hy+Math.sin(a)*33, tz=hz+13+windAmount*3-strikeAmount*22;
    const ex=2+Math.cos(a-.6)*4,ey=12+Math.sin(a-.6)*3,ez=39+z+attackLift*.65;
    B(0,9,45+z,ex,ey,ez,2.4,1.95,steel); B(ex,ey,ez,hx,hy,hz,1.9,1.6,dark);
    B(hx-Math.cos(a)*12,hy-Math.sin(a)*12,hz-7,tx,ty,tz,1.0,.7,dark);
    for (const side of [-1,1]) {
      const px=-Math.sin(a)*side, py=Math.cos(a)*side;
      T(tx,ty,tz-4,tx+px*9,ty+py*9,tz+1,tx+px*5,ty+py*5,tz+11,steel);
      B(tx,ty,tz-4,tx+px*9,ty+py*9,tz+1,.45,.18,trim);
    }
    B(tx,ty,tz,tx+Math.cos(a)*7,ty+Math.sin(a)*7,tz+8,1.1,.1,bone);
    E(5.9,0,41+z,.6,1.3,1.8,coal);
    return;
  }

  if (e.kind === 'lich_boss') {
    // Sepulchral: narrow exposed ribs, a split funerary robe and restrained soul lamps.
    const robe=M(.23,.20,.38,1), fold=M(.40,.30,.54,1), bone=M(.83,.84,.75,6);
    const dark=M(.055,.075,.12), gold=M(.75,.59,.34), soul=M(.38,.89,.87,8,.55);
    const h=8+Math.sin(elapsed*2.5)*2, rise=windAmount*9+specialAmount*5;
    for (let s=0;s<8;s++) {
      const a=s*Math.PI/4, flutter=Math.sin(elapsed*2.8+s)*2;
      const x=Math.cos(a)*4, y=Math.sin(a)*6;
      T(x,y,h+35,x+Math.cos(a+.7)*3,y+Math.sin(a+.7)*4,h+34,
        x*2.7-4+flutter,y*2.4,h+Math.abs(Math.sin(a))*5,s%2?robe:fold);
    }
    B(-1.5,0,h+25,-1.5,0,h+47,1.3,1.0,bone);
    for (let r=0;r<5;r++) for (const side of [-1,1]) {
      const z=h+29+r*3, width=5.7-Math.abs(2-r)*.5;
      B(-1,side*.8,z,3.5,side*width,z-1,.8,.65,bone);
      B(3.5,side*width,z-1,5.2,side*1.3,z-2,.65,.35,bone);
    }
    E(3.4,0,h+36,2.1,2.0,2.7,soul);
    E(-1,0,h+55,4.8,4.4,6.1,robe); E(2.1,0,h+54.5,3.7,3.5,4.6,bone);
    Q(5.2,0,h+52.1,.8,2.2,1.0,bone);
    for (const side of [-1,1]) {
      E(5.2,side*1.8,h+55.3,.75,1.1,1.0,dark); E(5.7,side*1.8,h+55.3,.32,.5,.4,soul);
      B(1,side*3,h+59,-2,side*6,h+66,1,.45,gold);
      B(-2,side*6,h+66,-7,side*9,h+71,.45,.07,bone);
      B(0,side*7,h+45,2,side*12,h+40+rise*.6,1.45,1.1,bone);
      B(2,side*12,h+40+rise*.6,6,side*12,h+37+rise,1.1,.8,bone);
      E(0,side*7.5,h+46,3.4,3.1,2.6,gold);
      for (let digit=0;digit<3;digit++) B(6,side*12,h+37+rise,10,side*(11+digit),h+39+rise, .4,.12,bone);
    }
    ring(-4,0,h+54,16,17,gold,20,elapsed*.12,.35);
    for (let n=0;n<5;n++) {
      const a=n*Math.PI*2/5+elapsed*.12;
      E(-4,Math.cos(a)*16,h+54+Math.sin(a)*17,.7,.7,.7,soul);
    }
    // A tall skeletal lantern staff, with open bars around its little flame.
    B(9,12,h+4,10,12,h+70,.8,.55,gold);
    E(10,12,h+64,1.5,1.5,2.4,soul);
    for (const side of [-1,1]) {
      B(10,12+side*3,h+59,10,12+side*3,h+69,.35,.35,bone);
      B(10,12,h+59,10,12+side*3,h+61,.4,.3,gold);
      B(10,12+side*3,h+69,10,12,h+72,.35,.12,gold);
    }
    for (let n=0;n<3;n++) {
      const a=elapsed*.85+n*Math.PI*2/3, r=special?30:25;
      const x=Math.cos(a)*r,y=Math.sin(a)*r,z=h+29+Math.sin(a*2)*5;
      E(x,y,z,2.7,2.4,3,bone); Q(x+2.1,y,z-1.2,.8,1.3,.7,bone);
      for (const side of [-1,1]) E(x+2.3,y+side*.9,z+.4,.45,.4,.45,soul);
      B(x,y,z-2,x-2,y,z-7,.22,.13,gold);
    }
    return;
  }

  if (e.kind === 'golem_boss') {
    // Gorrath: a living megalith with separated joint stones and sharp mineral growths.
    const stone=M(.34,.42,.47,3), light=M(.53,.61,.61,3), dark=M(.14,.21,.25,3);
    const bronze=M(.54,.44,.26), moss=M(.24,.42,.27,5), core=M(.30,.83,.83,8,.44);
    const z=bob-(special?impact*5:0);
    for (const side of [-1,1]) {
      const step=stride*side;
      Q(step+2,side*9,2.4,6,4.1,2.4,dark);
      B(step,side*9,6,step*.4,side*8,18,3.2,3.9,stone);
      E(step*.4,side*8,19,4.1,4,3.2,bronze);
      B(step*.4,side*8,22,0,side*7.2,31+z,3.4,3.8,light);
      B(step*.4,side*8,20,0,side*7.2,32+z,.6,.6,core);
    }
    Q(0,0,32+z,6.6,9.7,5,dark,.1);
    Q(-1,0,42+z,7.5,10.6,4.3,stone,-.08);
    Q(0,0,50+z,9.1,13.5,5.5,light,.12);
    E(8.5,0,46+z,2.7,3.4,4,core);
    for (const side of [-1,1]) {
      B(8,side*3,42+z,8,side*10,50+z,.5,.5,bronze);
      const lift=lerp(windAmount*(charge?27:side>0?18:0),lerp(specialAmount>0?25:side>0?18:0,specialAmount>0?-17:side>0?-10:0,progress*progress),strikeAmount);
      const hx=6+(attack?9*impact:0),hy=side*23,hz=28+z+lift;
      E(-1,side*16,52+z,7.4,6.5,5.9,stone);
      B(-1,side*17,49+z,2,side*21,39+z+lift*.5,3.9,3.0,light);
      E(2,side*21,39+z+lift*.5,3,3,3,core);
      B(2,side*21,36+z+lift*.5,hx,hy,hz+3,3.1,4.3,stone);
      Q(hx,hy,hz,5.6,5.3,5,dark,.17*side);
      for (let digit=0;digit<3;digit++) Q(hx+5.2,hy-3+digit*3,hz-1,1.3,1.1,2.5,light);
      crystal(-4,side*15,57+z,3.0,12+(phase-1)*2,core);
      crystal(-6,side*20,53+z,2.0,8,bronze);
      for (let vine=0;vine<3;vine++) B(-5-vine,side*(13+vine),54+z,-3,side*(16+vine),43-vine*3+z,.55,.18,moss);
    }
    Q(1,0,62+z,5.6,5.5,4.9,stone,-.07); Q(3,0,65+z,5.4,6,1.4,dark);
    for (const side of [-1,1]) Q(6.4,side*2.7,62.7+z,.6,1.5,.6,core);
    Q(6,0,59+z,1,2.3,.6,bronze);
    for (let s=0;s<3;s++) { Q(7.2,-4,36+s*6+z,1.1,3.5,.55,bronze,.1); Q(4,8,37+s*5+z,3.4,1,.55,dark,-.1); }
    crystal(-7,0,55+z,3.4,17,light);
    return;
  }

  if (e.kind === 'dragon') {
    // Vaelgorath: a lean crowned wyrm, long jointed hind legs and broad wine-red wings.
    const scale=M(.24,.20,.29,7), ridge=M(.51,.37,.38,7), horn=M(.85,.74,.54,6);
    const wing=M(.33,.065,.15,1), wingLight=M(.48,.12,.20,1), scute=M(.55,.42,.30,7);
    const flame=M(1,.41,.12,8,.58), eye=M(1,.76,.22,8,.68);
    const lunge=impact*10-windAmount*4, tw=Math.sin(elapsed*2)*7;
    const tailMid=Math.sin(elapsed*2-.55)*7, tailEnd=Math.sin(elapsed*2-1.2)*7;
    const flap=Math.sin(elapsed*2.4)*6+windAmount*12+specialAmount*impact*14;
    B(-12+lunge,0,22+bob,-31+lunge,tw*.4,17+bob,8,5,scale);
    B(-31+lunge,tw*.4,17+bob,-52+lunge,tailMid,14+bob,5,2.6,scale);
    B(-52+lunge,tailMid,14+bob,-74+lunge,tailEnd,19+bob,2.6,.4,ridge);
    for (const side of [-1,1]) T(-65+lunge,tailEnd,17+bob,-74+lunge,tailEnd,19+bob,-69+lunge,tailEnd+side*5.5,22+bob,horn);
    E(0+lunge,0,25+bob,18.5,10.1,11.5,scale);
    E(12+lunge,0,28+bob,9.1,9.2,12,ridge);
    for (let r=0;r<7;r++) {
      const x=14-r*9+lunge, z=37-r*2.8+bob;
      T(x-3,0,z,x+3,0,z,x-5,0,z+8,horn);
      E(13-r*4+lunge,0,16+bob,2.7,7-r*.3,1.7,scute);
    }
    for (const side of [-1,1]) {
      const fstep=stride*side, lift=Math.max(0,Math.cos(gait+(side>0?0:Math.PI)))*move*3;
      B(11+lunge,side*7,28+bob,16+lunge+fstep*.4,side*10,12+lift*.5,3.5,2.1,ridge);
      B(16+lunge+fstep*.4,side*10,12+lift*.5,14+lunge+fstep,side*14,2.4+lift,2.1,1.5,scale);
      B(-10+lunge,side*7,22+bob,-19+lunge-fstep*.4,side*11,13,5,3.4,ridge);
      B(-19+lunge-fstep*.4,side*11,13,-12+lunge-fstep,side*15,3,3.2,1.9,scale);
      for (let toe=-1;toe<=1;toe++) {
        B(14+lunge+fstep,side*14+toe*1.8,2.5+lift,21+lunge+fstep,side*14+toe*2.3,.5+lift,.8,.1,horn);
        B(-12+lunge-fstep,side*15+toe*2,2.3,-5+lunge-fstep,side*15+toe*2.5,.5,.9,.1,horn);
      }
      const delayedFlap=Math.sin(elapsed*2.4-.55+side*.14)*6+windAmount*12+specialAmount*impact*14;
      const root=[2+lunge,side*8,34+bob], elbow=[13+lunge,side*29,50+flap*.5];
      B(...root,...elbow,2.8,1.7,ridge);
      B(...elbow,19+lunge,side*32,57+flap*.5,1.4,.08,horn);
      const tips=[[-4+lunge,side*68,55+delayedFlap],[-18+lunge,side*59,42+delayedFlap*.8],[-29+lunge,side*44,28+delayedFlap*.4],[-24+lunge,side*25,23+delayedFlap*.2]];
      for (let n=0;n<tips.length;n++) {
        B(...elbow,...tips[n],1.55-n*.25,.22,horn);
        if (n===0) T(...root,...elbow,...tips[n],wingLight);
        else T(...root,...tips[n-1],...tips[n],n%2?wing:wingLight);
        if (n>0) B(...tips[n-1],...tips[n],.45,.35,ridge);
      }
    }
    const reach=-windAmount*3+impact*7+Math.sin(elapsed*2-.6)*.6;
    B(13+lunge,0,32+bob,21+lunge,0,43+bob,6.8,4.6,scale);
    B(21+lunge,0,43+bob,30+lunge+reach,0,49+bob,4.6,4,ridge);
    E(34+lunge+reach,0,49+bob,7.6,4.9,5,ridge);
    B(36+lunge+reach,0,48+bob,47+lunge+reach,0,46.6+bob,3.6,2.1,scale);
    const jaw=windAmount*4+specialAmount*2;
    B(33+lunge+reach,0,45+bob,46+lunge+reach,0,43.5+bob-jaw,2.5,1.6,ridge);
    for (const side of [-1,1]) {
      B(29+lunge+reach,side*3,52+bob,20+lunge+reach,side*7,61+bob,2.1,.8,horn);
      B(20+lunge+reach,side*7,61+bob,9+lunge+reach,side*10,63+bob,.8,.08,horn);
      E(37+lunge+reach,side*4.2,50.5+bob,1.25,.65,.7,eye);
      B(36+lunge+reach,side*4.3,52.4+bob,41+lunge+reach,side*3.2,51.3+bob,.7,.1,horn);
      for (let tooth=0;tooth<3;tooth++) B(40+tooth*2.3+lunge+reach,side*1.9,45.7+bob,40+tooth*2.3+lunge+reach,side*1.9,43.8+bob,.45,.06,horn);
      for (let gill=0;gill<3;gill++) B(22+gill*3+lunge,side*3.4,46+gill+bob,17+gill*3+lunge,side*5.3,44+gill+bob,.65,.12,scute);
    }
    if (wind||special) E(42+lunge+reach,0,44+bob-jaw*.4,3,1.7,1.5,flame);
    return;
  }

  if (e.kind === 'hydra_boss') {
    // Scylla: five differently crowned heads fan out on independent S-curved necks.
    const scale=M(.10,.29,.30,7), jade=M(.24,.55,.47,7), belly=M(.66,.65,.39,7);
    const fin=M(.30,.28,.48,1), edge=M(.53,.72,.61), fang=M(.84,.85,.68,6), venom=M(.62,.96,.41,8,.48);
    const tw=Math.sin(elapsed*1.8)*6;
    B(-12,0,17+bob,-31,tw,11+bob,7.6,4.1,scale); B(-31,tw,11+bob,-54,tw*.6,15+bob,4.1,.55,jade);
    for (const side of [-1,1]) T(-35,tw,14+bob,-51,tw*.6,17+bob,-44,tw+side*9,20+bob,fin);
    E(-4,0,19+bob,17,12.1,10.9,scale); E(7,0,22+bob,10.5,11,10,jade);
    for (let s=0;s<6;s++) E(-11+s*4,0,12+bob,2.8,8,2,belly);
    for (const side of [-1,1]) {
      for (const x of [-11,9]) {
        const step=stride*side*(x<0?-1:1);
        B(x,side*8,20+bob,x-3,side*15,10,3.2,2.1,jade);
        B(x-3,side*15,10,x+step+4,side*17,1.8,2.1,1.3,scale);
        for (let toe=-1;toe<=1;toe++) B(x+step+4,side*17+toe*1.6,2,x+step+10,side*17+toe*2.4,.6,.6,.08,fang);
      }
    }
    const heads=[{y:-25,x:22,z:43,s:.82},{y:-13,x:33,z:52,s:.9},{y:0,x:38,z:64,s:1},{y:13,x:30,z:53,s:.9},{y:25,x:20,z:44,s:.82}];
    heads.forEach((hd,n)=>{
      const swing=Math.sin(elapsed*2.1+n*1.3)*2.1;
      const reach=strikeAmount*Math.sin(Math.max(0,progress-n*.04)*Math.PI)*9-windAmount*2;
      const hx=hd.x+reach,hy=hd.y+swing,hz=hd.z+bob+Math.cos(elapsed*2+n)*1.4;
      const my=hy*.72,mz=hz-12;
      B(7,hd.y*.3,23+bob,11,my*.65,mz-8,4.1,3,jade);
      B(11,my*.65,mz-8,hd.x*.65,my,mz,3.0,2.6,scale);
      B(hd.x*.65,my,mz,hx,hy,hz,2.6,2.5*hd.s,jade);
      T(9,hd.y*.3,28+bob,hd.x*.65-3,my,mz+7,hx-3,hy,hz+5,fin);
      B(hd.x*.65-3,my,mz+7,hx-3,hy,hz+5,.55,.3,edge);
      E(hx+2,hy,hz,5.4*hd.s,3.6*hd.s,3.7*hd.s,jade);
      B(hx+3,hy,hz-.3,hx+10,hy,hz-1.5,2.4*hd.s,1.3,scale);
      B(hx+2,hy,hz-2.6,hx+9,hy,hz-3.2-strikeAmount*2,1.8,1,belly);
      for (const side of [-1,1]) {
        B(hx-1,hy+side*2,hz+2.5,hx-6,hy+side*6,hz+7+(n===2?3:0),1.1,.08,fang);
        E(hx+4,hy+side*2.8*hd.s,hz+1.1,.65,.5,.55,venom);
        B(hx+8,hy+side*1.3,hz-1,hx+7.6,hy+side*1.3,hz-4.2,.55,.07,fang);
      }
      if (n===2) crystal(hx-1,hy,hz+3.5,1.6,8,edge);
    });
    for (let n=0;n<4;n++) T(-13+n*5,-2,28+bob,-13+n*5,2,28+bob,-16+n*5,0,34+bob,fin);
    return;
  }

  if (e.kind === 'reaper_boss') {
    // Malphas: an elongated funerary seraph with real feather vanes and a crescent scythe.
    const black=M(.14,.18,.24,1), fold=M(.31,.33,.40,1), lining=M(.50,.10,.18,1);
    const ivory=M(.80,.79,.67,6), steel=M(.62,.67,.68), gold=M(.67,.48,.25), ember=M(1,.42,.16,8,.55);
    const h=7+Math.sin(elapsed*2)*1.6;
    for (let p=0;p<8;p++) {
      const a=p*Math.PI/4, flutter=Math.sin(elapsed*2.8+p)*2.6;
      T(-1+Math.cos(a)*3,Math.sin(a)*5,h+46,-1+Math.cos(a+.8)*3,Math.sin(a+.8)*5,h+46,
        -8+Math.cos(a)*10+flutter,Math.sin(a)*13,h+(p%3)*3,p%3===0?lining:p%2?fold:black);
    }
    E(0,0,h+44,3.7,5.4,8.8,black);
    B(-1,0,h+42,0,0,h+61,1.1,1.0,ivory);
    E(-1,0,h+65,4.5,4.1,5.8,black); E(2.5,0,h+64,3.0,3.1,4.2,ivory);
    T(5.1,-2,h+65.5,5.1,2,h+65.5,6.5,0,h+59,ivory);
    for (const side of [-1,1]) {
      E(5.2,side*1.4,h+65,.55,.65,.55,black); E(5.5,side*1.4,h+65,.25,.38,.3,ember);
      B(0,side*5,h+50,1,side*10,h+46+windAmount*5,1.35,1.0,ivory);
      B(1,side*10,h+46+windAmount*5,5,side*11,h+42+windAmount*9,1.0,.7,ivory);
      T(-1,side*5,h+51,5,side*11,h+43,0,side*14,h+32,fold);
      const flap=Math.sin(elapsed*2.6+side*.2)*3+windAmount*8;
      for (let tier=0;tier<3;tier++) {
        const yTip=side*(43-tier*7),zTip=h+67-tier*17+flap*(1-tier*.2),xTip=-13-tier*4;
        B(-3,side*5,h+48-tier*4,xTip,yTip,zTip,1.6,.5,steel);
        for (let feather=0;feather<6;feather++) {
          const t=(feather+1)/6,y=side*(9+(33-tier*7)*t),z=lerp(h+48-tier*4,zTip,t)+Math.sin(elapsed*2.6-tier*.4-t*.8)*t;
          const x=lerp(-3,xTip,t);
          B(x,y,z,x-12-t*4,y*1.02,z-12,1.4,.12,feather%3===0?ivory:fold);
        }
      }
    }
    for (let segment=0;segment<4;segment++) {
      const offset=segment*Math.PI*.5+.2;
      for (let n=0;n<3;n++) {
        const a=offset+n*.28,b=a+.25;
        B(-5,Math.cos(a)*13,h+66+Math.sin(a)*13,-5,Math.cos(b)*13,h+66+Math.sin(b)*13,.5,.5,gold);
      }
    }
    const a=weaponAngle(-.28,-1.9,1.0,2.3);
    const hx=6+Math.cos(a)*5,hy=11+Math.sin(a)*5,hz=h+40+windAmount*6;
    const tx=hx+Math.cos(a)*19,ty=hy+Math.sin(a)*19,tz=hz+31;
    B(5,11,h+42+windAmount*9,hx,hy,hz,1,.8,ivory);
    B(hx-Math.cos(a)*12,hy-Math.sin(a)*12,hz-25,tx,ty,tz, .85,.5,gold);
    // Six tapered triangles form a continuous hooked blade, never a glowing rod.
    const points=[[0,0],[7,3],[15,1],[22,-5],[25,-13],[22,-20]];
    for (let n=0;n<points.length-1;n++) {
      const [u,v]=points[n],[u2,v2]=points[n+1];
      const px=tx+Math.cos(a)*u,py=ty+Math.sin(a)*u;
      const qx=tx+Math.cos(a)*u2,qy=ty+Math.sin(a)*u2;
      T(px,py,tz+v,qx,qy,tz+v2,px-Math.sin(a)*2.8,py+Math.cos(a)*2.8,tz+v-2.5,steel);
      B(px,py,tz+v,qx,qy,tz+v2,.38,.16,ivory);
    }
    E(4.2,0,h+47,.7,1.1,2,ember);
    return;
  }

  if (e.kind === 'behemoth_boss') {
    // Aurelius: a lion-faced celestial titan in sculpted ivory and cobalt royal armour.
    const ivory=M(.78,.80,.73), dark=M(.13,.20,.31), gold=M(.80,.62,.29), cloth=M(.10,.23,.37,1);
    const steel=M(.46,.60,.69), pale=M(.92,.88,.69,6), star=M(.38,.83,.96,8,.50);
    const z=bob, sw=Math.sin(elapsed*2.4)*3;
    for (const side of [-1,1]) {
      T(-5,side*10,55+z,-5,0,55+z,-25,side*14+sw,5,cloth);
      B(-5,side*10,55+z,-25,side*14+sw,5,.45,.4,gold);
      const step=stride*side,lift=Math.max(0,Math.cos(gait+(side>0?0:Math.PI)))*move*2.8;
      B(0,side*7,31+z,step*.5+1,side*8,17+lift*.4,4,3.5,dark);
      E(step*.5+3,side*8,17+lift*.4,3.6,3.8,3,ivory);
      B(step*.5+1,side*8,14+lift*.4,step,side*8.3,3+lift,3.3,2.8,steel);
      Q(step+3,side*8.3,2.5+lift,5.7,3.4,2.5,ivory);
      for (let toe=-1;toe<=1;toe++) B(step+6,side*8.3+toe*1.5,2+lift,step+9,side*8.3+toe*1.7,.6+lift,.75,.12,pale);
      Q(0,side*7,30+z,4.5,3,5,ivory,side*.18);
    }
    E(-1,0,38+z,7,8.6,8,dark); E(-1,0,48+z,7.8,12.6,10.5,ivory);
    for (const side of [-1,1]) {
      T(6,0,57+z,6.2,side*11,51+z,6.3,side*5,39+z,steel);
      B(6.7,0,55+z,6.6,side*8,48+z,.6,.5,gold);
      E(0,side*15,54+z,6.6,6.4,5.2,ivory);
      for (let fin=0;fin<3;fin++) T(-3-fin*2,side*(12+fin*2),57+z,3-fin*2,side*(18+fin*2),54+z,-7-fin*2,side*(19+fin*2),60+z,gold);
    }
    // Leonine mask, jutting muzzle and a swept crown distinguish him from Malakor.
    E(.5,0,66+z,5.3,5.4,6.9,ivory); E(4.7,0,64+z,4.8,4.1,3.2,pale);
    Q(8.1,0,65+z,1,1.9,.9,dark); Q(7,0,61.5+z,2.4,2.4,.75,gold);
    for (const side of [-1,1]) {
      E(4.7,side*4.5,68+z,.8,1,.6,star);
      B(1,side*4,70+z,-4,side*10,78+z,1.9,.8,gold);
      B(-4,side*10,78+z,-11,side*12,80+z,.8,.1,pale);
      for (let mane=0;mane<4;mane++) T(-2,side*4.5,70-mane*3+z,-6,side*8,67-mane*3+z,-8,side*4,60-mane*3+z,steel);
    }
    crystal(-1,0,71+z,2,11,gold);
    E(7.4,0,49+z,1.7,2.0,2.8,star);
    const sx=10+windAmount*3,sy=-17,sz=37+z;
    B(0,-14,51+z,6,-18,42+z,3.2,2.4,ivory);
    T(sx,sy-8,sz+14,sx,sy+8,sz+14,sx+1,sy,sz-17,dark);
    for (const side of [-1,1]) {
      B(sx,sy+side*8,sz+14,sx+1,sy,sz-17,.8,.65,gold);
      T(sx+.8,sy,sz+11,sx+.8,sy+side*5.4,sz+7,sx+1.2,sy,sz-9,ivory);
    }
    E(sx+1.8,sy,sz+4,1.2,2.0,2.7,star);
    const a=weaponAngle(-.35,-1.9,1.0,2.1);
    const hx=7+Math.cos(a)*7,hy=14+Math.sin(a)*7,hz=43+z+windAmount*10;
    const tx=hx+Math.cos(a)*37,ty=hy+Math.sin(a)*37,tz=hz+14+windAmount*3-strikeAmount*27;
    const ex=2+Math.cos(a-.4)*4,ey=17+Math.sin(a-.4)*3,ez=45+z+windAmount*7;
    B(0,14,52+z,ex,ey,ez,3.1,2.5,ivory); B(ex,ey,ez,hx,hy,hz,2.4,2.1,steel);
    B(hx-Math.cos(a)*6,hy-Math.sin(a)*6,hz-3,hx,hy,hz,.95,.95,dark);
    B(hx-Math.sin(a)*6,hy+Math.cos(a)*6,hz,hx+Math.sin(a)*6,hy-Math.cos(a)*6,hz,.9,.6,gold);
    for (const side of [-1,1]) T(hx-Math.sin(a)*side*3,hy+Math.cos(a)*side*3,hz,tx,ty,tz,hx+Math.cos(a)*25-Math.sin(a)*side*2.3,hy+Math.sin(a)*25+Math.cos(a)*side*2.3,lerp(hz,tz,.67),ivory);
    B(hx,hy,hz,tx,ty,tz,.55,.12,steel);
    for (let n=0;n<4;n++) {
      const a=elapsed*.65+n*Math.PI/2,r=phase===3?35:30;
      const x=Math.cos(a)*r,y=Math.sin(a)*r,zz=36+z+Math.sin(a*2)*4;
      Q(x,y,zz,2.2,2.2,6,dark,-a);
      crystal(x,y,zz+6,2.3,5,gold);
      B(x+2.3,y,zz-3,x+2.3,y,zz+3,.35,.35,star);
    }
  }
}

function isMovingOrStepping(e) {
  return Boolean(e.moving || e.windup > 0 || (e.strikeTimer || 0) > 0);
}

// Each added family uses its own skeleton and attack pose; no rescaled generic mob.
function buildExtendedMob3D(buf, e, elapsed, { yaw, bob, stride, sc, flash, gait, move, windAmount, strikeAmount, impact, progress, legCycle }) {
  const phase = e.phase || 0;
  const wind = windAmount, cast = impact;
  const E = (x, y, z, rx, ry, rz, m, fur = 0) => addEllipRot(buf, x, y, z, rx, ry, rz, m, yaw, 0, 0, 0, fur);
  const B = (ax, ay, az, bx, by, bz, ra, rb, m) => addBoneRot(buf, ax, ay, az, bx, by, bz, ra, rb, m, yaw);
  const Q = (x, y, z, hx, hy, hz, m, extra = 0) => addBoxRot(buf, x, y, z, hx, hy, hz, m, yaw, 0, 0, 0, extra);
  const T = (ax, ay, az, bx, by, bz, cx, cy, cz, m) => addTriRot(buf, ax, ay, az, bx, by, bz, cx, cy, cz, m, yaw);
  const M = (r, g, b, type = 2, glow = 0) => flash ? matRgb(1, 1, 1, type, 0.7) : matRgb(r, g, b, type, glow);

  if (e.kind === 'grave_scarab') {
    const shell = M(0.16, 0.29, 0.29, 7), edge = M(0.56, 0.59, 0.32, 2);
    const chitin = M(0.13, 0.16, 0.18, 7), jade = M(0.29, 0.85, 0.58, 2, 0.45);
    const z = 8 + bob * 0.35;
    for (const side of [-1, 1]) {
      for (let leg = 0; leg < 3; leg++) {
        const x = -7 + leg * 6.5;
        const foot = legCycle((leg % 2 ? Math.PI : 0) + (side > 0 ? Math.PI : 0), 3.4, 2.5, .66);
        const step = foot.x;
        B(x, side * 5.6, z, x - 3 + step, side * 14, 7.7 + foot.lift * .55, 1.4, 1.1, edge);
        B(x - 3 + step, side * 14, 7.7 + foot.lift * .55, x + 1 + step, side * 19, 0.8 + foot.lift, 1.1, 0.5, chitin);
      }
      E(-2.6, side * 4.2, z + 2.6, 10.4 * sc, 5.8, 5.8, shell);
      B(-11.8, side * 0.9, z + 5, 5, side * 0.7, z + 6.4, 0.5, 0.5, edge);
      const spread = wind * 3 - cast;
      B(9.3, side * 4.5, z + 0.4, 16.8, side * (7.2 + spread), z + 2, 1.9, 1.0, edge);
      B(16.8, side * (7.2 + spread), z + 2, 20.5, side * 3.8, z + 2.8, 1.0, 0.3, chitin);
      E(11.2, side * 2.7, z + 4.1, 0.8, 0.9, 0.8, jade);
      for (let stripe = 0; stripe < 3; stripe++) Q(-7 + stripe * 4.6, side * 5.9, z + 6, 0.45, 1.3, 0.45, edge, side * 0.35);
    }
    E(8.3, 0, z + 0.6, 5.2, 5.1, 4.2, chitin);
    E(1.8, 0, z + 0.5, 7.3, 5, 4.9, shell);
    B(12.3, 0, z + 2.2, 17.5, 0, z + 8.5, 1.5, 0.35, edge);
    E(-2, 0, z + 7, 1.4, 1.3, 0.65, jade);
    return true;
  }

  if (e.kind === 'frost_revenant') {
    const ice = M(0.52, 0.78, 0.86, 2), plate = M(0.40, 0.50, 0.57), dark = M(0.14, 0.24, 0.31);
    const pelt = M(0.53, 0.63, 0.65, 4), soul = M(0.52, 0.93, 1.0, 2, 0.55);
    for (const side of [-1, 1]) {
      const foot = legCycle(side < 0 ? 0 : Math.PI, 4.3, 3.2, .63);
      const step = foot.x;
      B(0, side * 3.4, 13 + bob, step * 0.4, side * 3.8, 7 + foot.lift * .5, 2.3, 1.8, dark);
      B(step * 0.4, side * 3.8, 7 + foot.lift * .5, step, side * 3.8, 1.2 + foot.lift, 1.9, 1.3, plate);
      E(step + 1, side * 3.8, 1 + foot.lift, 2.5, 1.7, 1, plate);
      E(0, side * 6.8, 27 + bob, 3.4, 3.8, 3, pelt, 0.4);
      B(0, side * 7, 29 + bob, -2.1, side * 10, 37 + bob, 1.5, 0.3, ice);
    }
    T(-2, -6, 26 + bob, -2, 6, 26 + bob, -10.5, Math.sin(elapsed * 3) * 2, 5, dark);
    E(0, 0, 21 + bob, 4.6, 5.9, 7.3, plate);
    for (let rib = 0; rib < 3; rib++) B(4.1, -3, 18 + rib * 2 + bob, 4.1, 3, 18 + rib * 2 + bob, 0.45, 0.45, ice);
    E(0.6, 0, 32 + bob, 3.8, 3.5, 4.2, dark);
    Q(4.1, 0, 32 + bob, 0.6, 2.5, 0.7, soul);
    for (let crown = -1; crown <= 1; crown++) B(0, crown * 2.6, 35 + bob, -1.4, crown * 4.3, 41.5 + bob - Math.abs(crown), 1.1, 0.25, ice);
    const lift = wind * 6 - cast * 4;
    B(0, 6, 24 + bob, 6, 8, 19 + bob + lift, 2.0, 1.4, plate);
    B(6, 8, 19 + bob + lift, 13, 8, 15 + lift, 1.5, 1.2, dark);
    B(1, 8, 3 + lift, 18, 8, 34 + lift, 0.8, 0.8, plate);
    T(15, 8, 29 + lift, 19, 8, 40 + lift, 21, 8, 30 + lift, ice);
    B(0, -6, 25 + bob, 4, -8, 17 + bob, 2, 1.2, plate);
    Q(5, -8, 19 + bob, 0.9, 3.4, 5, ice, 0.25);
    return true;
  }

  if (e.kind === 'thorn_deer') {
    const bark = M(0.32, 0.27, 0.21, 1), hide = M(0.46, 0.40, 0.27, 4), moss = M(0.30, 0.43, 0.27, 5);
    const ivory = M(0.76, 0.78, 0.64, 6), soul = M(0.64, 0.89, 0.56, 2, 0.46);
    const z = 15.4 + bob * 0.5;
    for (const side of [-1, 1]) {
      for (const fore of [-1, 1]) {
        const foot = legCycle(fore * side > 0 ? Math.PI : 0, 5, 4.3, .5);
        const step = foot.x;
        const x = fore > 0 ? 7 : -8;
        B(x, side * 3.6, z, x + step * 0.4 - fore, side * 4, 7 + foot.lift * .5, 1.8, 1.1, hide);
        B(x + step * 0.4 - fore, side * 4, 7 + foot.lift * .5, x + step, side * 4.2, .8 + foot.lift, 1.1, 0.65, bark);
        E(x + step + 0.5, side * 4.2, .7 + foot.lift, 1.5, 1.1, 0.8, bark);
      }
    }
    E(-2, 0, z, 11, 5.3, 5.7, hide, 0.18);
    E(-7, 0, z + 3.8, 6.5, 5.2, 3.2, moss);
    B(6, 0, z + 1, 10.5, 0, z + 12, 3.6, 2.5, hide);
    E(13.1, 0, z + 13, 4.8, 2.7, 3.2, ivory);
    B(15, 0, z + 12.7, 19, 0, z + 11.1, 1.8, 1.0, ivory);
    const dip = -wind * 3 + cast * 2;
    for (const side of [-1, 1]) {
      E(14.2, side * 2.4, z + 13.8, 0.8, 0.6, 0.8, soul);
      B(10, side * 1.8, z + 15, 7, side * 7, z + 18, 1.4, 0.4, hide);
      B(10, side * 1.8, z + 15, 6, side * 7.8, z + 27 + dip, 1.1, 0.4, bark);
      B(6, side * 7.8, z + 27 + dip, 10, side * 10.5, z + 33 + dip, 0.6, 0.2, ivory);
      B(7.2, side * 5.9, z + 23 + dip, 13, side * 8.5, z + 28 + dip, 0.65, 0.2, ivory);
      B(6, side * 7.8, z + 27 + dip, 2, side * 11.8, z + 30 + dip, 0.6, 0.2, ivory);
      B(-2, side * 4.8, z + 2, -4, side * 6.4, z - 5, 0.65, 0.25, moss);
    }
    E(7.6, 0, z + 6, 1.9, 2.8, 2.7, soul);
    B(-12, 0, z + 1, -16, Math.sin(elapsed * 2.2 + gait * .6 - .8), z - 1, 1.4, 0.5, moss);
    return true;
  }

  if (e.kind === 'ember_imp') {
    const coal = M(0.25, 0.20, 0.20, 7), ember = M(0.87, 0.36, 0.15, 2, 0.45), bone = M(0.64, 0.51, 0.33, 6);
    const membrane = M(0.39, 0.18, 0.16, 1), glow = M(1.0, 0.70, 0.23, 2, 0.7);
    const z = 9 + bob;
    for (const side of [-1, 1]) {
      const foot = legCycle(side < 0 ? 0 : Math.PI, 2.8, 2.4, .58);
      B(-2, side * 3, z, foot.x * .45, side * 4.3, 5 + foot.lift * .5, 1.8, 1.3, coal);
      B(foot.x * .45, side * 4.3, 5 + foot.lift * .5, 2 + foot.x, side * 5, 2 + foot.lift, 1.3, 1, coal);
      E(3 + foot.x, side * 5, 1 + foot.lift, 2.5, 1.7, .9, coal);
      const flap = Math.sin(elapsed * 2.7 + gait * .8 - .4) * (1.1 + move * 1.9) + wind * 2;
      B(-2, side * 3.8, z + 6, -6, side * 12, z + 13 + flap, 1.1, 0.5, bone);
      T(-2, side * 3.8, z + 6, -6, side * 12, z + 13 + flap, -10, side * 15, z + 2 + flap * 0.3, membrane);
      B(-6, side * 12, z + 13 + flap, -10, side * 15, z + 2 + flap * 0.3, 0.5, 0.25, coal);
      B(3, side * 2.9, z + 14, 0, side * 5.2, z + 21, 1.2, 0.25, bone);
      E(7, side * 1.8, z + 11.5, 0.8, 0.65, 0.8, glow);
      const lift = wind * 6 + cast * 3;
      B(0, side * 4.5, z + 7, 7, side * 7, z + 2 + lift, 1.5, 0.9, coal);
      E(8.4, side * 7, z + 2 + lift, 1.7, 1.5, 1.4, ember);
      const orb = Math.max(.035, wind);
      E(9, side * 7, z + 5 + lift, 2 * orb, 2 * orb, 2 * orb, glow);
    }
    E(0, 0, z + 3, 4, 4.3, 5.6, coal);
    E(2, 0, z + 10.6, 4.7, 3.7, 4, coal);
    B(3.7, 0, z + 1, 4.2, 0, z + 7, 0.6, 0.8, ember);
    const tail = Math.sin(elapsed * 2.2 + gait * .65 - .8 + phase) * (1 + move * 2);
    B(-4, 0, z, -10, tail, z - 2, 1.0, 0.8, coal);
    B(-10, tail, z - 2, -17, tail + 2, z + 3, 0.8, 0.4, coal);
    T(-16, tail, z + 1.5, -16, tail + 4, z + 2, -20, tail + 1, z + 7, ember);
    return true;
  }

  if (e.kind === 'tide_crab') {
    const shell = M(0.27, 0.43, 0.47, 7), rim = M(0.59, 0.65, 0.59), dark = M(0.16, 0.25, 0.27, 7);
    const coral = M(0.67, 0.43, 0.32, 3), glow = M(0.77, 0.91, 0.67, 2, 0.42);
    const z = 6.2 + bob * 0.25;
    for (const side of [-1, 1]) {
      for (let i = 0; i < 4; i++) {
        const x = -7 + i * 4;
        const foot = legCycle((i % 2 ? Math.PI : 0) + (side > 0 ? Math.PI : 0), 3, 1.9, .67);
        const step = foot.x;
        B(x, side * 6, z, x - 2 + step, side * 13, 5 + foot.lift * .5, 1.2, 0.9, shell);
        B(x - 2 + step, side * 13, 5 + foot.lift * .5, x - 4 + step, side * 18, .7 + foot.lift, 0.9, 0.4, dark);
      }
      const lift = wind * 4 - cast;
      const armY = side * 10;
      B(7, side * 5, z, 11, armY, z + 2 + lift, 2, 2.6, shell);
      E(13, armY, z + 3 + lift, side < 0 ? 5 : 3.7, 3.0, 3, rim);
      const spread = 1 + wind * 2 - cast * .65;
      B(15.4, armY, z + 4.1 + lift, 21, armY + spread * side, z + 5 + lift, 1.9, 0.3, shell);
      B(15.4, armY, z + 1.6 + lift, 20.6, armY - spread * side, z + 2.6 + lift, 1.5, 0.3, shell);
      B(7.3, side * 3.2, z + 3, 10, side * 4.8, z + 8, 0.7, 0.7, dark);
      E(10, side * 4.8, z + 8, 1.1, 1.0, 1.1, glow);
    }
    E(-1.7, 0, z, 10, 8.4, 4.6, dark);
    E(-1.7, 0, z + 2, 9.6 * sc, 8.2 * sc, 4.4, shell);
    B(-10, 0, z + 5.2, 5.5, 0, z + 5.5, 0.65, 0.65, rim);
    for (let i = -1; i <= 1; i++) {
      B(-4 + i * 3, -2, z + 5, -5 + i * 4, -3, z + 9 + (i === 0 ? 1 : 0), 1.3, 0.5, coral);
      E(-3 + i * 3.2, 4, z + 4.8, 1.0, 1.2, 0.8, rim);
    }
    return true;
  }

  if (e.kind === 'cultist') {
    const robe = M(0.20, 0.22, 0.32, 1), fold = M(0.36, 0.35, 0.46, 1), leather = M(0.25, 0.19, 0.18, 1);
    const brass = M(0.64, 0.53, 0.31), paper = M(0.74, 0.70, 0.52, 6), soul = M(0.62, 0.73, 0.98, 2, 0.52);
    const z = bob * .35;
    for (const side of [-1, 1]) {
      const foot = legCycle(side < 0 ? 0 : Math.PI, 3, 2.3, .65);
      B(-1, side * 2.5, 10 + z, foot.x * .5, side * 2.8, 5 + foot.lift * .5, 1.5, 1.2, leather);
      B(foot.x * .5, side * 2.8, 5 + foot.lift * .5, foot.x, side * 3, 1 + foot.lift, 1.2, .9, leather);
      E(foot.x + .8, side * 3, .9 + foot.lift, 1.8, 1.2, .8, leather);
    }
    for (let panel = 0; panel < 6; panel++) {
      const a = panel * Math.PI / 3;
      const wave = Math.sin(elapsed * 2 + gait * .7 - panel * .55 + phase) * (.35 + move * .8);
      B(-1, Math.sin(a) * 2, 18 + z, -2 + Math.cos(a) * 3, Math.sin(a) * 6, 2 + wave, 2.3, 2.0, panel % 2 ? robe : fold);
    }
    E(0, 0, 21 + z, 4.2, 5.8, 6.2, robe);
    Q(1.2, 0, 15 + z, 3.9, 5.9, 0.7, leather);
    E(0, 0, 30 + z, 4.5, 4.2, 5.1, fold);
    E(2.7, 0, 29.7 + z, 3.1, 3.1, 3.7, robe);
    Q(5.5, 0, 29.7 + z, 0.35, 1.7, 0.5, soul);
    B(2.4, 0, 24 + z, 3.8, 0, 18 + z, 0.4, 0.5, brass);
    E(4, 0, 18 + z, 0.9, 0.8, 1.2, soul);
    const lift = wind * 5 + cast * 2;
    B(0, -5.3, 23 + z, 7, -7, 19 + z + lift, 2.0, 1.3, robe);
    B(0, 5.3, 23 + z, 6, 8, 17 + z, 2.0, 1.3, robe);
    B(6, 8, 1, 7.5, 8, 36, 0.8, 0.65, brass);
    B(7.5, 8, 34, 10.5, 8, 40, 0.6, 0.3, brass);
    B(10.5, 8, 40, 13, 8, 35.5, 0.6, 0.3, brass);
    E(10.4, 8, 36, 1.5, 1.5, 2.2, soul);
    const bookZ = 23 + lift + Math.sin(elapsed * 2) * 0.6;
    Q(9, -8, bookZ, 3.3, 3.2, 0.8, leather, -0.3);
    Q(9, -8, bookZ + 0.9, 2.8, 2.8, 0.35, paper, -0.3);
    B(9, -10.7, bookZ + 1.2, 9, -5.3, bookZ + 1.2, 0.3, 0.3, brass);
    for (let star = 0; star < 3; star++) {
      const a = elapsed * 2 + star * Math.PI * 2 / 3;
      E(9 + Math.cos(a) * 4.2 * wind, -8 + Math.sin(a) * 4.2 * wind, bookZ + 4, Math.max(.025, .55 * wind), Math.max(.025, .55 * wind), Math.max(.025, .8 * wind), soul);
    }
    return true;
  }
  return false;
}

// The archive guardian has a separate silhouette: hourglass core, paper mantle,
// quill sceptre and a suspended armillary astrolabe rather than the world's lich.
function buildArchivist3D(buf, e, elapsed, { yaw, bob, flash, isWindup, isStrike, isSpecial, phase = 1 }) {
  // A ceremonial astronomer, built around a physical brass armillary and orbiting folios.
  const M=(r,g,b,type=2,glow=0)=>flash?matRgb(.95,.98,1,type,.45):matRgb(r,g,b,type,glow);
  const ink=M(.11,.23,.29,1), robe=M(.20,.40,.44,1), fold=M(.30,.51,.50,1);
  const paper=M(.84,.79,.61,6), aged=M(.56,.51,.36,6), brass=M(.76,.57,.30), bone=M(.89,.87,.72,6);
  const glass=M(.38,.77,.82,8,.38), black=M(.05,.095,.13,1), ruby=M(.57,.16,.19);
  const windAmount=clamp(e.visualWindup??(isWindup?1:0),0,1),strikeAmount=clamp(e.visualStrike??(isStrike?1:0),0,1);
  const specialAmount=clamp(e.visualSpecial??(isSpecial?1:0),0,1);
  const pose=(x,y,z)=>{
    const w=clamp((z-22)/40,0,1),turn=(Math.sin(elapsed*1.3)*.035-windAmount*.08+strikeAmount*.1)*w;
    return [x*Math.cos(turn)-y*Math.sin(turn)+windAmount*w*-1.5,x*Math.sin(turn)+y*Math.cos(turn)+Math.sin(elapsed*1.6)*w*.7,z];
  };
  const B=(ax,ay,az,bx,by,bz,ra,rb,m)=>addBoneRot(buf,...pose(ax,ay,az),...pose(bx,by,bz),ra,rb,m,yaw);
  const E=(x,y,z,rx,ry,rz,m)=>addEllipRot(buf,...pose(x,y,z),rx,ry,rz,m,yaw);
  const Q=(x,y,z,hx,hy,hz,m,a=0)=>addBoxRot(buf,...pose(x,y,z),hx,hy,hz,m,yaw,0,0,0,a);
  const T=(ax,ay,az,bx,by,bz,cx,cy,cz,m)=>addTriRot(buf,...pose(ax,ay,az),...pose(bx,by,bz),...pose(cx,cy,cz),m,yaw);
  const z=7+Math.sin(elapsed*2)*1.3;
  // Eight very long split robe panels; alternating gold seams expose the slim waist.
  for(let p=0;p<8;p++) {
    const a=p*Math.PI/4,w=Math.sin(elapsed*2.4+p)*1.7;
    const x=Math.cos(a)*3.6,y=Math.sin(a)*5;
    T(x,y,z+42,Math.cos(a+.6)*4,Math.sin(a+.6)*5,z+42,-7+Math.cos(a)*13+w,Math.sin(a)*15,z+1+(p%3)*2,p%2?robe:ink);
    B(x,y,z+42,-7+Math.cos(a)*13+w,Math.sin(a)*15,z+1+(p%3)*2,.35,.22,brass);
    if(p%2===0) T(x,y,z+39,x+1.7,y+1,z+38,-5+Math.cos(a)*9+w,Math.sin(a)*12,z+5,paper);
  }
  E(-1,0,z+41,4.6,6.2,9,ink); E(0,0,z+47,4.4,7.3,5,robe);
  Q(3,0,z+34,2,5,.8,brass);
  // An actual hourglass in an open six-post cage, not an emissive chest blob.
  for(let post=0;post<6;post++) {
    const a=post*Math.PI/3;
    B(4.6+Math.cos(a)*2.3,Math.sin(a)*3.1,z+36,4.6+Math.cos(a)*2.3,Math.sin(a)*3.1,z+48,.32,.32,brass);
  }
  B(5.4,0,z+37,5.4,0,z+41.6,2,.1,glass); B(5.4,0,z+42.1,5.4,0,z+47,.1,2,glass);
  Q(5,0,z+36,2.8,3.5,.6,brass); Q(5,0,z+48,2.8,3.5,.6,brass);
  // An ivory blind mask, long hood and gilt book-clasp gorget.
  E(-1,0,z+59,4.6,4.2,5.8,ink); E(2.3,0,z+58.5,3.5,3.4,4.8,bone);
  T(5.3,-1,z+60,5.3,1,z+60,6.2,0,z+56,bone);
  Q(5.7,0,z+59,.45,2.8,.65,black); B(5.9,0,z+56.3,5.9,0,z+54,.22,.22,brass);
  B(-3,0,z+62,-8,0,z+72,2.0,.1,ink);
  Q(1,0,z+52,3.5,4.1,.65,brass);
  // The armillary remains readable as rings with empty space between them.
  const ar=21+specialAmount*3;
  for(let n=0;n<24;n++) {
    const a=n*Math.PI/12+elapsed*.09,b=a+Math.PI/12;
    B(-6,Math.cos(a)*ar,z+57+Math.sin(a)*ar,-6,Math.cos(b)*ar,z+57+Math.sin(b)*ar,.5,.5,brass);
    const ob=a+.36,ob2=b+.36;
    B(-6+Math.sin(ob)*7,Math.cos(ob)*17,z+57+Math.sin(ob)*16,
      -6+Math.sin(ob2)*7,Math.cos(ob2)*17,z+57+Math.sin(ob2)*16,.32,.32,aged);
    if(n%3===0) {
      B(-6,Math.cos(a)*ar,z+57+Math.sin(a)*ar,-6,Math.cos(a)*(ar+2.8),z+57+Math.sin(a)*(ar+2.8),.45,.16,brass);
      E(-5.6,Math.cos(a)*ar,z+57+Math.sin(a)*ar,.65,.65,.65,glass);
    }
  }
  B(-6,-ar,z+57,-6,ar,z+57,.3,.3,brass); B(-6,0,z+57-ar,-6,0,z+57+ar,.3,.3,brass);
  for(const side of [-1,1]) {
    const lift=lerp(windAmount*10+specialAmount*6,-4,strikeAmount);
    E(0,side*8,z+48,3.2,3.7,2.6,brass);
    // Fanned manuscript pauldrons and a long narrow brocade sleeve.
    for(let leaf=0;leaf<4;leaf++) {
      Q(-1-leaf*1.4,side*(7.5+leaf*2),z+49-leaf*1.1,3.6,1.6,.32,leaf%2?paper:aged,side*.22);
      B(-4-leaf*1.4,side*(7.5+leaf*2),z+49.5-leaf*1.1,1-leaf*1.4,side*(7.5+leaf*2),z+49.5-leaf*1.1,.2,.2,ink);
    }
    B(0,side*8,z+46,2,side*13,z+40+lift*.6,2.0,1.3,robe);
    B(2,side*13,z+40+lift*.6,6,side*13,z+36+lift,1.3,1.0,ink);
    T(0,side*8,z+46,6,side*13,z+36+lift,1,side*16,z+27+lift,fold);
    E(7,side*13,z+36+lift,1.4,1.2,1.5,bone);
  }
  const lift=lerp(windAmount*10+specialAmount*6,-4,strikeAmount);
  // Open folio in one hand with separate leaves and a raised spine.
  for(const side of [-1,1]) {
    T(11,-13,z+39+lift,11,-13+side*5,z+41+lift,17,-13+side*5,z+41+lift,ruby);
    T(11,-13,z+39.5+lift,11,-13+side*4.7,z+41.5+lift,16.5,-13+side*4.7,z+41.5+lift,paper);
    for(let rule=0;rule<3;rule++) B(12+rule*1.3,-13+side*1,z+40+lift,12+rule*1.3,-13+side*4,z+41.5+lift,.16,.16,aged);
  }
  B(11,-13,z+39+lift,17,-13,z+39+lift,.3,.3,brass);
  // Filigree quill sceptre: a fine shaft with alternating ivory vanes.
  B(8,13,z+4,9,13,z+72,.65,.35,brass);
  for(let feather=0;feather<7;feather++) {
    const zz=z+58+feather*1.7;
    B(9,13,zz,5+feather*.48,13,zz+2.8,.65,.1,paper);
    B(9,13,zz,11.5-feather*.25,13,zz+2.2,.5,.1,paper);
  }
  const count=phase>=3?6:4;
  for(let n=0;n<count;n++) {
    const a=elapsed*.65+n*Math.PI*2/count,r=30+specialAmount*6;
    const x=Math.cos(a)*r,y=Math.sin(a)*r,zz=z+27+Math.sin(a*2+n)*6;
    Q(x,y,zz,3.3,4.1,.7,n%2?ruby:ink,-a);
    Q(x,y,zz+.8,2.9,3.7,.45,paper,-a);
    Q(x,y,zz+1.5,3.4,4.2,.22,n%2?ruby:ink,-a);
    B(x-3,y-3,zz+.7,x-3,y+3,zz+.7,.25,.25,brass);
    if(isWindup||isSpecial) {
      T(x-1,y-2,zz+3,x+3,y+2,zz+5,x-2,y+3,zz+7,paper);
      B(x,y,zz+4,x+1,y+1,zz+6,.16,.16,ink);
    }
  }
}
