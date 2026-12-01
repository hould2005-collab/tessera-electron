// Driving a terminal pane for `tessera`: `keys`, `type` and `write`, each on zellij's own
// actions with the pane's id, so they work with no client attached.

import { shq } from './shell';
import { graphemes, lowercased } from './text';

type Result<T> = { ok: true; value: T } | { ok: false; message: string };

const modifiers = ['Ctrl', 'Alt', 'Shift', 'Super'];
/** zellij's names for keys that don't type a character (zellij 0.46.1 takes them in any case). */
const named = ['Enter', 'Esc', 'Tab', 'Backspace', 'Delete', 'Insert', 'Home', 'End', 'PageUp', 'PageDown',
  'Up', 'Down', 'Left', 'Right', 'Space', ...Array.from({ length: 12 }, (_, i) => `F${String(i + 1)}`)];

/**
 * A key as `zellij action send-keys` takes it ("Ctrl c", "Alt Shift b", "Enter", "a"), or why
 * it isn't one. "Ctrl+c" is taken too. zellij itself only prints a warning for a key it
 * doesn't know, and the keys before it are already sent.
 */
export function zellijKey(text: string): Result<string> {
  const bad = (): Result<string> => ({
    ok: false,
    message: `“${text}” isn't a key. A key is a character or one of ${named.slice(0, 15).join(', ')}, F1–F12, `
      + `after any of ${modifiers.join(', ')}: "Ctrl c", "Alt Shift b".`,
  });
  const words = text.trim().split(/\s+/).filter((w) => w !== '').flatMap((w) => {
    // "Ctrl+c", "Ctrl+Shift+a", "Ctrl++".
    const m = /^((?:(?:ctrl|alt|shift|super)\+)+)(.+)$/i.exec(w);
    return m?.[1] !== undefined && m[2] !== undefined ? [...m[1].split('+').filter((x) => x !== ''), m[2]] : [w];
  });
  const base = words.pop();
  if (base === undefined) return bad();
  const mods: string[] = [];
  for (const w of words) {
    const m = modifiers.find((x) => lowercased(x) === lowercased(w));
    if (m === undefined || mods.includes(m)) return bad();
    mods.push(m);
  }
  const name = named.find((x) => lowercased(x) === lowercased(base));
  if (name === undefined && graphemes(base).length !== 1) return bad();
  return { ok: true, value: [...mods, name ?? base].join(' ') };
}

/**
 * Presses keys in a pane. zellij writes them as a legacy program reads them, also to one that
 * asked for the kitty keyboard protocol (BACKLOG.md).
 */
export function keysScript(z: string, session: string, pane: number, keys: readonly string[]): string {
  return `${shq(z)} --session ${shq(session)} action send-keys --pane-id terminal_${String(pane)} ${keys.map(shq).join(' ')} 2>&1`;
}

/** Types characters, with no paste around them and no Return. */
export function typeScript(z: string, session: string, pane: number, text: string): string {
  return `${shq(z)} --session ${shq(session)} action write-chars --pane-id terminal_${String(pane)} ${shq(text)} 2>&1`;
}

/**
 * `action write` takes each byte as an argument, so a long write goes in pieces of this many
 * bytes, well under any host's argument limit.
 */
export const writeChunk = 4096;

/** Writes bytes as they are: escape sequences, control characters, text that isn't UTF-8. */
export function writeScript(z: string, session: string, pane: number, bytes: Uint8Array): string {
  if (bytes.length === 0) return 'true';
  const lines: string[] = [];
  for (let i = 0; i < bytes.length; i += writeChunk) {
    const part = Array.from(bytes.subarray(i, i + writeChunk), String).join(' ');
    lines.push(`${shq(z)} --session ${shq(session)} action write --pane-id terminal_${String(pane)} ${part} 2>&1 || exit 1`);
  }
  return lines.join('\n');
}
