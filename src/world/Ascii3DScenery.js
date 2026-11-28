import { Ascii3DBuffer, flushBakedStaticCells, clamp, lerp } from '../engine/Ascii3DRasterizer.js';
import { matRgb } from '../entities/Ascii3DModels.js';
import { BRIDGE_HALF_SPAN } from './WorldSketchMap.js';

const propBuf = new Ascii3DBuffer(64, 64, 120, 120, false);
const staticPropCache = new Map();

export function buildExpeditionCamp3D(buf, variant = 0) {
  const wood = matRgb(.37, .24, .13, 3), rope = matRgb(.65, .48, .25, 1);
  const cloth = variant % 2 ? matRgb(.18, .42, .47, 1) : matRgb(.28, .38, .24, 1);
  const hem = matRgb(.82, .60, .28, 2), lamp = matRgb(1, .72, .24, 2, .65);
  // Open-front canvas pavilion with separate roof panels and load-bearing posts.
  for (const x of [-25, 25]) for (const y of [-16, 16]) buf.addCapsule(x,y,0,x,y,27,1.1,.8,wood);
  buf.addCapsule(0,-20,39,0,20,39,1.4,1.1,wood);
  for (const side of [-1, 1]) {
    buf.addTri(0,-21,39,0,21,39,side*30,-21,24,cloth);
    buf.addTri(0,21,39,side*30,21,24,side*30,-21,24,cloth);
    buf.addCapsule(side*30,-21,24,side*30,21,24,.8,.8,hem);
    buf.addTri(side*25,-16,0,side*25,16,0,side*25,16,25,cloth);
    buf.addTri(side*25,-16,0,side*25,16,25,side*25,-16,25,cloth);
    buf.addCapsule(side*30,20,24,side*39,28,0,.25,.2,rope);
  }
  buf.addBox(0,-16,11,24,.6,11,cloth);
  buf.addBox(-12,0,4,6,7,4,wood); buf.addBox(12,-6,3,5,6,3,wood);
  buf.addCapsule(36,-11,0,36,-11,48,1,.7,wood);
  buf.addTri(36,-11,47,53,-11,42,36,-11,35,cloth);
  buf.addCapsule(-31,18,0,-31,18,24,.8,.7,wood);
  buf.addBox(-31,18,23,2.5,2.5,3,hem); buf.addEllipsoid(-31,18,23,1.6,1.6,2,lamp);
}

export function emitPureAscii3DProp({
  renderer,
  toScreenX,
  toScreenY,
  worldX,
  worldY,
  worldZ = 0,
  worldTiltY = 1.0,
  cols = 32,
  rows = 32,
  worldSpanX = 96,
  worldSpanY = 96,
  cellScreenSize = 4.2,
  alphaMult = 0.96,
  isReflection = false,
  mirrorClipCheck = null,
  rimColor = null,
  lanternPos = null,
  elapsed = 0,
  cacheKey = null,
  windSway = 0,
  fogColor = null,
  fogAmt = 0,
  buildProp
}) {
  if (renderer.queueWorldObject && !renderer.drawingWorldObjects && !isReflection) {
    const options = arguments[0];
    renderer.queueWorldObject(worldY, () => emitPureAscii3DProp(options));
    return;
  }
  cols = Math.round(cols * 1.65);
  rows = Math.round(rows * 1.08);
  cellScreenSize = worldSpanX / cols * 1.92 * Math.abs(toScreenX(worldX + 1) - toScreenX(worldX));
  if (cacheKey) {
    cacheKey = `${cacheKey}_${worldX}_${worldY}_${worldZ}_${cols}_${rows}_${worldSpanX}_${worldSpanY}`;
    let baked = staticPropCache.get(cacheKey);
    if (!baked) {
      if (staticPropCache.size >= 1200) staticPropCache.delete(staticPropCache.keys().next().value);
      propBuf.resize(cols, rows, worldSpanX, worldSpanY, isReflection);
      buildProp(propBuf);
      baked = propBuf.bakeStaticCells(worldX, worldY, worldZ);
      staticPropCache.set(cacheKey, baked);
    }
    flushBakedStaticCells(baked, {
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
      elapsed, windSway, fogColor, fogAmt
    });
    return;
  }

  propBuf.resize(cols, rows, worldSpanX, worldSpanY, isReflection);
  buildProp(propBuf);
  propBuf.flushToAscii({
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
    fogColor,
    fogAmt
  });
}

