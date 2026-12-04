// What a key press sends to zellij.
//
// The terminal page takes keys itself (src/preload/key-input.ts): text comes from the
// browser's text input (EditContext: typed characters, and what an input method commits), and
// every other key from its keydown, through `keyBytes`. Neither xterm.js nor zellij's web
// client sees a key, so their guesses about the order of key and input-method events, which
// lost text in 0.2, are out of the way.
//
// Keys go as the kitty keyboard protocol writes them with "disambiguate escape codes" (its
// first level): each says which key it was. zellij's web server reads them and writes each
// pane the form its program asked for (docs/TESTING.md has the table, checked against zellij
// 0.46.1). Esc must go this way: zellij drops a lone ESC from the web client, and reads the
// key after it wrong.
//
// ⌥ is Meta, as in 0.2: ESC and the character the key types without ⌥. That form rather than
// CSI u, because zellij writes a legacy program ⌥⇧. from CSI u as ESC . (not ESC >).

/** A key press, as KeyboardEvent gives it. */
export interface KeyPress {
  key: string;
  code: string;
  shift: boolean;
  ctrl: boolean;
  alt: boolean;
  meta: boolean;
  /** A key held down, said again. */
  repeat?: boolean;
}

const modifierKeys = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'Fn', 'FnLock', 'Hyper', 'Super', 'NumLock', 'ScrollLock', 'Symbol', 'SymbolLock']);

/** kitty's numbers for the keys it writes as CSI number u. */
const csiU: Record<string, number> = { Escape: 27, Enter: 13, Tab: 9, Backspace: 127 };
/** Those that keep their old byte when no modifier is down (Esc has none zellij takes). */
const plain: Record<string, string> = { Enter: '\r', Tab: '\t', Backspace: '\x7f' };
/** CSI letter keys; with modifiers, CSI 1;m letter. */
const csiLetter: Record<string, string> = { ArrowUp: 'A', ArrowDown: 'B', ArrowRight: 'C', ArrowLeft: 'D', Home: 'H', End: 'F' };
/** F1–F4: SS3 letter; with modifiers, CSI 1;m letter. */
const ss3Letter: Record<string, string> = { F1: 'P', F2: 'Q', F3: 'R', F4: 'S' };
/** CSI number ~ keys; with modifiers, CSI number;m ~. */
const csiTilde: Record<string, number> = {
  Insert: 2, Delete: 3, PageUp: 5, PageDown: 6,
  F5: 15, F6: 17, F7: 18, F8: 19, F9: 20, F10: 21, F11: 23, F12: 24,
};
/** The unshifted character of each key on a US keyboard, for chords whose `key` Shift or ⌥ changed. */
const usKeys: Record<string, string> = {
  Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\',
  Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Space: ' ',
  ...Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`Digit${String(i)}`, String(i)])),
  ...Object.fromEntries(Array.from({ length: 26 }, (_, i) => {
    const c = String.fromCharCode(97 + i);
    return [`Key${c.toUpperCase()}`, c];
  })),
};
/** What Shift types on a US keyboard, where it isn't the upper case. */
const usShifted: Record<string, string> = {
  Backquote: '~', Minus: '_', Equal: '+', BracketLeft: '{', BracketRight: '}', Backslash: '|',
  Semicolon: ':', Quote: '"', Comma: '<', Period: '>', Slash: '?', Space: ' ',
  ...Object.fromEntries(Array.from(')!@#$%^&*(', (c, i) => [`Digit${String(i)}`, c])),
};
/** What a Mac terminal makes of ⌥ with these keys, as 0.2 did: a word back, a word on (Meta b, f). */
const wordMoves: Record<string, string> = { ArrowLeft: 'b', ArrowRight: 'f' };
/** What a Mac terminal makes of ⌘ with these keys: line start, line end, delete to line start. */
const lineEdits: Record<string, string> = { ArrowLeft: 'a', ArrowRight: 'e', Backspace: 'u' };

/** KeyboardEvent's names for keys that don't type a character. */
const namedKey = /^[A-Z][A-Za-z0-9]+$/;

/** kitty's modifier number: 1, plus 1 for Shift, 2 for Alt (⌥), 4 for Ctrl. */
function modifiers(k: KeyPress): number {
  return 1 + (k.shift ? 1 : 0) + (k.alt ? 2 : 0) + (k.ctrl ? 4 : 0);
}

/** The key a chord is on, as kitty numbers it: its unshifted character, lower case. */
function baseKey(k: KeyPress): string {
  const lower = k.key.toLowerCase();
  if (/^[a-z]$/.test(lower)) return lower;
  if (!k.shift && !k.alt) return k.key;
  return usKeys[k.code] ?? lower;
}

/** The character a key types without ⌥, on a US keyboard (⌥ has changed `key`). */
function withoutOption(k: KeyPress): string | null {
  // Enter, ArrowLeft and the like are the tables'. A dead key (⌥E, ⌥U) is the key under it.
  if (k.key !== 'Dead' && namedKey.test(k.key)) return null;
  const base = usKeys[k.code];
  if (base === undefined || !k.shift) return base ?? null;
  return /^[a-z]$/.test(base) ? base.toUpperCase() : usShifted[k.code] ?? base;
}

/**
 * The bytes a key press sends, or null when it sends none here: a modifier alone, a key that
 * types text (the text input sends that, input methods included), and ⌘ shortcuts, which are
 * the app's (but for ⌘← ⌘→ ⌘⌫, the line edits).
 */
export function keyBytes(k: KeyPress): string | null {
  if (modifierKeys.has(k.key)) return null;
  if (k.meta) {
    const edit = lineEdits[k.key];
    if (!edit || k.ctrl || k.alt || k.shift) return null;
    return keyBytes({ key: edit, code: '', shift: false, ctrl: true, alt: false, meta: false });
  }
  if (k.alt && !k.ctrl) {
    const word = wordMoves[k.key];
    if (word && !k.shift) return `\x1b${word}`;
    const typed = withoutOption(k);
    if (typed !== null) return `\x1b${typed}`;
  }
  const m = modifiers(k);
  const u = csiU[k.key];
  if (u !== undefined) {
    const p = plain[k.key];
    if (m === 1 && p) return p;
    return `\x1b[${String(u)}${m === 1 ? '' : `;${String(m)}`}u`;
  }
  const letter = csiLetter[k.key];
  if (letter) return m === 1 ? `\x1b[${letter}` : `\x1b[1;${String(m)}${letter}`;
  const f = ss3Letter[k.key];
  if (f) return m === 1 ? `\x1bO${f}` : `\x1b[1;${String(m)}${f}`;
  const n = csiTilde[k.key];
  if (n !== undefined) return `\x1b[${String(n)}${m === 1 ? '' : `;${String(m)}`}~`;
  // A key that types a character: text, unless Ctrl is down (or ⌥, above). Other keys have names: "F13", "AudioVolumeUp", "Unidentified".
  if (namedKey.test(k.key) || k.key === '' || !k.ctrl) return null;
  const cp = baseKey(k).codePointAt(0);
  return cp === undefined ? null : `\x1b[${String(cp)};${String(m)}u`;
}
