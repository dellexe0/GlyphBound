// BMP symbols keep the packed glyph index stable in shaders and Canvas fallback.
// No emoji/colour-font dependency: these are outlines, texture marks and runes.
const BASE = " .,:;-~∼=+*#%@&^v·•°×≈≡░▒▓╬╔╗╚╝║═╱╲▲▼◄►◆◇◈◊○●†‡§¤✦✝τ¥ψ♣♠/\\|_<>()[]{}!'\"`?123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz08$";
const SYMBOLS = '─│┌┐└┘├┤┬┴┼╭╮╰╯╴╶╵╷╸╺▀▄█▌▐▖▗▘▝▙▛▜▟▁▂▃▅▆▇▏▎▍▕▰▱◦∙∷⋮⋯⋰⋱⌁⌇⌑⌓⌒⌖⌘⌜⌝⌞⌟⟡⟢⟣⟐✧✶✷✸✹✺✻❋❖☘☙❧❦♧♤♢♡♙♜♞♝⚔⚒⚙⚚⚜☾☽♨♬⍣⌂⋄∆∇∩∪∴∵∠≋≐≠≤≥∞µλΩαβγδεζηθικμνξοπρσυφχω⠁⠂⠄⠈⠐⠠⠤⠒⠶⠿⡀⢀⣀⣄⣆⣇⣧⣷⣿';
const CYRILLIC = 'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдеёжзийклмнопрстуфхцчшщъыьэюя';
export const CHARSET = Array.from(new Set(BASE + SYMBOLS + CYRILLIC + '┄✿❀∿≃⊙∘')).join('');
export const DENSITY_RAMP = ' ·∙,:;∷≃=+*▰▓◆';
export const GLYPH_FONT = 'Consolas, "Cascadia Mono", "Segoe UI Symbol", "DejaVu Sans Mono", monospace';

// Actor glyphs get their own heavier ink bank. Existing world/text indices stay
// unchanged, and only the small material alphabet is duplicated in the atlas.
export const ACTOR_CHARSET = Array.from(new Set('╱╲│─[≡]◊+#▰oc∩∪⊙8∞&vx/\\X<>V+nu/\\mwMW()cuCnUOsz/\\SZ≋⌁?')).join('');
export const ACTOR_GLYPH_OFFSET = CHARSET.length;
export const ATLAS_GLYPHS = CHARSET + ACTOR_CHARSET;

export function createAtlasLayout(count, maxTextureSize = 2048, preferredCell = 56) {
  if (!Number.isInteger(count) || count < 1 || !Number.isFinite(maxTextureSize) || maxTextureSize < 8) throw new RangeError('Invalid glyph atlas dimensions');
  const limit = Math.floor(maxTextureSize);
  const cell = Math.min(preferredCell, Math.floor(limit / Math.ceil(Math.sqrt(count))));
  if (cell < 4) throw new RangeError('Glyph atlas exceeds the texture capacity');
  const columns = Math.min(count, 32, Math.floor(limit / cell));
  const rows = Math.ceil(count / columns);
  // A narrow texture may need more columns than the preferred 32.
  if (rows * cell > limit) {
    const fitColumns = Math.min(count, Math.floor(limit / cell));
    const fitRows = Math.ceil(count / fitColumns);
    if (fitRows * cell > limit) throw new RangeError('Glyph atlas exceeds the texture capacity');
    return { cell, columns: fitColumns, rows: fitRows, width: fitColumns * cell, height: fitRows * cell };
  }
  return { cell, columns, rows, width: columns * cell, height: rows * cell };
}

// Mirrors the vertex shaders and is also useful for validating the atlas edges.
export function glyphAtlasUv(index, u, v, layout) {
  const column = index % layout.columns, row = Math.floor(index / layout.columns);
  return [(column + u) / layout.columns, (layout.rows - 1 - row + v) / layout.rows];
}
