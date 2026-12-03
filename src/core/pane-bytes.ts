// The bytes the app writes to a program in a hold pane (M7 step 5, commit 4): a key, a paste.
//
// zellij wrote these itself (`action send-keys`, `paste`), and its web server turned the page's
// keys into what each program had asked for. With hold nothing stands between the app and the
// program, so the app writes what a terminal writes: the forms xterm does for a program that
// asked for nothing ("legacy"), which every program reads.

import { graphemes, lowercased } from './text';

/** A key by zellij's name for it ("Enter", "Up", "F5") or the character it types, and what is held. */
export interface NamedKey {
  key: string;
  shift: boolean;
  ctrl: boolean;
  alt: boolean;
}

export interface KeyModes {
  /** The program asked for application cursor keys (DECCKM): arrows, Home and End as SS3. */
  appCursor: boolean;
  /**
   * The program asked for kitty's first level ("disambiguate"): what the old forms can't tell
   * apart goes as CSI u, as the page writes it (`paneKeyBytes`).
   */
  kitty?: boolean;
}

/** CSI letter keys; with modifiers, CSI 1;m letter. */
const csiLetter: Record<string, string> = { Up: 'A', Down: 'B', Right: 'C', Left: 'D', Home: 'H', End: 'F' };
/** F1–F4: SS3 letter; with modifiers, CSI 1;m letter. */
const ss3Letter: Record<string, string> = { F1: 'P', F2: 'Q', F3: 'R', F4: 'S' };
/** CSI number ~ keys; with modifiers, CSI number;m ~. */
const csiTilde: Record<string, number> = {
  Insert: 2, Delete: 3, PageUp: 5, PageDown: 6,
  F5: 15, F6: 17, F7: 18, F8: 19, F9: 20, F10: 21, F11: 23, F12: 24,
};
/** What Ctrl makes of the characters that aren't letters, as terminals have it. */
const ctrlCodes: Record<string, number> = {
  '@': 0, ' ': 0, '2': 0, '[': 27, '3': 27, '\\': 28, '4': 28, ']': 29, '5': 29, '^': 30, '6': 30,
  '_': 31, '-': 31, '/': 31, '7': 31, '?': 127, '8': 127,
};

/**
 * What a key writes to a program that asked for nothing, or null for a key that isn't one.
 * Where the old forms can't say a modifier (Shift+Enter, Ctrl+Enter), the key goes without it.
 */
export function legacyBytes(k: NamedKey, modes: KeyModes = { appCursor: false }): string | null {
  const m = 1 + (k.shift ? 1 : 0) + (k.alt ? 2 : 0) + (k.ctrl ? 4 : 0);
  const esc = k.alt ? '\x1b' : '';
  const letter = csiLetter[k.key];
  if (letter !== undefined) return m === 1 ? `${modes.appCursor ? '\x1bO' : '\x1b['}${letter}` : `\x1b[1;${String(m)}${letter}`;
  const f = ss3Letter[k.key];
  if (f !== undefined) return m === 1 ? `\x1bO${f}` : `\x1b[1;${String(m)}${f}`;
  const n = csiTilde[k.key];
  if (n !== undefined) return `\x1b[${String(n)}${m === 1 ? '' : `;${String(m)}`}~`;
  switch (k.key) {
    case 'Enter': return `${esc}\r`;
    case 'Esc': return `${esc}\x1b`;
    case 'Tab': return k.shift ? `${esc}\x1b[Z` : `${esc}\t`;
    case 'Backspace': return `${esc}${k.ctrl ? '\b' : '\x7f'}`;
    case 'Space': return `${esc}${k.ctrl ? '\0' : ' '}`;
  }
  if (graphemes(k.key).length !== 1) return null;
  let c = k.key;
  if (k.shift && /^[a-z]$/.test(c)) c = c.toUpperCase();
  if (k.ctrl) {
    const code = /^[a-z]$/i.test(c) ? c.charCodeAt(0) & 0x1f : ctrlCodes[c];
    if (code !== undefined) c = String.fromCharCode(code);
  }
  return `${esc}${c}`;
}

const keyNames = ['Enter', 'Esc', 'Tab', 'Backspace', 'Delete', 'Insert', 'Home', 'End', 'PageUp', 'PageDown', 'Up', 'Down', 'Left', 'Right', 'Space',
  ...Array.from({ length: 12 }, (_, i) => `F${String(i + 1)}`)];

/**
 * The bytes for a key by zellij's name, as `zellijKey` writes them ("Ctrl c", "Alt Shift b",
 * "Enter"). Null for what no terminal can write to a program: Super, or a name that isn't a key.
 */
export function namedKeyBytes(name: string, modes?: KeyModes): string | null {
  const words = name.trim().split(/\s+/).filter((w) => w !== '');
  const base = words.pop();
  if (base === undefined) return null;
  const held = words.map(lowercased);
  if (held.some((w) => !['ctrl', 'alt', 'shift'].includes(w))) return null;
  const key = keyNames.find((n) => lowercased(n) === lowercased(base)) ?? base;
  const k = { key, shift: held.includes('shift'), ctrl: held.includes('ctrl'), alt: held.includes('alt') };
  return (modes?.kitty === true ? kittyBytes(k) : null) ?? legacyBytes(k, modes);
}

/** kitty's numbers for the keys whose old forms say no modifier, or (Esc) start a sequence. */
const kittyCodes: Record<string, number> = { Esc: 27, Enter: 13, Tab: 9, Backspace: 127 };

/**
 * A key as kitty's first level writes it, where that differs from the old forms: Esc; Enter,
 * Tab and Backspace with a modifier; Ctrl with a character. Null for the rest, which go as
 * they always have (arrows, F keys, Alt with a character). The same as `keyBytes`, for the page.
 */
function kittyBytes(k: NamedKey): string | null {
  const m = 1 + (k.shift ? 1 : 0) + (k.alt ? 2 : 0) + (k.ctrl ? 4 : 0);
  const mod = m === 1 ? '' : `;${String(m)}`;
  const code = kittyCodes[k.key];
  if (code !== undefined) return m === 1 && k.key !== 'Esc' ? null : `\x1b[${String(code)}${mod}u`;
  const c = k.key === 'Space' ? ' ' : k.key;
  if (!k.ctrl || graphemes(c).length !== 1) return null;
  return `\x1b[${String(lowercased(c).codePointAt(0) ?? 0)}${mod}u`;
}

const pasteStart = '\x1b[200~', pasteEnd = '\x1b[201~';

/**
 * A paste as a terminal writes it: line ends as Return, and between the bracketed-paste marks
 * when the program asked for them (`bracketed`). The end mark inside the text is taken out, so
 * pasted text can't end the paste early and have its rest read as typed.
 */
export function pasteBytes(text: string, bracketed: boolean): string {
  let lines = text.replace(/\r?\n/g, '\r');
  if (!bracketed) return lines;
  // Until none is left: taking one out can bring the halves of another together.
  while (lines.includes(pasteEnd)) lines = lines.replaceAll(pasteEnd, '');
  return `${pasteStart}${lines}${pasteEnd}`;
}
