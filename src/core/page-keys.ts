// The keys of the app's own terminal page that aren't the program's (M7 step 6, commit 5):
// step 2's prefix, moved from zellij's `config.kdl` into the page. ⌃Space, then one key, and
// back by itself; and the modes some of those keys lead to (rename, scroll and its search,
// resize; the search came in commit 6c). Pure: the page (src/renderer/panes.ts) gives it each key press, text and paste, and does what it says.
//
// Most of the keys after the prefix come as text (the key input sends what was typed: '%' is
// ⇧5 on one keyboard and another key on the next), the arrows and Esc as presses.

import type { KeyPress } from './keys';
import { resize, type Area, type Direction, type Focus, type Layout } from './pane-layout';
import type { ScrollbackAsk } from './scrollback';
import type { PageUse } from './pane-page';
import type { PageIntent } from './session-layout';
import { graphemes } from './text';

/** A border moved by the arrows in resize mode, not yet written. */
export interface ResizeStep { dir: Direction; cells: number }

export type PageMode =
  /** Keys go to the program. */
  | { kind: 'typing' }
  /** ⌃Space was pressed: the next key is the page's. */
  | { kind: 'prefix' }
  /** The shown tab's new name, as typed so far. */
  | { kind: 'rename'; tab: number; draft: string }
  /** The focused pane's view moves; nothing is typed. `query`: the last search, which n and N go on with. */
  | { kind: 'scroll'; pane: number; query?: string }
  /** Scroll mode's search, as typed so far; `query`, the one before, kept if this one is left. */
  | { kind: 'search'; pane: number; draft: string; query?: string }
  /** The focused pane's borders move on the page, and are written once when it ends. */
  | { kind: 'resize'; pane: number; steps: ResizeStep[] };

/** What reaches the page from the key input. */
export type PageInput = { kind: 'key'; key: KeyPress } | { kind: 'text'; text: string } | { kind: 'paste'; text: string };

/** What the page does with an input. None of them: taken, and nothing more. */
export type PageKeyDo =
  /** To the program, as before. */
  | { do: 'pass' }
  /** These bytes to the program (⌃Space twice: NUL). */
  | { do: 'write'; data: string }
  | { do: 'intent'; intent: PageIntent }
  /** The focused pane's view: by lines or screens (negative: up), or to the top or the bottom. */
  | { do: 'scroll'; lines: number }
  | { do: 'scroll'; pages: number }
  | { do: 'scroll'; to: 'top' | 'bottom' }
  /** Scroll mode's `e` and `c`: the focused pane's scrollback in an editor, its last command's output copied. */
  | { do: 'scrollback'; ask: ScrollbackAsk }
  /**
   * The focused pane's next match of `query`: up (older) when `back`, else down, from the match
   * shown; from the bottom when `fresh` (a search just typed). Marks every match.
   */
  | { do: 'find'; query: string; back: boolean; fresh: boolean }
  /** The matches' marks go. */
  | { do: 'unfind' };

/** The longest draft of a tab's name, in UTF-16 units: the layout keeps 64 characters of it. */
const maxDraft = 256;
/** The most steps resize mode writes, merged: the page's intent is refused past them (`pageIntent`). */
export const maxResizeSteps = 256;

const plainKey = (k: KeyPress) => !k.ctrl && !k.alt && !k.meta && !k.shift;
/** ⌃Space, step 2's prefix. */
export const isPrefix = (k: KeyPress): boolean => k.ctrl && !k.alt && !k.meta && !k.shift && (k.key === ' ' || k.code === 'Space');
const arrows: Record<string, Direction> = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' };
const vim: Record<string, Direction> = { h: 'left', l: 'right', k: 'up', j: 'down' };

/** The one key after the prefix, as zellij's tmux mode had them (`assets/host/config.kdl` in step 2). */
const afterPrefix: Record<string, PageIntent> = {
  c: { kind: 'newTab' },
  n: { kind: 'tabBeside', way: 'next' },
  p: { kind: 'tabBeside', way: 'previous' },
  '%': { kind: 'split', dir: 'right' },
  '"': { kind: 'split', dir: 'down' },
  o: { kind: 'nextPane' },
  z: { kind: 'zoom' },
  '{': { kind: 'move', way: 'back' },
  '}': { kind: 'move', way: 'on' },
  '!': { kind: 'break' },
};