/**
 * 1. Spiral Mossy Watchtower High Ground (Download(3).mp4!)
 * Real 3D concentric hollow masonry ring + spiral ascending stairs + crenellated parapet + ivy + summit brazier!
 */
export function buildWatchtower3D(buf, elapsed) {
  const stoneOuter = matRgb(0.58, 0.63, 0.7, 3);
  const stoneInner = matRgb(0.46, 0.52, 0.58, 3);
  const stairStone = matRgb(0.68, 0.72, 0.78, 3);
  const moss = matRgb(0.26, 0.64, 0.24, 5);
  const fire = matRgb(1.0, 0.64, 0.18, 2, 0.95);

  // Outer cylindrical bastioned shell with open archway at South-West ground ramp (angle ~ 1.75)
  buf.addCylinderRing(0, 0, 0, 23, 69, 54, stoneOuter, {
    crenels: 14,
    crenelH: 5,
    archGapAngle: 1.75,
    archGapWidth: 0.45,
    archMaxZ: 18
  });

  // Spiral Ascending 3D Stone Staircase Steps circling clockwise around outer/inner drum!
  for (let s = 0; s < 14; s++) {
    const t = s / 13;
    const ang = 1.8 + t * Math.PI * 1.62;
    const rStep = lerp(52, 43, t);
    const sx = Math.cos(ang) * rStep;
    const sy = Math.sin(ang) * rStep;
    const sz = lerp(1.5, 26.5, t);
    buf.addBox(sx, sy, sz * 0.5, 7.5, 5.2, sz * 0.5 + 1.2, stairStone, ang);
    if (s % 4 === 1) {
      buf.addEllipsoid(sx + Math.cos(ang) * 5, sy + Math.sin(ang) * 5, sz + 2.5, 4.5, 4.5, 3.0, moss);
    }
  }

  // Central Elevated Keep Terrace (walkable Z = 28!) + Crenellated Summit Parapet
  buf.addCylinderRing(0, 0, 0, 28, 38, 0, stoneInner);
  buf.addCylinderRing(0, 0, 28, 35, 40, 34, stoneOuter, { crenels: 10, crenelH: 4 });

  // Creeping 3D Ivy & Moss Clusters over ancient weathered stone
  const mossSpots = [
    [-58, 22, 16, 8, 7, 5],
    [-40, 48, 12, 9, 6, 4],
    [48, 36, 18, 7, 8, 5],
    [-22, 34, 29, 7, 6, 3.5],
    [26, -24, 30, 6, 7, 3.5]
  ];
  for (const [mx, my, mz, rx, ry, rz] of mossSpots) {
    buf.addEllipsoid(mx, my, mz, rx, ry, rz, moss);
  }

  // Summit Brazier Stand + Flickering Fire Core (Z = 28..35)
  buf.addCylinderRing(0, 0, 28, 31.5, 5.2, 3.2, matRgb(0.28, 0.28, 0.32, 3));
  buf.addEllipsoid(0, 0, 32.5 + Math.sin(elapsed * 8) * 0.6, 3.8, 3.8, 3.6, fire);
}

/**
 * 2. Ruined Brick Fortress Gate Archway Overtaken by Vines (Download(4).mp4!)
 */
