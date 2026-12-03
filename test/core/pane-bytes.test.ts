// What the app writes to a program in a hold pane (src/core/pane-bytes.ts): keys by zellij's
// names, as a terminal writes them to a program that asked for nothing, and pastes.
import { describe, expect, test } from 'vitest';
import { zellijKey } from '../../src/core/pane-keys';
import type { KeyPress } from '../../src/core/keys';
import { legacyBytes, namedKeyBytes, pasteBytes } from '../../src/core/pane-bytes';
import { paneKeyBytes } from '../../src/core/pane-page';

const press = (key: string, held: Partial<KeyPress> = {}): KeyPress => ({ key, code: '', shift: false, ctrl: false, alt: false, meta: false, ...held });

const esc = '\x1b';

describe("keys by zellij's names", () => {
  test.each([
    ['Enter', '\r'], ['Esc', esc], ['Tab', '\t'], ['Backspace', '\x7f'], ['Space', ' '],
    ['Up', `${esc}[A`], ['Down', `${esc}[B`], ['Right', `${esc}[C`], ['Left', `${esc}[D`], ['Home', `${esc}[H`], ['End', `${esc}[F`],
    ['Insert', `${esc}[2~`], ['Delete', `${esc}[3~`], ['PageUp', `${esc}[5~`], ['PageDown', `${esc}[6~`],
    ['F1', `${esc}OP`], ['F4', `${esc}OS`], ['F5', `${esc}[15~`], ['F12', `${esc}[24~`],
    ['a', 'a'], ['Z', 'Z'], ['/', '/'], ['é', 'é'], ['好', '好'],
  ])('%s alone', (name, bytes) => { expect(namedKeyBytes(name)).toBe(bytes); });

  test.each([
    ['Ctrl c', '\x03'], ['Ctrl C', '\x03'], ['Ctrl a', '\x01'], ['Ctrl z', '\x1a'], ['Ctrl [', esc], ['Ctrl \\', '\x1c'], ['Ctrl ]', '\x1d'],
    ['Ctrl Space', '\0'], ['Ctrl @', '\0'], ['Ctrl /', '\x1f'], ['Ctrl _', '\x1f'], ['Ctrl ?', '\x7f'], ['Ctrl Backspace', '\b'],
    ['Ctrl Shift a', '\x01'], ['Ctrl 1', '1'],
    ['Alt b', `${esc}b`], ['Alt Shift b', `${esc}B`], ['Alt .', `${esc}.`], ['Alt Enter', `${esc}\r`], ['Alt Backspace', `${esc}\x7f`], ['Alt Esc', `${esc}${esc}`],
    ['Ctrl Alt c', `${esc}\x03`], ['Shift a', 'A'], ['Shift Tab', `${esc}[Z`],
    // What the old forms can't say goes without it.
    ['Shift Enter', '\r'], ['Ctrl Enter', '\r'], ['Ctrl Tab', '\t'],
    ['Shift Up', `${esc}[1;2A`], ['Alt Left', `${esc}[1;3D`], ['Ctrl Right', `${esc}[1;5C`], ['Ctrl Shift End', `${esc}[1;6F`],
    ['Shift F1', `${esc}[1;2P`], ['Ctrl F5', `${esc}[15;5~`], ['Shift Delete', `${esc}[3;2~`], ['Ctrl Alt Shift PageUp', `${esc}[5;8~`],
  ])('%s', (name, bytes) => { expect(namedKeyBytes(name)).toBe(bytes); });

  test('in any case, as zellij takes them, and as `zellijKey` writes what the person typed', () => {
    expect([namedKeyBytes('ctrl C'), namedKeyBytes('ENTER'), namedKeyBytes('alt shift pageup'), namedKeyBytes('  Ctrl   c ')]).toEqual(['\x03', '\r', `${esc}[5;4~`, '\x03']);
    for (const typed of ['Ctrl+c', 'ctrl c', 'Alt Shift b', 'Enter', 'F5', 'Ctrl++', 'x']) {
      const key = zellijKey(typed);
      expect(key.ok && namedKeyBytes(key.value) !== null).toBe(true);
    }
    expect(namedKeyBytes('Ctrl +')).toBe('+');
  });

  test("what no terminal writes isn't a key: Super, nothing, a word", () => {
    expect([namedKeyBytes('Super c'), namedKeyBytes(''), namedKeyBytes('Ctrl'), namedKeyBytes('hello'), namedKeyBytes('Hyper x'), namedKeyBytes('F13')]).toEqual([null, null, null, null, null, null]);
  });

  test("kitty's first level, when the program asked: what the old forms can't tell apart as CSI u, the same as the page writes it", () => {
    const kitty = { appCursor: false, kitty: true };
    const cases: [string, KeyPress, string][] = [
      ['Esc', press('Escape'), `${esc}[27u`],
      ['Shift Enter', press('Enter', { shift: true }), `${esc}[13;2u`],
      ['Ctrl c', press('c', { ctrl: true }), `${esc}[99;5u`],
      ['Ctrl Shift c', press('C', { ctrl: true, shift: true }), `${esc}[99;6u`],
      ['Shift Tab', press('Tab', { shift: true }), `${esc}[9;2u`],
      ['Ctrl Backspace', press('Backspace', { ctrl: true }), `${esc}[127;5u`],
      ['Enter', press('Enter'), '\r'],
      ['Alt b', press('b', { alt: true, code: 'KeyB' }), `${esc}b`],
      ['Up', press('ArrowUp'), `${esc}[A`],
    ];
    for (const [name, k, bytes] of cases) {
      expect(namedKeyBytes(name, kitty)).toBe(bytes);
      expect(paneKeyBytes(k, { appCursor: false, kitty: true })).toBe(bytes);
    }
    // Asked for nothing: the old forms.
    expect([namedKeyBytes('Esc'), namedKeyBytes('Shift Enter'), namedKeyBytes('Ctrl c')]).toEqual([esc, '\r', '\x03']);
  });

  test('application cursor mode: arrows, Home and End alone as SS3; with a modifier as before', () => {
    const app = { appCursor: true };
    expect([namedKeyBytes('Up', app), namedKeyBytes('Home', app), namedKeyBytes('Shift Up', app), namedKeyBytes('Delete', app), namedKeyBytes('F1', app)])
      .toEqual([`${esc}OA`, `${esc}OH`, `${esc}[1;2A`, `${esc}[3~`, `${esc}OP`]);
    expect(legacyBytes({ key: 'Left', shift: false, ctrl: false, alt: false })).toBe(`${esc}[D`);
  });
});

describe('a paste', () => {
  test('line ends go as Return, whatever they were', () => {
    expect(pasteBytes('a\nb\r\nc\rd', false)).toBe('a\rb\rc\rd');
    expect(pasteBytes('', false)).toBe('');
  });
  test('between the marks when the program asked for them', () => {
    expect(pasteBytes('ls -l\npwd', true)).toBe(`${esc}[200~ls -l\rpwd${esc}[201~`);
    expect(pasteBytes('', true)).toBe(`${esc}[200~${esc}[201~`);
  });
  test("the end mark inside the text is taken out: pasted text can't end the paste and be read as typed", () => {
    expect(pasteBytes(`safe${esc}[201~rm -rf x\n`, true)).toBe(`${esc}[200~saferm -rf x\r${esc}[201~`);
    expect(pasteBytes(`a${esc}[20${esc}[201~1~b`, true)).toBe(`${esc}[200~ab${esc}[201~`);
    // Unbracketed there are no marks to end: the text goes as it is.
    expect(pasteBytes(`a${esc}[201~b`, false)).toBe(`a${esc}[201~b`);
  });
});