/** One character, as the eye counts them: an input method's word is more than one. */
function one(text: string): string | null {
  const s = graphemes(text);
  return s.length === 1 ? (s[0] ?? null) : null;
}

/** The draft without its last character. */
const backspace = (draft: string): string => graphemes(draft).slice(0, -1).join('');

/** As many whole characters as fit in `max` UTF-16 units: no half of a pair or a family. */
function cut(text: string, max: number): string {
  let out = '';
  for (const g of graphemes(text)) {
    if (out.length + g.length > max) break;
    out += g;
  }
  return out;
}

/** Consecutive steps the same way as one. */
export function mergedSteps(steps: readonly ResizeStep[]): ResizeStep[] {
  const out: ResizeStep[] = [];
  for (const s of steps) {
    const last = out[out.length - 1];
    if (last?.dir === s.dir) last.cells += s.cells;
    else out.push({ ...s });
  }
  return out;
}

/**
 * The layout with resize mode's steps made on the focused pane, as the page shows it before
 * they are written: a step the layout refuses (a pane under 10×3, no border that way) is
 * dropped, so the steps kept are the ones written.
 */
export function previewResize(l: Layout, f: Focus | null, steps: readonly ResizeStep[], area: Area): { layout: Layout; steps: ResizeStep[] } {
  let at = l;
  const kept: ResizeStep[] = [];
  for (const s of steps) {
    const c = resize(at, f, s.dir, s.cells, area);
    if (!c.ok || c.layout === at) continue;
    at = c.layout;
    kept.push(s);
  }
  return { layout: at, steps: kept };
}

/**
 * What the keys did on the page by themselves, as the mode went from `was` to `now`, to be
 * counted (`src/core/usage.ts`): scroll mode begun, a search made. Rename and resize count once
 * they are written, as their intents: left with Esc, they did nothing.
 */
export function pageKeyUses(was: PageMode, now: PageMode, dos: readonly PageKeyDo[]): PageUse[] {
  const out: PageUse[] = [];
  if (now.kind === 'scroll' && was.kind !== 'scroll' && was.kind !== 'search') out.push('pane.scroll');
  if (dos.some((d) => d.do === 'find' && d.fresh)) out.push('pane.search');
  return out;
}

/** How many matches a search marks, and counts. */
export const findLimit = 1000;

/**
 * Where a search is: the match shown, from 0, or -1 when it isn't among those counted (past
 * the limit, or the scrollback has moved since they were); and how many there are.
 */
export interface Found { index: number; count: number }

/** The mode, in the bar, while it isn't typing: a search's query and where it is, or the one being typed. */
export function modeLabel(m: PageMode, found: Found | null = null): string | null {
  switch (m.kind) {
    case 'typing': return null;
    case 'prefix': return '⌃Space';
    case 'rename': return 'Rename';
    case 'scroll': {
      if (m.query === undefined) return 'Scroll';
      if (found === null) return `Scroll /${m.query}`;
      const n = String(found.count) + (found.count >= findLimit ? '+' : '');
      const where = found.count === 0 ? ' · no match' : found.index < 0 ? ` · ${n} ${found.count === 1 ? 'match' : 'matches'}` : ` · ${String(found.index + 1)} of ${n}`;
      return `Scroll /${m.query}${where}`;
    }
    case 'search': return `/${m.draft}`;
    case 'resize': return 'Resize';
  }
}

/** How a query is looked for: as it is written, its case counting only when it has a capital (vim's smartcase). */
export function findOptions(query: string): { regex: false; wholeWord: false; caseSensitive: boolean } {
  return { regex: false, wholeWord: false, caseSensitive: query !== query.toLowerCase() };
}

export interface PageKeysContext {
  /**
   * The shown tab and its focused pane; null until the layout is known. A mode starts only
   * with one: before it, nothing would show the mode or the name being typed.
   */
  focus: Focus | null;
  /** Resize mode's steps on a pane as the layout takes them (`previewResize`). */
  resizes(pane: number, steps: readonly ResizeStep[]): ResizeStep[];
}

/**
 * The page's keys: the prefix and its modes. Nothing after the prefix closes anything, and any
 * key it doesn't know (an input method's text, a paste) leaves it and is not written, so a
 * stray ⌃Space costs one key at most.
 */
export class PageKeys {
  mode: PageMode = { kind: 'typing' };

  /** Back to typing, as when the page's session changes under a mode. */
  reset(): void { this.mode = { kind: 'typing' }; }