export function buildFortressGate3D(buf) {
  const brickMain = matRgb(0.54, 0.6, 0.68, 3);
  const brickDark = matRgb(0.38, 0.42, 0.5, 3);
  const vineMoss = matRgb(0.22, 0.58, 0.22, 5);

  // Flanking Curtain Walls & Protruding Square Flanking Bastion Towers
  buf.addBox(-56, 0, 21, 34, 11, 21, brickMain, 0);
  buf.addBox(56, 0, 21, 34, 11, 21, brickMain, 0);
  buf.addBox(-84, 3, 25, 13, 15, 25, brickDark, 0);
  buf.addBox(84, 3, 25, 13, 15, 25, brickDark, 0);

  // Central Vaulted Arch Lintel above open walkway (Z = 24..46, open below Z = 24!)
  buf.addBox(0, 0, 36, 26, 12, 10, brickMain, 0);
  // Arched Voussoir Haunches curving inward cleanly around gateway opening
  buf.addBox(-19, 0, 21, 5.5, 11.5, 6, brickDark, 0.25);
  buf.addBox(19, 0, 21, 5.5, 11.5, 6, brickDark, -0.25);

  // Jagged Crumbling Merlon Battlements along roof crown
  for (let mx = -84; mx <= 84; mx += 16) {
    if (Math.abs(mx) === 12) continue;
    const hMerlon = Math.abs(mx) > 65 ? 5.5 : 4.2;
    buf.addBox(mx, 0, 44 + hMerlon, 5.2, 9.0, hMerlon, brickMain, 0);
  }

  // Overgrown Climbing 3D Ivy Vines draping over bricks & arch keystone
  const vines = [
    [-20, 8, 38, 10, 5, 8],
    [-16, 10, 28, 7, 4, 6],
    [22, 8, 34, 9, 5, 7],
    [48, 9, 26, 11, 5, 9],
    [-58, 9, 24, 12, 5, 9],
    [6, 10, 41, 8, 4, 6]
  ];
  for (const [vx, vy, vz, rx, ry, rz] of vines) {
    buf.addEllipsoid(vx, vy, vz, rx, ry, rz, vineMoss);
  }
}

/**
 * 3. Crisp Sculpted Conifer, Oak, Weeping Willow, Autumn Maple & Twisted Dead Trees!
 */
