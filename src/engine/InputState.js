const MOVEMENT_CODES = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight', 'ShiftLeft', 'ShiftRight']);
const clamp = value => Math.max(-1, Math.min(1, Number.isFinite(value) ? value : 0));

// Walk parents too: clicks/keypresses may originate in an editor's child span.
// No DOM globals are needed, so the same policy can be tested without a browser.
export function isTextEntry(target) {
  for (let node = target; node; node = node.parentElement) {
    const tag = String(node.tagName || '').toLowerCase();
    if (['input', 'textarea', 'select'].includes(tag)) return true;
    const editable = node.getAttribute?.('contenteditable');
    if (editable !== null && editable !== undefined) return String(editable).toLowerCase() !== 'false';
    if (node.isContentEditable || node.getAttribute?.('role') === 'textbox') return true;
  }
  return false;
}

export function isGameKeyboardEvent(event) {
  return !event.isComposing && event.keyCode !== 229 && !event.ctrlKey && !event.metaKey && !event.altKey && !isTextEntry(event.target);
}

export function gameplayInputPolicy({ hidden = false, blurred = false, menu = false, panel = false, dialogue = false, editing = false, room = false } = {}) {
  const background = hidden || blurred;
  const blocked = background || menu || panel || dialogue || editing;
  // The host keeps its live room ticking while input is neutral. Offline combat
  // pauses on focus loss, even when the OS leaves the window visibly exposed.
  return { background, blocked, paused: blocked && !room };
}

export class GameInputState {
  constructor() { this.keys = new Set(); }
  press(event) {
    // Repeats must never recreate a key which a blur/modal reset already cleared.
    if (event.repeat || !isGameKeyboardEvent(event)) return false;
    if (MOVEMENT_CODES.has(event.code)) this.keys.add(event.code);
    return true;
  }
  release(code) { this.keys.delete(code); }
  clear() { this.keys.clear(); }
  movement({ blocked = false, touchX = 0, touchY = 0, touchSprint = false } = {}) {
    if (blocked) return { forward: 0, right: 0, sprint: false };
    const keys = this.keys;
    const forward = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
    const right = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
    return { forward: clamp(forward - touchY), right: clamp(right + touchX), sprint: keys.has('ShiftLeft') || keys.has('ShiftRight') || !!touchSprint };
  }
}