  /**
   * The focus moved (a click, a move from another Mac, a pane that ended): a mode whose tab or
   * pane is no longer the focus ends, with its draft or steps dropped, rather than land on
   * another. The mode it left, if it left one.
   */
  follow(f: Focus | null): PageMode | null {
    const m = this.mode;
    const stays = m.kind === 'rename' ? f?.tab === m.tab : m.kind === 'scroll' || m.kind === 'search' || m.kind === 'resize' ? f?.pane === m.pane : true;
    if (stays) return null;
    this.mode = { kind: 'typing' };
    return m;
  }

  take(i: PageInput, ctx: PageKeysContext): PageKeyDo[] {
    const m = this.mode;
    // A held ⌃Space is one: its repeats would write NUL and take the prefix by turns.
    if (i.kind === 'key' && i.key.repeat === true && isPrefix(i.key) && (m.kind === 'typing' || m.kind === 'prefix')) return [];
    switch (m.kind) {
      case 'typing':
        if (i.kind === 'key' && isPrefix(i.key)) { this.mode = { kind: 'prefix' }; return []; }
        return [{ do: 'pass' }];
      case 'prefix': return this.prefix(i, ctx.focus);
      case 'rename': return this.rename(m, i);
      case 'scroll': return this.scroll(m, i);
      case 'search': return this.search(m, i);
      case 'resize': return this.resize(m, i, ctx);
    }
  }

  private prefix(i: PageInput, f: Focus | null): PageKeyDo[] {
    this.mode = { kind: 'typing' };
    if (i.kind === 'key') {
      // Twice: the program's, as NUL (LazyVim grows its selection with it).
      if (isPrefix(i.key)) return [{ do: 'write', data: '\0' }];
      const dir = arrows[i.key.key];
      return dir !== undefined && plainKey(i.key) ? [{ do: 'intent', intent: { kind: 'focus', dir } }] : [];
    }
    if (i.kind === 'paste') return [];
    const c = one(i.text);
    if (c === null) return [];
    const intent = afterPrefix[c];
    if (intent !== undefined) return [{ do: 'intent', intent }];
    const dir = vim[c];
    if (dir !== undefined) return [{ do: 'intent', intent: { kind: 'focus', dir } }];
    if (/^[1-9]$/.test(c)) return [{ do: 'intent', intent: { kind: 'tab', place: Number(c) } }];
    if (f === null) return [];
    switch (c) {
      // zellij's rename starts from no name (`TabNameInput 0`): Esc keeps the one there.
      case ',': this.mode = { kind: 'rename', tab: f.tab, draft: '' }; return [];
      case '[': this.mode = { kind: 'scroll', pane: f.pane }; return [];
      case 'r': this.mode = { kind: 'resize', pane: f.pane, steps: [] }; return [];
      default: return [];
    }
  }

  private rename(m: { tab: number; draft: string }, i: PageInput): PageKeyDo[] {
    const { tab, draft } = m;
    if (i.kind === 'key') {
      const k = i.key;
      if ((plainKey(k) && k.key === 'Enter') || (k.ctrl && !k.alt && !k.meta && !k.shift && k.key.toLowerCase() === 'c')) {
        this.mode = { kind: 'typing' };
        return [{ do: 'intent', intent: { kind: 'rename', tab, name: draft } }];
      }
      if (plainKey(k) && k.key === 'Escape') { this.mode = { kind: 'typing' }; return []; }
      if (plainKey(k) && k.key === 'Backspace') { this.mode = { kind: 'rename', tab, draft: backspace(draft) }; return []; }
      return [];
    }
    // A paste's lines are one name.
    const text = i.kind === 'paste' ? i.text.replace(/[\r\n]+/g, ' ') : i.text;
    this.mode = { kind: 'rename', tab, draft: cut(draft + text, maxDraft) };
    return [];
  }