export function buildTree3D(buf, t, elapsed) {
  const sc = t.scale || 1.0;
  const sway = Math.sin(elapsed * 1.55 + t.x * 0.03) * 1.6 * sc;
  const variant = Math.sin(t.x * 0.039 + t.y * 0.071);
  const barkDark = t.kind === 'autumn' ? matRgb(0.32, 0.18, 0.12, 8) : matRgb(0.30, 0.22, 0.14, 8);
  const barkLit = matRgb(0.42, 0.30, 0.20, 8);

  // Clean flared root base & slender vertical trunk (z = 0..24)
  buf.addCapsule(0, 0, 1, sway * 0.18, 0, 23 * sc, 3.2 * sc, 1.7 * sc, barkDark);
  buf.addCapsule(-2.2 * sc, 0, 0.5, 0, 0, 5.5 * sc, 1.8 * sc, 1.2 * sc, barkDark);
  buf.addCapsule( 2.2 * sc, 0, 0.5, 0, 0, 5.5 * sc, 1.8 * sc, 1.2 * sc, barkLit);
  for (let i = 0; i < 3; i++) {
    const a = i * Math.PI * 2 / 3 + variant;
    buf.addCapsule(Math.cos(a) * 7 * sc, Math.sin(a) * 6 * sc, 0.5,
      Math.cos(a) * 1.4 * sc, Math.sin(a) * 1.4 * sc, 6 * sc, 0.7 * sc, 1.6 * sc, barkDark);
  }

  if (t.kind === 'dead') {
    const snag = matRgb(0.34, 0.34, 0.38, 8);
    buf.addCapsule(0, 0, 14 * sc, -11 * sc, -3 * sc, 34 * sc, 1.5 * sc, 0.6 * sc, snag);
    buf.addCapsule(0, 0, 16 * sc,  12 * sc,  3 * sc, 36 * sc, 1.4 * sc, 0.5 * sc, snag);
    buf.addCapsule(-5 * sc, -1 * sc, 24 * sc, -14 * sc, 4 * sc, 42 * sc, 0.9 * sc, 0.4 * sc, snag);
    return;
  }

  if (t.kind === 'pine') {
    const pineDark = matRgb(0.10, 0.25, 0.19, 5);
    const pineMid = matRgb(0.17, 0.39, 0.27, 5);
    const pineTip = matRgb(0.27, 0.47, 0.32, 5);
    for (let level = 0; level < 7; level++) {
      const height = (21 + level * 5) * sc;
      const spread = (18 - level * 2.3) * sc;
      for (let branch = 0; branch < 4; branch++) {
        const angle = branch * Math.PI * .5 + level * 1.93;
        const x = Math.cos(angle) * spread * .58 + sway * level / 7;
        const y = Math.sin(angle) * spread * .48;
        buf.addCapsule(0, 0, height + sc, x, y, height - 3 * sc, .7 * sc, .3 * sc, barkDark);
        buf.addEllipsoid(x, y, height, Math.max(2.2, spread * .58), Math.max(2, spread * .43), (3 + level * .16) * sc, branch % 3 === 0 ? pineDark : branch % 3 === 1 ? pineMid : pineTip);
      }
    }
    return;
  }

  if (t.kind === 'willow') {
    const wDark = matRgb(0.13, 0.32, 0.24, 5);
    const wMid = matRgb(0.20, 0.47, 0.34, 5);
    const wTip = matRgb(0.31, 0.58, 0.40, 5);
    buf.addCapsule(sway * 0.15, 0, 18 * sc, -8 * sc + sway * 0.4, 2 * sc, 30 * sc, 1.8 * sc, 1.0 * sc, barkDark);
    buf.addCapsule(sway * 0.15, 0, 18 * sc,  8 * sc + sway * 0.4, -2 * sc, 30 * sc, 1.8 * sc, 1.0 * sc, barkLit);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 + variant * 0.2;
      const fx = Math.cos(a) * (12.5 + variant * 1.8) * sc + sway * 0.6;
      const fy = Math.sin(a) * 10 * sc;
      const endZ = (12 + (i % 3) * 3 + variant) * sc;
      buf.addCapsule(fx * 0.2, fy * 0.2, 31 * sc, fx, fy, 34 * sc, 0.9 * sc, 0.35 * sc, barkLit);
      buf.addEllipsoid(fx * 0.8, fy * 0.8, 34 * sc, 5.8 * sc, 4.6 * sc, 3.5 * sc, i % 2 ? wMid : wTip);
      buf.addCapsule(fx, fy, 32 * sc, fx * 1.22 + sway * 0.25, fy * 1.2, endZ,
        1.6 * sc, 0.4 * sc, i % 2 === 0 ? wDark : wMid);
      if (i % 2 === 0) buf.addCapsule(fx * 0.85, fy * 0.85, 32 * sc,
        fx * 1.12 - 2 * sc, fy * 1.16, endZ + 3 * sc, 0.8 * sc, 0.2 * sc, wTip);
    }
    buf.addEllipsoid(sway * 0.6, 0, 38 * sc, 12.5 * sc, 10.5 * sc, 6 * sc, wTip);
    return;
  }

  // Forked boughs above trunk for Oak & Autumn Maple
  buf.addCapsule(sway * 0.15, 0, 17 * sc, -9 * sc + sway * 0.35,  3 * sc, 29 * sc, 1.8 * sc, 1.0 * sc, barkDark);
  buf.addCapsule(sway * 0.15, 0, 18 * sc,  9 * sc + sway * 0.35, -3 * sc, 30 * sc, 1.8 * sc, 1.0 * sc, barkLit);

  const isAut = t.kind === 'autumn';
  const leafDark = isAut ? matRgb(0.40, 0.20, 0.08, 5) : matRgb(0.12, 0.29, 0.18, 5);
  const leafMid  = isAut ? matRgb(0.54, 0.31, 0.12, 5) : matRgb(0.19, 0.42, 0.25, 5);
  const leafTop  = isAut ? matRgb(0.65, 0.42, 0.19, 5) : matRgb(0.28, 0.52, 0.32, 5);

  const lobes = [
    [-11, -3, 31, 11.5, 9.5, 6.8, leafDark],
    [ 11,  3, 32, 11.5, 9.5, 6.8, leafMid],
    [ -3,  9, 31, 10.5, 8.8, 6.2, leafDark],
    [  3, -9, 33, 10.5, 8.8, 6.2, leafMid],
    [  0,  0, 41, 13.0, 11.2, 7.6, leafTop]
  ];
  for (const [lx, ly, lz, rx, ry, rz, m] of lobes) {
    buf.addEllipsoid(lx * sc + sway * 0.55, ly * sc, (lz + variant * lx * 0.18) * sc,
      rx * sc * (1 + variant * 0.08), ry * sc, rz * sc, m);
    buf.addEllipsoid((lx * 1.28 + 1.5) * sc + sway * 0.7, ly * 1.18 * sc,
      (lz - 3.5 + variant * 2) * sc, rx * 0.45 * sc, ry * 0.48 * sc, rz * 0.64 * sc, leafDark);
  }
}

