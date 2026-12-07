// Finding text in a conversation (⌘F) and moving through it by turns: the page's own keys, and
// what they do. The page reads its own text (what is drawn: a folded command's output isn't)
// and marks the matches; these decide what matches and where each key goes.

import type { ComposerKey } from './conversation-page';
import { findLimit, findOptions } from './page-keys';

export { findLimit };

/** What a key does wherever the keys are in the conversation's page. */
export type PageKeyAct = 'find' | 'findNext' | 'findPrevious' | 'previousTurn' | 'nextTurn';

/**
 * The conversation's own keys: ⌘F finds, ⌘G and ⇧⌘G go to the next and previous match, ⌥⌘↑
 * and ⌥⌘↓ to the turn above and below (past the last, the end). No table of the app's has
 * them (menus.ts, app-keys.ts, keys.ts), so they reach the page.
 */
export function conversationKey(k: ComposerKey): PageKeyAct | null {
  if (k.isComposing || !k.metaKey || k.ctrlKey) return null;
  const letter = k.key.toLowerCase();
  if (!k.altKey && !k.shiftKey && letter === 'f') return 'find';
  if (!k.altKey && letter === 'g') return k.shiftKey ? 'findPrevious' : 'findNext';
  if (k.altKey && !k.shiftKey && k.key === 'ArrowUp') return 'previousTurn';
  if (k.altKey && !k.shiftKey && k.key === 'ArrowDown') return 'nextTurn';
  return null;
}

/** In the find field: Return and ⇧Return go to the next and previous match; Esc closes it. */
export function findFieldKey(k: ComposerKey): 'next' | 'previous' | 'close' | null {
  if (k.isComposing || k.metaKey || k.ctrlKey || k.altKey) return null;
  if (k.key === 'Escape' && !k.shiftKey) return 'close';
  if (k.key === 'Enter') return k.shiftKey ? 'previous' : 'next';
  return null;
}

/** A piece of the page's text, in order. `apart`: it starts a block of its own, so no match runs into it from the piece before. */
export interface FindPiece { text: string; apart: boolean }
/** Where a match starts, and where it ends (just past its last character): a piece and a place in it. */
export interface FindMatch { from: { piece: number; at: number }; to: { piece: number; at: number } }

/** Lower case that keeps every character's length, so places in the folded text are places in the text. */
function lowered(s: string): string {
  let out = '';
  for (const c of s) {
    const l = c.toLowerCase();
    out += l.length === c.length ? l : c;
  }
  return out;
}

/**
 * Each place `query` is found in the pieces, at most `limit`: its case counting only when it
 * has a capital, as scroll mode's search (`findOptions`). A match may run across pieces (a word
 * in bold, then plain), not across blocks.
 */
export function findMatches(pieces: readonly FindPiece[], query: string, limit = findLimit): FindMatch[] {
  if (query === '') return [];
  const fold = findOptions(query).caseSensitive ? (s: string) => s : lowered;
  const starts: number[] = [];
  let joined = '';
  pieces.forEach((p, i) => {
    // A line break between blocks: a query is one line, so it never spans one.
    if (p.apart && i > 0) joined += '\n';
    starts.push(joined.length);
    joined += fold(p.text);
  });
  /** The piece a place in the joined text is in: the last one starting at or before it. */
  const pieceAt = (at: number): number => {
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((starts[mid] ?? 0) <= at) lo = mid; else hi = mid - 1;
    }
    return lo;
  };
  const q = fold(query);
  const found: FindMatch[] = [];
  for (let at = joined.indexOf(q); at !== -1 && found.length < limit; at = joined.indexOf(q, at + q.length)) {
    const first = pieceAt(at), last = pieceAt(at + q.length - 1);
    found.push({ from: { piece: first, at: at - (starts[first] ?? 0) }, to: { piece: last, at: at + q.length - (starts[last] ?? 0) } });
  }
  return found;
}

/** The match after (or before) `index` of `count`, round from the last to the first; -1 with none. */
export function stepMatch(index: number, count: number, back: boolean): number {
  if (count === 0) return -1;
  if (index < 0 || index >= count) return back ? count - 1 : 0;
  return (index + (back ? count - 1 : 1)) % count;
}

/**
 * Where a new search starts, `tops` being each match's top in the order found: the first at or
 * below the top of the view, else the last above it, the nearest to where the person is.
 */
export function firstInView(tops: readonly number[], viewTop: number): number {
  if (tops.length === 0) return -1;
  const i = tops.findIndex((t) => t >= viewTop);
  return i === -1 ? tops.length - 1 : i;
}

/** The find field's count: "3 of 12", "No match". */
export function findLabel(query: string, index: number, count: number): string {
  if (query === '') return '';
  if (count === 0) return 'No match';
  const n = count >= findLimit ? `${String(findLimit)}+` : String(count);
  return index < 0 ? `${n} ${count === 1 ? 'match' : 'matches'}` : `${String(index + 1)} of ${n}`;
}

/** How far short of a turn's top still counts as at it. */
const slack = 4;

/**
 * Where ⌥⌘↑ or ⌥⌘↓ scrolls to, from `at`: `tops` being each turn's top in the scroll, and `end`
 * the most it scrolls. Down, the next turn's top, and past the last, the end; up, the top of
 * the turn above, and past the first, the start. Null when there is nowhere to go.
 */
export function turnJump(tops: readonly number[], at: number, end: number, down: boolean): number | null {
  if (down) {
    const to = Math.min(tops.find((t) => t > at + slack) ?? end, end);
    return to > at + slack ? to : null;
  }
  const to = tops.findLast((t) => t < at - slack) ?? 0;
  return to < at - slack ? Math.max(to, 0) : at > 0 ? 0 : null;
}