  private scroll(m: { pane: number; query?: string }, i: PageInput): PageKeyDo[] {
    const leave = (): PageKeyDo[] => this.leaveScroll(m.query);
    if (i.kind === 'paste') return [];
    if (i.kind === 'key') {
      const k = i.key;
      if (k.ctrl && !k.alt && !k.meta && !k.shift && k.key.toLowerCase() === 'c') return leave();
      if (!plainKey(k)) return [];
      switch (k.key) {
        case 'Escape': case 'Enter': return leave();
        case 'ArrowUp': return [{ do: 'scroll', lines: -1 }];
        case 'ArrowDown': return [{ do: 'scroll', lines: 1 }];
        case 'PageUp': return [{ do: 'scroll', pages: -1 }];
        case 'PageDown': return [{ do: 'scroll', pages: 1 }];
        case 'Home': return [{ do: 'scroll', to: 'top' }];
        case 'End': return [{ do: 'scroll', to: 'bottom' }];
        default: return [];
      }
    }
    switch (one(i.text)) {
      case 'q': return leave();
      // As zellij's: done, and back to typing.
      case 'e': return [...leave(), { do: 'scrollback', ask: 'edit' }];
      case 'c': return [...leave(), { do: 'scrollback', ask: 'copy' }];
      case 'k': return [{ do: 'scroll', lines: -1 }];
      case 'j': return [{ do: 'scroll', lines: 1 }];
      case 'g': return [{ do: 'scroll', to: 'top' }];
      case 'G': return [{ do: 'scroll', to: 'bottom' }];
      case '/': this.mode = { kind: 'search', pane: m.pane, draft: '', ...(m.query === undefined ? {} : { query: m.query }) }; return [];
      // As after vim's ?: n goes on up, N back down.
      case 'n': return m.query === undefined ? [] : [{ do: 'find', query: m.query, back: true, fresh: false }];
      case 'N': return m.query === undefined ? [] : [{ do: 'find', query: m.query, back: false, fresh: false }];
      default: return [];
    }
  }

  /** Back to typing, at the bottom, with a search's marks gone. */
  private leaveScroll(query: string | undefined): PageKeyDo[] {
    this.mode = { kind: 'typing' };
    return [{ do: 'scroll', to: 'bottom' }, ...(query === undefined ? [] : [{ do: 'unfind' } as const])];
  }

  /**
   * A search typed in the bar: Return looks up from the bottom of the scrollback; Esc, or
   * Backspace with nothing typed (as vim's), goes back to scroll mode as it was.
   */
  private search(m: { pane: number; draft: string; query?: string }, i: PageInput): PageKeyDo[] {
    const scroll = (query: string | undefined) => { this.mode = { kind: 'scroll', pane: m.pane, ...(query === undefined ? {} : { query }) }; };
    if (i.kind === 'key') {
      const k = i.key;
      if (k.ctrl && !k.alt && !k.meta && !k.shift && k.key.toLowerCase() === 'c') return this.leaveScroll(m.query);
      if (!plainKey(k)) return [];
      switch (k.key) {
        case 'Escape': scroll(m.query); return [];
        case 'Enter':
          if (m.draft === '') { scroll(m.query); return []; }
          scroll(m.draft);
          return [{ do: 'find', query: m.draft, back: true, fresh: true }];
        case 'Backspace':
          if (m.draft === '') scroll(m.query); else this.mode = { ...m, kind: 'search', draft: backspace(m.draft) };
          return [];
        default: return [];
      }
    }
    // A paste's lines are one query.
    const text = i.kind === 'paste' ? i.text.replace(/[\r\n]+/g, ' ') : i.text;
    this.mode = { ...m, kind: 'search', draft: cut(m.draft + text, maxDraft) };
    return [];
  }

  private resize(m: { pane: number; steps: ResizeStep[] }, i: PageInput, ctx: PageKeysContext): PageKeyDo[] {
    const { pane, steps } = m;
    const step = (dir: Direction): PageKeyDo[] => {
      const next = ctx.resizes(pane, [...steps, { dir, cells: 1 }]);
      // Past what is written at once, a step isn't made.
      if (mergedSteps(next).length <= maxResizeSteps) this.mode = { kind: 'resize', pane, steps: next };
      return [];
    };
    if (i.kind === 'paste') return [];
    if (i.kind === 'key') {
      const k = i.key;
      if (!plainKey(k)) return [];
      if (k.key === 'Escape' || k.key === 'Enter') {
        this.mode = { kind: 'typing' };
        // Written once, whatever the arrows did.
        return steps.length === 0 ? [] : [{ do: 'intent', intent: { kind: 'resizes', pane, steps: mergedSteps(steps) } }];
      }
      const dir = arrows[k.key];
      return dir === undefined ? [] : step(dir);
    }
    const c = one(i.text);
    const dir = c === null ? undefined : vim[c];
    return dir === undefined ? [] : step(dir);
  }
}