/**
 * 4. 3D Stratified Boulder / Cliff Formation + Sunlit Moss Cap!
 */
export function buildBoulder3D(buf, rx, ry, hasMoss, isAutumn) {
  // Coursed masonry (type 3) belongs to buildings. These mineral surfaces get
  // their breaks from the rock volumes, without repeating brick/mortar bands.
  const mineral = (r, g, b) => ({ ...matRgb(r, g, b, 10), surfaceStyle: 1 });
  const stoneMain = isAutumn ? mineral(.40, .36, .31) : mineral(.32, .40, .43);
  const stoneRim = isAutumn ? mineral(.54, .49, .41) : mineral(.48, .55, .57);
  const stoneSplit = isAutumn ? mineral(.31, .29, .26) : mineral(.25, .32, .35);
  const moss = { ...matRgb(.19, .37, .24, 5), surfaceStyle: 1 };
  const hZ = ry * 1.38;
  const lean = Math.sin(rx * .61 + ry * .37) * .08;

  // Two unequal weathered shoulders meet along a recessed split, with a
  // rounded off-centre crown and separate fallen toes. Preserve the old 1.05h
  // summit and caller-sized footprint, including the narrow reflection frame.
  buf.addEllipsoid(-rx * .18, ry * .04, hZ * .34,
    rx * .76, ry * .72, hZ * .36, stoneMain, 0, .11);
  buf.addEllipsoid(rx * (.27 + lean), -ry * .10, hZ * .43,
    rx * .61, ry * .62, hZ * .43, stoneSplit, 0, .12);
  buf.addEllipsoid(-rx * (.19 + lean), -ry * .13, hZ * .75,
    rx * .44, ry * .46, hZ * .30, stoneRim, 0, .09);
  buf.addEllipsoid(-rx * .74, ry * .30, hZ * .13,
    rx * .30, ry * .36, hZ * .17, stoneSplit, 0, .13);
  buf.addEllipsoid(rx * .56, ry * .43, hZ * .14,
    rx * .34, ry * .34, hZ * .18, stoneMain, 0, .12);
  if (hasMoss) {
    buf.addEllipsoid(-rx * (.20 + lean), -ry * .14, hZ * 1.025,
      rx * .26, ry * .27, hZ * .045, moss);
    buf.addEllipsoid(rx * (.47 + lean), ry * .02, hZ * .82,
      rx * .19, ry * .23, hZ * .055, moss);
  }
}

/** Small water-worn slate outcrops, rather than the tall masonry cliff model. */
export function buildLagoonBank3D(buf, bank) {
  // Type 3 is coursed masonry in the rasterizer. Natural slate uses the compact
  // mineral surface instead, with relief and separate stones supplying its seams.
  const slate = [
    { ...matRgb(.35, .43, .47, 10), surfaceStyle: 1 },
    { ...matRgb(.43, .51, .54, 10), surfaceStyle: 1 },
    { ...matRgb(.50, .57, .59, 10), surfaceStyle: 1 },
    { ...matRgb(.29, .37, .40, 10), surfaceStyle: 1 }
  ];
  const moss = { ...matRgb(.19, .33, .25, 5), surfaceStyle: 1 };
  // A reflected model includes the complete elevation above sea level. Its
  // water-plane anchor stays at Z=0, so clipping and projection agree exactly.
  const anchorZ = buf.mirrorZ ? 0 : bank.z;
  for (const s of bank.stones) {
    const z = s.groundZ - anchorZ + s.rz * .62;
    const mat = slate[s.tone];
    buf.addEllipsoid(s.x, s.y, z, s.rx, s.ry, s.rz, mat, s.yaw, .10);
    // An offset crown breaks the perfect ovoid and catches a quieter silver rim.
    if (!s.cobble) {
      buf.addEllipsoid(s.x - s.rx * .18, s.y - s.ry * .12, z + s.rz * .40,
        s.rx * .72, s.ry * .68, s.rz * .60, slate[(s.tone + 1) % 3], s.yaw + .21, .08);
    }
    if (s.moss) {
      buf.addEllipsoid(s.x - s.rx * .20, s.y - s.ry * .10, z + s.rz * .91,
        s.rx * .35, s.ry * .29, Math.max(.7, s.rz * .10), moss, s.yaw);
    }
  }
}

