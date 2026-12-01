// Keys main takes before any page or the menu (`before-input-event` on every view), as 0.2's
// window did: ⌃⇥ (the menu shows it but can't have it), ⌘= beside ⌘+, ⌘ held alone for the
// rows' ⌘1–9 hints, and Esc while the viewer fills the window.

import type { Intent } from './api';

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
  | { kind: 'metaDone' };

export function appKey(k: KeyPress, o: { filling: boolean }): KeyAction | null {
  const down = k.type === 'keyDown' || k.type === 'rawKeyDown';
  if (k.key === 'Meta') {
    if (down && !k.isAutoRepeat && !k.control && !k.alt && !k.shift) return { kind: 'metaDown' };
    return k.type === 'keyUp' ? { kind: 'metaDone' } : null;
  }
  if (!down) return null;
  if (k.control && !k.meta && !k.alt && !k.shift && k.key === 'Tab') return { kind: 'intent', intent: { kind: 'lastSession' } };
  if (k.meta && !k.control && !k.alt && !k.shift && k.code === 'Equal') return { kind: 'intent', intent: { kind: 'fontStep', by: 1 } };
  if (o.filling && k.key === 'Escape' && !k.meta && !k.control && !k.alt && !k.shift) return { kind: 'intent', intent: { kind: 'viewer', action: 'unfill' } };
  // Any other key while ⌘ is down: a shortcut, not ⌘ held alone.
  return k.meta ? { kind: 'metaDone' } : null;
}
