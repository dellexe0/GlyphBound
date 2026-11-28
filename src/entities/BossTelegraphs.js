// Ground marks and active hit fronts share world-space radii with combat.
// Camera projection supplies the perspective; squashing Y here would lie about reach.
export function drawBossEffect(renderer, fx, { toScreenX, toScreenY, gScale = 1, elapsed = 0, groundZ = () => 0 }) {
  const r = fx.r ?? 1, g = fx.g ?? .45, b = fx.b ?? .2;
  const point = (x, y, size, glyph, alpha, glow = true) => renderer.drawGlyph(
    toScreenX(x), toScreenY(y, groundZ(x, y)), size * gScale, glyph, r, g, b, alpha, glow);
  if (fx.delay > 0) {
    const radius = fx.warningRadius || fx.maxRadius || fx.radius || 18;
    const points = Math.max(24, Math.min(64, Math.ceil(radius * .32)));
    const pulse = .55 + Math.sin(elapsed * 8) * .15;
    for (let i = 0; i < points; i++) {
      const angle = i / points * Math.PI * 2;
      point(fx.x + Math.cos(angle) * radius, fx.y + Math.sin(angle) * radius,
        i % 4 === 0 ? 8 : 5.5, i % 4 === 0 ? '◇' : '·', pulse, false);
    }
    point(fx.x, fx.y, 9, '╳', .7, false);
    return;
  }
  const progress = Math.max(0, Math.min(1, fx.age / fx.life));
  if (fx.kind === 'ring') {
    const radius = progress * fx.maxRadius;
    const points = Math.max(24, Math.min(64, Math.ceil(radius * .32)));
    for (let i = 0; i < points; i++) {
      const angle = i / points * Math.PI * 2 + elapsed * 2;
      point(fx.x + Math.cos(angle) * radius, fx.y + Math.sin(angle) * radius,
        11.5 - progress * 3.5, i % 2 === 0 ? fx.ch : '✧', (1 - progress) * .92);
    }
  } else if (fx.kind === 'bolt') {
    point(fx.x, fx.y, 13, fx.ch, (1 - progress * .4) * .96);
    point(fx.x - fx.vx * .03, fx.y - fx.vy * .03, 9.5, '+', (1 - progress) * .65);
  }
}