/**
 * 5. Ancient Arched Stone River Bridge with Parapets & 4 Glowing Corner Lanterns!
 */
export function buildBridge3D(buf) {
  const deckStone = matRgb(0.43, 0.48, 0.52, 3);
  const railStone = matRgb(0.62, 0.66, 0.68, 3);
  const darkStone = matRgb(0.29, 0.34, 0.37, 3);
  const iron = matRgb(0.24, 0.26, 0.25, 2);
  const ember = matRgb(1.0, 0.66, 0.22, 2, 0.75);

  // The slab tops and getWalkZ use exactly the same arch, including the banks.
  for (let i = -8; i <= 8; i++) {
    const bx = i * 10.5;
    const deckZ = 18 + Math.cos((bx / BRIDGE_HALF_SPAN) * Math.PI * 0.5) * 12;
    buf.addBox(bx, 0, deckZ - 2, 5.5, 22, 2, i % 3 ? deckStone : railStone);
    for (const side of [-1, 1]) {
      const y = side * 23.5;
      buf.addBox(bx, y, deckZ + 3.5, 5.5, 2.2, 3.5, deckStone);
      buf.addBox(bx, y, deckZ + 7.8, 5.5, 3.0, 1.2, railStone);
      // Voussoirs under the deck form a shallow open arch over the current.
      buf.addBox(bx, y, deckZ - 5.4, 5.4, 3.0, 1.8, i % 2 ? railStone : darkStone);
    }
  }
  for (const ex of [-82, 82]) {
    for (const ey of [-25, 25]) {
      buf.addBox(ex, ey, 9, 8, 7, 9, darkStone);
      buf.addCylinderRing(ex, ey, 19, 34, 3.1, 0, railStone);
      buf.addBox(ex, ey, 36.5, 4.2, 4.2, 3.2, iron);
      buf.addEllipsoid(ex, ey, 36.5, 2.3, 2.3, 2.4, ember);
      buf.addBox(ex, ey, 40.4, 5, 5, 0.8, railStone);
    }
  }
}

/**
 * 6. Ruined 3D Stone / Crypt Pillars & Bone Monoliths!
 */
