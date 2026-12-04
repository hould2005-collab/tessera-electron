// When a path's hover preview comes up and goes (M7 step 6, commit 6b). zellij's page has the
// same rules in its shim (src/shims/terminal-extras.ts), which can import nothing; the app's
// own page takes them from here.
//
// When, is View ▸ Hover Previews:
//  - automatic: once the pointer has stayed still on a path for `stillMs` (moves of up to 3 px
//    don't count), and not within `quietMs` of a key, a click or a scroll, nor over a
//    selection. Passing over paths, or typing with the pointer parked on one, brings none up.
//  - option: only while ⌥ is held.
//  - off.
// ⌥ shows one at once in both modes. Moving off the word, a click, a key or a scroll hides it,
// and so does the word changing under it.

import type { PreviewMode } from './path-preview';

export const stillMs = 500;
export const quietMs = 600;
const slop = 3;

/**
 * What the page does: `hide` the card, and drop any wait and any preview on its way; `wait`
 * that long, then call `due`, in place of any wait; `show` the word under the pointer now.
 */
export type HoverDo = { do: 'hide' } | { do: 'wait'; ms: number } | { do: 'show' };

/** The pointer moved: onto a word that may be a file (`word`, which says which and where), or none (null). */
export interface PointerMove { word: string | null; x: number; y: number; alt: boolean; held: boolean }

export class HoverRest {
  /** The word under the pointer, or under the card. */
  private word: string | null = null;
  private restAt: { x: number; y: number } | null = null;
  private quietUntil = 0;
  private card = false;
  /** The word the pointer is on now, which ⌥ shows, though a key has dropped it. */
  private pointer: string | null = null;

  constructor(private readonly mode: () => PreviewMode, private readonly now: () => number) {}

  move(m: PointerMove): HoverDo[] {
    // A button held: a selection, not a rest.
    if (m.held) { this.pointer = null; return this.drop(); }
    this.pointer = m.word;
    const out: HoverDo[] = [];
    if (m.word !== this.word) {
      this.word = m.word;
      this.restAt = null;
      out.push(...this.hide());
    }
    if (m.word === null || this.card) return out;
    if (m.alt) return [...out, ...this.showNow()];
    if (this.restAt !== null && Math.abs(m.x - this.restAt.x) + Math.abs(m.y - this.restAt.y) <= slop) return out;
    this.restAt = { x: m.x, y: m.y };
    return this.mode() === 'automatic' ? [...out, { do: 'wait', ms: stillMs }] : out;
  }

  /** The wait is over. `selection`: the pane under the pointer has text selected. */
  due(selection: boolean): HoverDo[] {
    if (this.mode() !== 'automatic' || this.word === null || this.card) return [];
    const wait = this.quietUntil - this.now();
    if (wait > 0) return [{ do: 'wait', ms: wait }];
    return selection ? [] : [{ do: 'show' }];
  }

  /** The preview came, and is drawn. */
  drawn(): void { this.card = true; }

  /** ⌥ pressed (the word under the pointer now; a key held repeats nothing) or let go (in option mode it hides). */
  option(down: boolean, repeat = false): HoverDo[] {
    if (down) return repeat ? [] : this.showNow();
    return this.mode() === 'option' ? this.drop() : [];
  }

  /** Any other key, a click or a scroll: it hides, and none comes for a moment. */
  quiet(): HoverDo[] {
    this.quietUntil = this.now() + quietMs;
    return this.drop();
  }

  /** The pointer left the page. */
  left(): HoverDo[] {
    this.pointer = null;
    return this.drop();
  }

  /** The window lost focus, or the mode changed. */
  stop(): HoverDo[] { return this.drop(); }

  /** The terminal under the card drew again: `word` is what is under it now. */
  under(word: string | null): HoverDo[] {
    return this.card && word !== this.word ? this.drop() : [];
  }

  private showNow(): HoverDo[] {
    if (this.pointer === null || this.card || this.mode() === 'off') return [];
    this.word = this.pointer;
    return [{ do: 'show' }];
  }

  private hide(): HoverDo[] {
    this.card = false;
    return [{ do: 'hide' }];
  }

  /** Also forgets the word, so the pointer has to move before a preview comes back. */
  private drop(): HoverDo[] {
    this.word = null;
    this.restAt = null;
    return this.hide();
  }
}

/**
 * Where a card of `size` goes: under the word's row, or over it when there is no room under,
 * and inside the window by 8 px. `word`: its left, and its row's top and bottom, in the window.
 */
export function cardPlace(word: { left: number; top: number; bottom: number }, size: { w: number; h: number }, win: { w: number; h: number }): { left: number; top: number } {
  const left = Math.max(8, Math.min(word.left, win.w - size.w - 8));
  const below = word.bottom + 4, above = word.top - size.h - 4;
  const top = below + size.h <= win.h - 8 || above < 8 ? below : above;
  return { left, top: Math.max(8, top) };
}

/** The hint by a link under the pointer: what a click on it opens. */
export const linkHint = (uri: string): string => `Click to open ${uri}`;
