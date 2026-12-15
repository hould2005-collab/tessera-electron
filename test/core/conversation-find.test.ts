// Finding text in a conversation and moving by turns: the keys, what matches, where each goes.

import { describe, expect, test } from 'vitest';
import { appKey, type KeyPress } from '../../src/core/app-keys';
import {
  conversationKey, findFieldKey, findLabel, findLimit, findMatches, firstInView, stepMatch, turnJump, type FindPiece,
} from '../../src/core/conversation-find';
import type { ComposerKey } from '../../src/core/conversation-page';
import { allItems, menuBar } from '../../src/core/menus';
import { keyBytes } from '../../src/core/keys';
import { MAC, ref, world } from './snapshot-fixture';

const k = (key: string, o: Partial<ComposerKey> = {}): ComposerKey =>
  ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, isComposing: false, repeat: false, ...o });

/** An Electron accelerator as the key press it stands for on a Mac. */
function asKey(accelerator: string): ComposerKey {
  const parts = accelerator.split('+');
  // "Cmd++" ends in the key "+": the last part is the key, whatever it is.
  const key = accelerator.endsWith('++') ? '+' : parts.at(-1) ?? '';
  const mods = new Set(parts.slice(0, accelerator.endsWith('++') ? -2 : -1).map((m) => m.toLowerCase()));
  const has = (...names: string[]) => names.some((n) => mods.has(n));
  const shift = has('shift');
  const named: Record<string, string> = { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', plus: '+', tab: 'Tab', space: ' ' };
  const base = named[key.toLowerCase()] ?? key;
  // A letter with ⇧ comes as a capital.
  const letter = base.length === 1 ? (shift ? base.toUpperCase() : base.toLowerCase()) : base;
  return k(letter, {
    metaKey: has('cmd', 'command', 'cmdorctrl', 'commandorcontrol', 'meta', 'super'),
    ctrlKey: has('ctrl', 'control'),
    altKey: has('alt', 'option', 'altgr'),
    shiftKey: shift,
  });
}

describe('the keys', () => {
  test('⌘F finds; ⌘G and ⇧⌘G go through the matches; ⌥⌘↑ and ⌥⌘↓ go by turns', () => {
    expect([conversationKey(k('f', { metaKey: true })), conversationKey(k('g', { metaKey: true })), conversationKey(k('G', { metaKey: true, shiftKey: true }))])
      .toEqual(['find', 'findNext', 'findPrevious']);
    expect([conversationKey(k('ArrowUp', { metaKey: true, altKey: true })), conversationKey(k('ArrowDown', { metaKey: true, altKey: true }))])
      .toEqual(['previousTurn', 'nextTurn']);
  });
  test('not without ⌘, with ⌃, as an input method composes, or with other keys held', () => {
    for (const x of [k('f'), k('f', { metaKey: true, ctrlKey: true }), k('f', { metaKey: true, isComposing: true }), k('f', { metaKey: true, shiftKey: true }),
      k('f', { metaKey: true, altKey: true }), k('ArrowUp', { metaKey: true }), k('ArrowDown', { metaKey: true, altKey: true, shiftKey: true }), k('ArrowDown', { altKey: true })]) {
      expect(conversationKey(x), JSON.stringify(x)).toBeNull();
    }
  });
  test("no table of the app's has them: neither main's keys nor a menu's, so they reach the page", () => {
    const presses: KeyPress[] = [
      { type: 'keyDown', key: 'f', code: 'KeyF', meta: true, control: false, shift: false, alt: false, isAutoRepeat: false },
      { type: 'keyDown', key: 'g', code: 'KeyG', meta: true, control: false, shift: false, alt: false, isAutoRepeat: false },
      { type: 'keyDown', key: 'G', code: 'KeyG', meta: true, control: false, shift: true, alt: false, isAutoRepeat: false },
      { type: 'keyDown', key: 'ArrowUp', code: 'ArrowUp', meta: true, control: false, shift: false, alt: true, isAutoRepeat: false },
      { type: 'keyDown', key: 'ArrowDown', code: 'ArrowDown', meta: true, control: false, shift: false, alt: true, isAutoRepeat: false },
    ];
    // Any key with ⌘ ends ⌘ held alone; nothing more is taken.
    for (const p of presses) expect(appKey(p, { filling: false, from: 'conversation' }), p.key).toEqual({ kind: 'metaDone' });
    // Each menu's accelerator read as the key it is, however it is spelt (CmdOrCtrl+F, Cmd+Alt+Up).
    const accelerators = allItems(menuBar(world({ selection: ref(MAC, '~/life-ops') })).flatMap((m) => m.items)).flatMap((i) => (i.accelerator === undefined ? [] : [i.accelerator]));
    expect(accelerators.length).toBeGreaterThan(10);
    for (const a of accelerators) expect(conversationKey(asKey(a)), a).toBeNull();
    // The reading itself.
    expect(['CmdOrCtrl+F', 'Command+Shift+G', 'Cmd+Alt+Up', 'Option+Cmd+Down'].map((a) => conversationKey(asKey(a)))).toEqual(['find', 'findPrevious', 'previousTurn', 'nextTurn']);
    // ⌘ keys are the app's, never a terminal's (but for the line edits).
    for (const p of presses) expect(keyBytes({ key: p.key, code: p.code, shift: p.shift, ctrl: false, alt: p.alt, meta: true })).toBeNull();
  });
  test('in the find field: Return and ⇧Return go through the matches, Esc closes it', () => {
    expect([findFieldKey(k('Enter')), findFieldKey(k('Enter', { shiftKey: true })), findFieldKey(k('Escape'))]).toEqual(['next', 'previous', 'close']);
    expect([findFieldKey(k('Enter', { isComposing: true })), findFieldKey(k('Escape', { metaKey: true })), findFieldKey(k('a'))]).toEqual([null, null, null]);
  });
});

describe('what matches', () => {
  const pieces = (...xs: (string | [string])[]): FindPiece[] => xs.map((x) => (typeof x === 'string' ? { text: x, apart: false } : { text: x[0], apart: true }));
  const spans = (ps: FindPiece[], q: string) => findMatches(ps, q).map((m) => [m.from.piece, m.from.at, m.to.piece, m.to.at]);
  test('in a piece, and across pieces of one block (a word in bold, then plain)', () => {
    expect(spans(pieces(['The parse fails']), 'parse')).toEqual([[0, 4, 0, 9]]);
    expect(spans(pieces(['The '], 'pa', 'rse fails'), 'parse')).toEqual([[1, 0, 2, 3]]);
    // Each place, not one inside another's.
    expect(spans(pieces(['aaaa']), 'aa')).toEqual([[0, 0, 0, 2], [0, 2, 0, 4]]);
  });
  test('never across blocks', () => {
    expect(spans(pieces(['end of one'], ['two starts']), 'onetwo')).toEqual([]);
    expect(spans(pieces(['end of one'], ['two starts']), 'one two')).toEqual([]);
  });
  test('its case counts only when it has a capital, as in scroll mode', () => {
    expect(spans(pieces(['Parse and parse']), 'parse')).toEqual([[0, 0, 0, 5], [0, 10, 0, 15]]);
    expect(spans(pieces(['Parse and parse']), 'Parse')).toEqual([[0, 0, 0, 5]]);
  });
  test("a character whose lower case is longer stays where it is: places are the text's own", () => {
    // "İ" lowers to two characters; the match after it is still at its place.
    expect(spans(pieces(['İx parse']), 'parse')).toEqual([[0, 3, 0, 8]]);
    expect(spans(pieces(['😀 parse']), 'parse')).toEqual([[0, 3, 0, 8]]);
  });
  test('nothing for nothing typed; at most the limit', () => {
    expect(findMatches(pieces(['abc']), '')).toEqual([]);
    expect(findMatches(pieces(['a'.repeat(findLimit + 5)]), 'a')).toHaveLength(findLimit);
  });
});

describe('going through them', () => {
  test('next and previous, round from the last to the first', () => {
    expect([stepMatch(0, 3, false), stepMatch(2, 3, false), stepMatch(0, 3, true), stepMatch(-1, 3, false), stepMatch(-1, 3, true), stepMatch(5, 3, false), stepMatch(0, 0, false)])
      .toEqual([1, 0, 2, 0, 2, 0, -1]);
  });
  test('a new search starts at the first in view, else the nearest above it', () => {
    expect([firstInView([10, 300, 900], 250), firstInView([10, 300, 900], 0), firstInView([10, 300], 1000), firstInView([], 0)]).toEqual([1, 0, 1, -1]);
  });
  test('the count', () => {
    expect([findLabel('', -1, 0), findLabel('x', -1, 0), findLabel('x', 2, 12), findLabel('x', -1, 1), findLabel('x', 0, findLimit)])
      .toEqual(['', 'No match', '3 of 12', '1 match', `1 of ${String(findLimit)}+`]);
  });
});

test('by turns: down to the next turn, and past the last to the end; up to the turn above, and past the first to the start', () => {
  const tops = [12, 400, 1200];
  expect([turnJump(tops, 0, 2000, true), turnJump(tops, 12, 2000, true), turnJump(tops, 401, 2000, true), turnJump(tops, 1200, 2000, true), turnJump(tops, 2000, 2000, true)])
    .toEqual([12, 400, 1200, 2000, null]);
  // A turn's top below what can be scrolled to: the end.
  expect(turnJump(tops, 400, 900, true)).toBe(900);
  expect([turnJump(tops, 1200, 2000, false), turnJump(tops, 900, 2000, false), turnJump(tops, 12, 2000, false), turnJump(tops, 2, 2000, false), turnJump(tops, 0, 2000, false)])
    .toEqual([400, 400, 0, 0, null]);
});