export function buildPillar3D(buf, variant = 'bastion') {
  const stone = variant === 'crypt' ? matRgb(0.42, 0.38, 0.56, 3) : variant === 'wyrm' ? matRgb(0.62, 0.64, 0.7, 3) : matRgb(0.56, 0.64, 0.72, 3);
  const flame = variant === 'crypt' ? matRgb(0.45, 0.92, 0.85, 2, 0.95) : variant === 'wyrm' ? matRgb(1.0, 0.42, 0.18, 2, 0.95) : matRgb(1.0, 0.68, 0.2, 2, 0.95);
  const dark = matRgb(stone.r * 0.66, stone.g * 0.66, stone.b * 0.66, 3);
  buf.addBox(0, 0, 2, 9.5, 9.5, 2, dark, 0.16);
  buf.addBox(0, 0, 5, 7.8, 7.8, 1.2, stone, 0.16);
  if (variant === 'wyrm') {
    buf.addBox(0, 0, 19, 5.2, 5.2, 12.5, dark, 0.28);
    for (let i = 0; i < 3; i++) {
      const a = i * Math.PI * 2 / 3;
      const x = Math.cos(a), y = Math.sin(a);
      buf.addCapsule(x * 5, y * 5, 24, x * 9, y * 9, 36, 1.8, 0.35, stone);
    }
    buf.addEllipsoid(0, 0, 34, 2.7, 2.7, 5.0, flame);
  } else if (variant === 'crypt') {
    buf.addCylinderRing(0, 0, 6, 30, 5.3, 0, dark);
    for (const side of [-1, 1]) for (let z = 13; z <= 25; z += 6) {
      buf.addCapsule(side * 3.5, 3, z + 2, side * 7.5, 0, z, 1.0, 0.6, stone);
    }
    buf.addEllipsoid(0, 0, 33, 5.4, 4.3, 5.2, stone);
    for (const x of [-2.4, 2.4]) buf.addEllipsoid(x, 3.8, 34, 1.1, 0.7, 1.3, flame);
    buf.addEllipsoid(0, 0, 41, 2.6, 2.6, 4.2, flame);
  } else {
    buf.addCylinderRing(0, 0, 6, 32, 5.8, 0, stone);
    for (const z of [11, 24]) buf.addCylinderRing(0, 0, z, z + 1.6, 6.7, 0, dark);
    buf.addBox(0, 0, 33, 7.8, 7.8, 2, stone, 0.16);
    buf.addEllipsoid(0, 0, 39, 3.0, 3.0, 4.2, flame);
  }
}

/**
 * 7. Destructible 3D Wooden Scaffolds, Supply Crates & Glowing Hanging Lanterns!
 */
export function buildDestructible3D(buf, d) {
  const wood = matRgb(0.6, 0.42, 0.22, 1);
  const iron = matRgb(0.48, 0.52, 0.58, 2);
  const fire = matRgb(1.0, 0.68, 0.2, 2, 0.95);
  if (d.kind === 'scaffold') {
    for (const sx of [-10, 10]) {
      for (const sy of [-6, 6]) {
        buf.addCapsule(sx, sy, 0, sx, sy, 24, 1.5, 1.3, wood);
      }
    }
    buf.addBox(0, 0, 23, 13, 8, 1.8, wood, 0);
    buf.addBox(0, 0, 11, 12, 7, 1.2, iron, 0);
  } else {
    buf.addBox(0, 0, 7.5, 8, 8, 7.5, wood, 0.15);
    buf.addBox(0, 0, 7.5, 8.3, 1.6, 7.8, iron, 0.15);
  }
  if (d.lantern) {
    buf.addEllipsoid(11, 2, 19, 3.2, 3.2, 3.5, fire);
  }
}

/**
 * 8. Shattered Pale Citadel Horizon Landmark (Far North Reachable Skyline!)
 */
