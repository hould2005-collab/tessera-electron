import { expect, test } from 'vitest';
import { appKey, fileStepKey, type KeyPress } from '../../src/core/app-keys';

const press = (key: string, o: Partial<KeyPress> = {}): KeyPress =>
  ({ type: 'keyDown', key, code: o.code ?? '', meta: false, control: false, shift: false, alt: false, isAutoRepeat: false, ...o });
const off = { filling: false, from: 'window' } as const;

test('⌃⇥ goes back to the last session; ⌃⇧⇥ and ⌘⇥ are not it', () => {
  expect(appKey(press('Tab', { control: true }), off)).toEqual({ kind: 'intent', intent: { kind: 'lastSession' } });
  expect(appKey(press('Tab', { control: true, shift: true }), off)).toBeNull();
  expect(appKey(press('Tab', { control: true, type: 'keyUp' }), off)).toBeNull();
  expect(appKey(press('Tab'), off)).toBeNull();
});

test('⌘= makes the font bigger, as ⌘+ does', () => {
  expect(appKey(press('=', { meta: true, code: 'Equal' }), off)).toEqual({ kind: 'intent', intent: { kind: 'fontStep', by: 1 } });
  // ⌘⇧= is ⌘+, the menu's own.
  expect(appKey(press('+', { meta: true, shift: true, code: 'Equal' }), off)).toEqual({ kind: 'metaDone' });
});

test('⌘ alone: down starts the hints, up or another key ends them', () => {
  expect(appKey(press('Meta', { meta: true }), off)).toEqual({ kind: 'metaDown' });
  expect(appKey(press('Meta', { meta: true, isAutoRepeat: true }), off)).toBeNull();
  expect(appKey(press('Meta', { meta: true, shift: true }), off)).toBeNull();
  expect(appKey(press('Meta', { type: 'keyUp' }), off)).toEqual({ kind: 'metaDone' });
  expect(appKey(press('k', { meta: true, code: 'KeyK' }), off)).toEqual({ kind: 'metaDone' });
  expect(appKey(press('a'), off)).toBeNull();
});

test('Esc leaves the viewer filling the window, and only then is taken', () => {
  expect(appKey(press('Escape'), { filling: true, from: 'viewer' })).toEqual({ kind: 'intent', intent: { kind: 'viewer', action: 'unfill' } });
  expect(appKey(press('Escape'), off)).toBeNull();
  expect(appKey(press('Escape', { shift: true }), { filling: true, from: 'viewer' })).toBeNull();
});

test('⌥⌘[ and ⌥⌘] go back and forward, by the keys\' place, wherever the keys are', () => {
  for (const from of ['window', 'terminal', 'viewer', 'conversation', 'overlay'] as const) {
    expect(appKey(press('“', { meta: true, alt: true, code: 'BracketLeft' }), { filling: false, from })).toEqual({ kind: 'intent', intent: { kind: 'back' } });
    expect(appKey(press('‘', { meta: true, alt: true, code: 'BracketRight' }), { filling: false, from })).toEqual({ kind: 'intent', intent: { kind: 'forward' } });
  }
  // ⌘[ ⌘] are the menu's (the session's agents), ⇧⌘[ ⇧⌘] the terminal's tabs.
  expect(appKey(press('[', { meta: true, code: 'BracketLeft' }), off)).toEqual({ kind: 'metaDone' });
  expect(appKey(press('[', { meta: true, alt: true, control: true, code: 'BracketLeft' }), off)).toEqual({ kind: 'metaDone' });
});

test('⌘↓ and ⌘↑ are the next and previous session from a terminal or the sidebar, and the cursor\'s elsewhere', () => {
  const down = press('ArrowDown', { meta: true, code: 'ArrowDown' });
  const up = press('ArrowUp', { meta: true, code: 'ArrowUp' });
  for (const from of ['window', 'terminal'] as const) {
    expect(appKey(down, { filling: false, from })).toEqual({ kind: 'intent', intent: { kind: 'neighbour', delta: 1 } });
    expect(appKey(up, { filling: false, from })).toEqual({ kind: 'intent', intent: { kind: 'neighbour', delta: -1 } });
  }
  // The viewer's text, a conversation's box, the palette and sheets: the top and the end.
  for (const from of ['viewer', 'conversation', 'overlay', 'corner'] as const) {
    expect(appKey(down, { filling: false, from })).toEqual({ kind: 'metaDone' });
  }
  // ⌥⌘↓ is nothing now; ⇧⌘↓ selects to the end; ⌃⌘↓ is the pane below.
  expect(appKey(press('ArrowDown', { meta: true, alt: true, code: 'ArrowDown' }), off)).toEqual({ kind: 'metaDone' });
  expect(appKey(press('ArrowDown', { meta: true, shift: true, code: 'ArrowDown' }), off)).toEqual({ kind: 'metaDone' });
  expect(appKey(press('ArrowDown', { meta: true, control: true, code: 'ArrowDown' }), off))
    .toEqual({ kind: 'intent', intent: { kind: 'terminalMove', move: { kind: 'focus', direction: 'down' }, repeat: false } });
});

test("⌥⌘→ and ⌥⌘← step the viewer through its file's folder, by the keys' place, but not from the overlay or a conversation", () => {
  const right = press('ArrowRight', { meta: true, alt: true, code: 'ArrowRight' });
  const left = press('ArrowLeft', { meta: true, alt: true, code: 'ArrowLeft' });
  for (const from of ['window', 'terminal', 'viewer', 'corner'] as const) {
    expect(appKey(right, { filling: false, from })).toEqual({ kind: 'intent', intent: { kind: 'viewerStep', delta: 1, repeat: false } });
    expect(appKey(left, { filling: true, from })).toEqual({ kind: 'intent', intent: { kind: 'viewerStep', delta: -1, repeat: false } });
  }
  expect(appKey({ ...right, isAutoRepeat: true }, off)).toEqual({ kind: 'intent', intent: { kind: 'viewerStep', delta: 1, repeat: true } });
  // The palette's and sheets' fields; a conversation's page takes them itself, outside its box.
  for (const from of ['overlay', 'conversation'] as const) expect(appKey(right, { filling: false, from })).toEqual({ kind: 'metaDone' });
  // ⌘→ is the line's end, ⌃⌘→ the pane to the right, ⌥⇧⌘→ nothing of ours.
  expect(appKey(press('ArrowRight', { meta: true, code: 'ArrowRight' }), off)).toEqual({ kind: 'metaDone' });
  expect(appKey(press('ArrowRight', { meta: true, control: true, code: 'ArrowRight' }), off))
    .toEqual({ kind: 'intent', intent: { kind: 'terminalMove', move: { kind: 'focus', direction: 'right' }, repeat: false } });
  expect(appKey(press('ArrowRight', { meta: true, alt: true, shift: true, code: 'ArrowRight' }), off)).toEqual({ kind: 'metaDone' });
  expect(fileStepKey({ code: 'ArrowRight', meta: false, control: false, alt: true, shift: false })).toBeNull();
  expect(fileStepKey({ code: 'ArrowUp', meta: true, control: false, alt: true, shift: false })).toBeNull();
});
