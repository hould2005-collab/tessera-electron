import { expect, test } from 'vitest';
import { appKey, type KeyPress } from '../../src/core/app-keys';

const press = (key: string, o: Partial<KeyPress> = {}): KeyPress =>
  ({ type: 'keyDown', key, code: o.code ?? '', meta: false, control: false, shift: false, alt: false, isAutoRepeat: false, ...o });
const off = { filling: false };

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
  expect(appKey(press('Escape'), { filling: true })).toEqual({ kind: 'intent', intent: { kind: 'viewer', action: 'unfill' } });
  expect(appKey(press('Escape'), off)).toBeNull();
  expect(appKey(press('Escape', { shift: true }), { filling: true })).toBeNull();
});
