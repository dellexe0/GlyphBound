import test from 'node:test';
import assert from 'node:assert/strict';
import { GameInputState, gameplayInputPolicy, isTextEntry, isGameKeyboardEvent } from '../src/engine/InputState.js';

const key = (code, extra = {}) => ({ code, repeat: false, ...extra });
const element = (tagName, attrs = {}, parentElement = null) => ({ tagName, parentElement, getAttribute: name => Object.hasOwn(attrs, name) ? attrs[name] : null });

test('movement and sprint clear on reset and held-key repeats cannot resurrect them', () => {
  const input = new GameInputState();
  input.press(key('KeyW')); input.press(key('ShiftLeft'));
  assert.deepEqual(input.movement(), { forward: 1, right: 0, sprint: true });
  input.clear(); input.press(key('KeyW', { repeat: true })); input.press(key('ShiftLeft', { repeat: true }));
  assert.deepEqual(input.movement(), { forward: 0, right: 0, sprint: false });
  input.release('KeyW'); input.press(key('KeyW'));
  assert.equal(input.movement().forward, 1);
  input.release('KeyW'); assert.equal(input.movement().forward, 0);
});

test('text fields, nested editors, IME and browser shortcuts never become game commands', () => {
  const editor = element('div', { contenteditable: 'true' });
  for (const target of [element('input'), element('textarea'), element('select'), element('span', {}, editor), element('div', { role: 'textbox' })]) {
    assert.ok(isTextEntry(target));
    assert.equal(isGameKeyboardEvent(key('KeyF', { target })), false);
    const input = new GameInputState(); input.press(key('KeyW', { target })); assert.equal(input.keys.size, 0);
  }
  assert.equal(isTextEntry(element('span', { contenteditable: 'false' }, editor)), false);
  for (const extra of [{ isComposing: true }, { keyCode: 229 }, { ctrlKey: true }, { altKey: true }, { metaKey: true }]) assert.equal(isGameKeyboardEvent(key('KeyG', extra)), false);
  assert.equal(isGameKeyboardEvent(key('KeyF')), true);
});

test('offline focus loss pauses combat, live rooms keep simulation but block all input', () => {
  for (const blocker of ['hidden', 'blurred', 'menu', 'panel', 'dialogue', 'editing']) {
    assert.equal(gameplayInputPolicy({ [blocker]: true }).paused, true);
    const live = gameplayInputPolicy({ [blocker]: true, room: true });
    assert.equal(live.blocked, true); assert.equal(live.paused, false);
  }
  assert.deepEqual(gameplayInputPolicy(), { background: false, blocked: false, paused: false });
});

test('touch and keyboard movement combine safely and every blocked state is neutral', () => {
  const input = new GameInputState(); input.press(key('KeyW')); input.press(key('ArrowRight'));
  assert.deepEqual(input.movement({ touchX: .9, touchY: -.9, touchSprint: true }), { forward: 1, right: 1, sprint: true });
  assert.deepEqual(input.movement({ blocked: true, touchX: 1, touchY: -1, touchSprint: true }), { forward: 0, right: 0, sprint: false });
  input.clear(); assert.deepEqual(input.movement({ touchX: NaN, touchY: Infinity }), { forward: 0, right: 0, sprint: false });
});
