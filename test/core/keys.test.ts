import { describe, expect, test } from 'vitest';
import { keyBytes, type KeyPress } from '../../src/core/keys';

/** A key press: "Enter", "Ctrl+c", "Ctrl+Shift+A", "⌘ArrowLeft"; `code` when it matters. */
function press(spec: string, code = ''): KeyPress {
  const parts = spec.split('+');
  let key = parts.pop() ?? '';
  if (key === '' && spec.endsWith('+')) key = '+';
  const meta = key.startsWith('⌘');
  if (meta) key = key.slice(1);
  return { key, code, shift: parts.includes('Shift'), ctrl: parts.includes('Ctrl'), alt: parts.includes('Alt'), meta };
}
const bytes = (spec: string, code?: string) => keyBytes(press(spec, code));

describe('keys that type text are the text input\'s', () => {
  test.each(['a', 'A', 'Shift+A', 'Shift+(', '1', ' ', 'é', '，', '中'])('%s', (k) => {
    expect(bytes(k)).toBeNull();
  });
});

describe('modifiers alone send nothing', () => {
  test.each(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Ctrl+Shift', 'Shift+Control'])('%s', (k) => {
    expect(bytes(k)).toBeNull();
  });
  test.each(['Unidentified', 'Dead', 'Process'])('%s', (k) => { expect(bytes(k)).toBeNull(); });
});

describe('Esc, Enter, Tab and Backspace', () => {
  // zellij drops a lone ESC from the web client: Esc always goes as CSI 27 u.
  test('Esc', () => { expect(bytes('Escape')).toBe('\x1b[27u'); });
  test('Shift+Esc', () => { expect(bytes('Shift+Escape')).toBe('\x1b[27;2u'); });
  test.each([['Enter', '\r'], ['Tab', '\t'], ['Backspace', '\x7f']])('%s keeps its byte', (k, b) => {
    expect(bytes(k)).toBe(b);
  });
  test.each([
    ['Shift+Enter', '\x1b[13;2u'], ['Alt+Enter', '\x1b[13;3u'], ['Ctrl+Enter', '\x1b[13;5u'],
    ['Shift+Tab', '\x1b[9;2u'], ['Ctrl+Tab', '\x1b[9;5u'], ['Ctrl+Shift+Tab', '\x1b[9;6u'],
    ['Alt+Backspace', '\x1b[127;3u'], ['Ctrl+Backspace', '\x1b[127;5u'],
  ])('%s', (k, b) => { expect(bytes(k)).toBe(b); });
});

describe('cursor and editing keys', () => {
  test.each([
    ['ArrowUp', '\x1b[A'], ['ArrowDown', '\x1b[B'], ['ArrowRight', '\x1b[C'], ['ArrowLeft', '\x1b[D'],
    ['Home', '\x1b[H'], ['End', '\x1b[F'],
    ['Shift+ArrowUp', '\x1b[1;2A'], ['Alt+ArrowUp', '\x1b[1;3A'], ['Ctrl+ArrowRight', '\x1b[1;5C'],
    ['Ctrl+Shift+Home', '\x1b[1;6H'],
    ['Insert', '\x1b[2~'], ['Delete', '\x1b[3~'], ['PageUp', '\x1b[5~'], ['PageDown', '\x1b[6~'],
    ['Shift+PageUp', '\x1b[5;2~'], ['Ctrl+Delete', '\x1b[3;5~'],
  ])('%s', (k, b) => { expect(bytes(k)).toBe(b); });
});

describe('function keys', () => {
  test.each([
    ['F1', '\x1bOP'], ['F2', '\x1bOQ'], ['F3', '\x1bOR'], ['F4', '\x1bOS'],
    ['F5', '\x1b[15~'], ['F6', '\x1b[17~'], ['F7', '\x1b[18~'], ['F8', '\x1b[19~'],
    ['F9', '\x1b[20~'], ['F10', '\x1b[21~'], ['F11', '\x1b[23~'], ['F12', '\x1b[24~'],
    ['Shift+F1', '\x1b[1;2P'], ['Ctrl+F4', '\x1b[1;5S'], ['Alt+F5', '\x1b[15;3~'],
  ])('%s', (k, b) => { expect(bytes(k)).toBe(b); });
  test('a key the table has no place for sends nothing', () => { expect(bytes('F13')).toBeNull(); });
});

