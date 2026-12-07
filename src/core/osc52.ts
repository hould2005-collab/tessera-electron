// OSC 52: a program in a pane puts text on the clipboard (neovim's yank over ssh, tmux's copy).
// zellij's page gives the Mac's clipboard what its pane says (0.2); this is the same for a hold
// pane, decided here and carried out by the page. A program never reads the clipboard.

import { base64Decode, utf8Decode } from './utf8';

/** The most a program copies at once, in bytes: more is dropped whole, never cut. */
export const copyLimit = 1_000_000;

/**
 * The text an OSC 52's data (`Pc ; Pd`, what follows `52;`) puts on the clipboard, or null for
 * none: a read (`?`), a selection that isn't one, base64 that isn't, nothing, or too much.
 * Every selection is the Mac's one clipboard. Padding may be left off, as tmux leaves it.
 */
export function osc52Copy(data: string): string | null {
  const at = data.indexOf(';');
  if (at < 0) return null;
  const selection = data.slice(0, at), payload = data.slice(at + 1);
  if (!/^[cpqs0-7]*$/.test(selection)) return null;
  if (payload === '' || payload === '?' || payload.length > Math.ceil(copyLimit / 3) * 4) return null;
  const bare = payload.replace(/=+$/, '');
  if (bare.length % 4 === 1) return null;
  const bytes = base64Decode(bare + '='.repeat((4 - (bare.length % 4)) % 4));
  if (bytes === null || bytes.length === 0 || bytes.length > copyLimit) return null;
  return utf8Decode(bytes);
}