export function buildCitadelHorizon3D(buf, elapsed) {
  const paleStone = matRgb(0.67, 0.73, 0.80, 3);
  const darkStone = matRgb(0.29, 0.34, 0.41, 3);
  const goldSpire = matRgb(0.72, 0.59, 0.31, 2, 0.14);
  const runeGlow = matRgb(0.42, 0.69, 0.82, 6, 0.55);
  const recess = matRgb(0.10, 0.15, 0.21, 3);

  // A stepped foundation anchors the silhouette; broken wings differ in height.
  buf.addBox(0, -8, 3, 94, 36, 3, darkStone);
  buf.addBox(0, -8, 7, 89, 32, 1.4, paleStone);
  buf.addCylinderRing(-64, -12, 0, 74, 22, 14, darkStone, { crenels: 8, crenelH: 6 });
  buf.addCylinderRing(64, -12, 0, 65, 22, 14, darkStone, { crenels: 7, crenelH: 7 });
  buf.addCylinderRing(0, -18, 0, 102, 34, 22, paleStone, { crenels: 10, crenelH: 7, archGapAngle: 1.57, archGapWidth: 0.4, archMaxZ: 28 });

  for (const side of [-1, 1]) {
    const x = side * 64, towerTop = side < 0 ? 74 : 65;
    for (const z of [16, 42, towerTop - 10]) buf.addCylinderRing(x, -12, z, z + 2.1, 22.8, 14, paleStone);
    // Recessed lancet windows and narrow illuminated tracery on the near faces.
    buf.addBox(x, 10.2, 47, 3.1, 0.7, 8.8, recess);
    buf.addBox(x, 11.0, 47, 0.7, 0.45, 7.6, runeGlow);
    buf.addTri(x - 3.1, 11.1, 55.5, x + 3.1, 11.1, 55.5, x, 11.1, 61, paleStone);
    buf.addBox(side * 31, -1, 34, 3.2, 7, 28, darkStone);
    buf.addCapsule(side * 44, 12, 7, side * 31, -1, 58, 4.2, 2.0, paleStone);
    buf.addCapsule(side * 77, -13, towerTop - 2, side * 73, -13, towerTop + 21, 3.1, 0.4, goldSpire);
  }
  for (const z of [24, 58, 88]) buf.addCylinderRing(0, -18, z, z + 2.2, 34.6, 22, darkStone);
  for (const x of [-13, 13]) {
    buf.addBox(x, 14.0, 60, 3.5, 0.8, 13, recess);
    buf.addBox(x, 15.0, 60, 0.75, 0.4, 11, runeGlow);
    buf.addTri(x - 3.5, 15, 73, x + 3.5, 15, 73, x, 15, 80, darkStone);
  }

  // Broken spanning viaduct arches between towers
  buf.addBox(-41, -14, 46, 18, 7, 4, paleStone, 0);
  buf.addBox(43, -14, 46, 16, 7, 4, paleStone, 0);
  for (const x of [-49, -37, 39, 51]) buf.addBox(x, -8, 52, 2.2, 2.4, 3.5, darkStone);
  buf.addBox(0, -18, 92, 14, 14, 5, goldSpire, 0.78);

  // Floating Astral Crystal & Orbiting Runes above Shattered Crown
  const hover = Math.sin(elapsed * 2.2) * 3.5;
  const crystalZ = 122 + hover;
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI * 0.5, b = (i + 1) * Math.PI * 0.5;
    const ax = Math.cos(a) * 7.5, ay = -18 + Math.sin(a) * 7.5;
    const bx = Math.cos(b) * 7.5, by = -18 + Math.sin(b) * 7.5;
    buf.addTri(ax, ay, crystalZ, bx, by, crystalZ, 0, -18, crystalZ + 16, runeGlow);
    buf.addTri(ax, ay, crystalZ, bx, by, crystalZ, 0, -18, crystalZ - 10, runeGlow);
  }
  for (let i = 0; i < 4; i++) {
    const a = elapsed * 1.4 + (i * Math.PI) / 2;
    buf.addBox(Math.cos(a) * 26, -18 + Math.sin(a) * 20, 114 + Math.sin(elapsed * 3 + i) * 3, 2.5, 2.5, 5.5, goldSpire, a);
  }
}

/**
 * 9. Far-East Crimson Obelisk Sanctum & Far-West Elderwood Horizon Ridge Spires!
 */
export function buildHorizonVistaTower3D(buf, variant = 'obelisk', elapsed = 0) {
  if (variant === 'obelisk') {
    const obsidian = matRgb(0.32, 0.22, 0.28, 3);
    const crimson = matRgb(0.85, 0.24, 0.16, 2, 0.72);
    buf.addBox(0, 0, 38, 13, 13, 38, obsidian, 0.2);
    buf.addBox(0, 0, 78, 8, 8, 12, crimson, 0.2);
    buf.addEllipsoid(0, 0, 96 + Math.sin(elapsed * 3) * 2.5, 5.5, 5.5, 7.5, matRgb(1.0, 0.62, 0.2, 2, 0.92));
  } else {
    const stone = matRgb(0.42, 0.5, 0.56, 3);
    const beacon = matRgb(0.65, 0.92, 1.0, 2, 0.9);
    buf.addCylinderRing(0, 0, 0, 68, 18, 10, stone, { crenels: 6, crenelH: 5 });
    buf.addEllipsoid(0, 0, 76, 6.2, 6.2, 6.2, beacon);
  }
}