describe('Ctrl chords: CSI code ; modifiers u, the code being the unshifted key\'s', () => {
  test.each([
    ['Ctrl+a', '\x1b[97;5u'], ['Ctrl+c', '\x1b[99;5u'], ['Ctrl+z', '\x1b[122;5u'],
    ['Ctrl+[', '\x1b[91;5u'], ['Ctrl+ ', '\x1b[32;5u'], ['Ctrl+/', '\x1b[47;5u'],
    ['Ctrl+Alt+x', '\x1b[120;7u'],
    // Shift is a modifier, not another key: ⌃⇧G is g with Ctrl and Shift (zellij takes it).
    ['Ctrl+Shift+G', '\x1b[103;6u'], ['Ctrl+Shift+A', '\x1b[97;6u'],
  ])('%s', (k, b) => { expect(bytes(k)).toBe(b); });
  test('a shifted symbol is its key\'s unshifted character', () => {
    expect(bytes('Ctrl+Shift+@', 'Digit2')).toBe('\x1b[50;6u');
    expect(bytes('Ctrl+Shift+{', 'BracketLeft')).toBe('\x1b[91;6u');
  });
  test('⌥ changes the character; the key is still the one under it', () => {
    expect(bytes('Ctrl+Alt+∑', 'KeyW')).toBe('\x1b[119;7u');
  });
  test('another layout\'s letter is that letter', () => {
    // AZERTY: the key in Q's place types a.
    expect(bytes('Ctrl+a', 'KeyQ')).toBe('\x1b[97;5u');
  });
});

describe('⌥ is Meta: ESC and what the key types without ⌥', () => {
  test.each([
    ['Alt+∫', 'KeyB', '\x1bb'], ['Alt+ƒ', 'KeyF', '\x1bf'], ['Alt+Shift+ı', 'KeyB', '\x1bB'],
    ['Alt+¡', 'Digit1', '\x1b1'], ['Alt+Shift+⁄', 'Digit1', '\x1b!'], ['Alt+≥', 'Period', '\x1b.'],
    // Meta-> and Meta-_ in readline: zellij keeps the character only in this form.
    ['Alt+Shift+˘', 'Period', '\x1b>'], ['Alt+Shift+—', 'Minus', '\x1b_'],
    ['Alt+ ', 'Space', '\x1b '],
    // A dead key (⌥E starts é) is the key under it.
    ['Alt+Dead', 'KeyE', '\x1be'],
  ])('%s on %s', (k, code, b) => { expect(bytes(k, code)).toBe(b); });
  test.each([['Alt+ArrowLeft', '\x1bb'], ['Alt+ArrowRight', '\x1bf']])('%s moves a word, as in a Mac terminal', (k, b) => {
    expect(bytes(k)).toBe(b);
  });
  test('with Shift, ⌥← is a modified arrow', () => { expect(bytes('Alt+Shift+ArrowLeft')).toBe('\x1b[1;4D'); });
  test('on a key a US keyboard doesn\'t have, it types what ⌥ makes', () => {
    expect(bytes('Alt+å', 'IntlBackslash')).toBeNull();
  });
});

describe('⌘ keys are the app\'s', () => {
  test.each(['⌘c', '⌘v', '⌘k', '⌘1', '⌘Enter', '⌘Escape', 'Shift+⌘ArrowLeft', 'Alt+⌘ArrowLeft', 'Ctrl+⌘ArrowLeft'])('%s', (k) => {
    expect(bytes(k)).toBeNull();
  });
  test.each([
    // A Mac terminal's line edits: Ctrl+A, Ctrl+E, Ctrl+U.
    ['⌘ArrowLeft', '\x1b[97;5u'], ['⌘ArrowRight', '\x1b[101;5u'], ['⌘Backspace', '\x1b[117;5u'],
  ])('but %s edits the line', (k, b) => { expect(bytes(k)).toBe(b); });
});
