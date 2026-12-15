// Keys main takes before any page or the menu (`before-input-event` on every view), as 0.2's
// window did: ⌃⇥ (the menu shows it but can't have it), ⌘= beside ⌘+, ⌘ held alone for the
// rows' ⌘1–9 hints, and Esc while the viewer fills the window. ⌥⌘[ ⌥⌘] go back and forward
// through the sessions looked at, and ⌘↓ ⌘↑ to the next and previous session, but only from a
// terminal or the window's page: in the viewer and a conversation's box they move the cursor.
// ⌥⌘→ ⌥⌘← step the viewer through its file's folder from anywhere but the overlay's fields and
// a conversation, whose page takes them itself outside its box (`fileStepKey`).
// And the terminal's moves (M7): brackets, digits and arrows by the key's place, so ⇧⌘] is the
// same key whatever ⇧ makes of ] and ⌥ doesn't turn ⌥⌘[ into ⌥⌘“; letters by their character,
// as the menu takes them (⌘D is the key marked D on Dvorak too), by place only where ⌥ has
// changed it.

import type { Intent } from './api';
import type { PageKind } from './app-page';
import { makesSomething, type PaneDirection, type TerminalMove } from './terminal-moves';

/** Electron's `Input`, as much as is read. */
export interface KeyPress {
  type: string;
  key: string;
  code: string;
  meta: boolean;
  control: boolean;
  shift: boolean;
  alt: boolean;
  isAutoRepeat: boolean;
}

/** How long ⌘ is held alone before the hints show. */
export const hintsAfterMs = 450;

export type KeyAction =
  /** The store does this, and the key goes no further. */
  | { kind: 'intent'; intent: Intent }
  /** ⌘ went down alone: the hints show if it stays so for `hintsAfterMs`. */
  | { kind: 'metaDown' }
  /** ⌘ came up, or another key came with it: no hints. The key goes on. */
  | { kind: 'metaDone' }
  /** Taken and dropped: it reaches neither the page nor the menu (whose item would act). */
  | { kind: 'dropped' };

/** Where a key was pressed: one of the app's pages, or a view. */
export type KeyFrom = PageKind | 'terminal' | 'viewer' | 'conversation';

/** The window's page (the sidebar: no text to edit there) and the terminals: where ⌘↓ ⌘↑ aren't the cursor's. */
const sessionArrowsFrom = (from: KeyFrom): boolean => from === 'window' || from === 'terminal';

export function appKey(k: KeyPress, o: { filling: boolean; from: KeyFrom }): KeyAction | null {
  const down = k.type === 'keyDown' || k.type === 'rawKeyDown';
  if (k.key === 'Meta') {
    if (down && !k.isAutoRepeat && !k.control && !k.alt && !k.shift) return { kind: 'metaDown' };
    return k.type === 'keyUp' ? { kind: 'metaDone' } : null;
  }
  if (!down) return null;
  if (k.control && !k.meta && !k.alt && !k.shift && k.key === 'Tab') return { kind: 'intent', intent: { kind: 'lastSession' } };
  if (k.meta && !k.control && !k.alt && !k.shift && k.code === 'Equal') return { kind: 'intent', intent: { kind: 'fontStep', by: 1 } };
  if (o.filling && k.key === 'Escape' && !k.meta && !k.control && !k.alt && !k.shift) return { kind: 'intent', intent: { kind: 'viewer', action: 'unfill' } };
  const session = sessionKey(k, o.from);
  if (session !== null) return { kind: 'intent', intent: session };
  const step = fileStepFrom(o.from) ? fileStepKey(k) : null;
  if (step !== null) return { kind: 'intent', intent: { kind: 'viewerStep', delta: step, repeat: k.isAutoRepeat } };
  const move = terminalMoveKey(k);
  if (move !== null) {
    // A key held down doesn't make a tab or pane per repeat.
    if (k.isAutoRepeat && makesSomething(move)) return { kind: 'dropped' };
    return { kind: 'intent', intent: { kind: 'terminalMove', move, repeat: k.isAutoRepeat } };
  }
  // Any other key while ⌘ is down: a shortcut, not ⌘ held alone.
  return k.meta ? { kind: 'metaDone' } : null;
}

/** ⌥⌘[ ⌥⌘] back and forward, by the keys' place; ⌘↓ ⌘↑ the next and previous session, from a terminal or the window's page. */
export function sessionKey(k: KeyPress, from: KeyFrom): Intent | null {
  if (!k.meta || k.control || k.shift) return null;
  if (k.alt && k.code === 'BracketLeft') return { kind: 'back' };
  if (k.alt && k.code === 'BracketRight') return { kind: 'forward' };
  if (k.alt || !sessionArrowsFrom(from)) return null;
  if (k.code === 'ArrowDown') return { kind: 'neighbour', delta: 1 };
  if (k.code === 'ArrowUp') return { kind: 'neighbour', delta: -1 };
  return null;
}

/**
 * Where main takes ⌥⌘→ ⌥⌘←: not from the overlay (the palette and sheets are text, over the
 * viewer), nor a conversation, where main can't see whether its box has the keys: its page
 * asks for the step itself when the box doesn't.
 */
const fileStepFrom = (from: KeyFrom): boolean => from !== 'overlay' && from !== 'conversation';

/** ⌥⌘→ ⌥⌘←, by the keys' place: the next (1) or previous (-1) file in the viewer's folder. */
export function fileStepKey(k: { code: string; meta: boolean; control: boolean; alt: boolean; shift: boolean }): 1 | -1 | null {
  if (!k.meta || !k.alt || k.control || k.shift) return null;
  return k.code === 'ArrowRight' ? 1 : k.code === 'ArrowLeft' ? -1 : null;
}

/** The letter a key is marked with: its character, or with ⌥ (⌥T types †) the key at its place on a US keyboard. */
function letter(k: KeyPress): string | null {
  if (/^[a-z]$/i.test(k.key)) return k.key.toLowerCase();
  const us = /^Key([A-Z])$/.exec(k.code);
  return k.alt && us !== null ? (us[1] ?? '').toLowerCase() : null;
}

const arrows: Record<string, PaneDirection> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };

/**
 * The terminal's move for a key: ⇧⌘] ⇧⌘[ the next and previous tab, ⌃1–9 a tab by its place,
 * ⌥⌘T a new tab, ⌘D ⇧⌘D a pane to the right and below, ⌃⌘ and an arrow the pane that way.
 */
export function terminalMoveKey(k: KeyPress): TerminalMove | null {
  const digit = /^Digit([1-9])$/.exec(k.code);
  if (k.control && !k.meta && !k.alt && !k.shift && digit !== null) return { kind: 'tabAt', place: Number(digit[1]) };
  if (!k.meta) return null;
  const only = (control: boolean, alt: boolean, shift: boolean) => k.control === control && k.alt === alt && k.shift === shift;
  if (only(false, false, true) && k.code === 'BracketRight') return { kind: 'nextTab' };
  if (only(false, false, true) && k.code === 'BracketLeft') return { kind: 'previousTab' };
  const l = letter(k);
  if (only(false, true, false) && l === 't') return { kind: 'newTab' };
  if (only(false, false, false) && l === 'd') return { kind: 'split', direction: 'right' };
  if (only(false, false, true) && l === 'd') return { kind: 'split', direction: 'down' };
  const arrow = arrows[k.code];
  if (only(true, false, false) && arrow !== undefined) return { kind: 'focus', direction: arrow };
  return null;
}
