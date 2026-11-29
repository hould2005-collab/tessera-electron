import { count, dropFirst, graphemes, hasPrefix, trimWhitespace } from './text';

// Characters, lower-cased and in one normal form, so matching works on what is seen.
function chars(s: string): string[] {
  return graphemes(s.toLowerCase().normalize('NFC'));
}
function startsWithAt(t: string[], q: string[], at: number): boolean {
  if (at + q.length > t.length) return false;
  for (let k = 0; k < q.length; k++) if (t[at + k] !== q[k]) return false;
  return true;
}

const separators = new Set([' ', '/', '-', '_', '.', '·', ':', '~', '|']);

/**
 * How well a few typed letters name something ("lif" for "life-ops", "zvt" for
 * "zm-viewer-test"). Higher is better; null when it doesn't match at all.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = chars(query), t = chars(text);
  if (q.length === 0) return 0;
  if (q.length > t.length) return null;
  if (q.length === t.length && startsWithAt(t, q, 0)) return 1000;
  if (startsWithAt(t, q, 0)) return 900 - Math.min(t.length - q.length, 50);
  const starts = t.map((_, i) => i === 0 || separators.has(t[i - 1] ?? ''));
  // A word that starts with it: "ops" in "life-ops".
  for (let i = 0; i < t.length; i++) if (starts[i] === true && startsWithAt(t, q, i)) return 800 - Math.min(i, 50);
  // Letters at word starts, or running on from one: "zvt", "zmvt" in "zm-viewer-test".
  if (boundaryMatch(q, t, starts)) return 700;
  for (let i = 0; i + q.length <= t.length; i++) if (startsWithAt(t, q, i)) return 600 - Math.min(i, 50);
  // Anywhere, in order; fewer gaps is better.
  let gaps = 0, i = 0, last = -1;
  for (const c of q) {
    while (i < t.length && t[i] !== c) i++;
    if (i === t.length) return null;
    if (last >= 0 && i !== last + 1) gaps++;
    last = i;
    i++;
  }
  return Math.max(100, 400 - gaps * 25);
}

/**
 * Several words, each matched on its own: "server lif". A word that matches `primary` (the
 * name) gets a bonus over a match only in `text` (the rest).
 */
export function fuzzyTerms(query: string, primary: string, text: string): number | null {
  let total = 0;
  for (const term of query.split(/\p{White_Space}+/u).filter((w) => w !== '')) {
    const a = fuzzyScore(term, primary), b = fuzzyScore(term, `${primary} ${text}`);
    const options = [a === null ? null : a + 100, b].filter((x): x is number => x !== null);
    if (options.length === 0) return null;
    total += Math.max(...options);
  }
  return total;
}

function boundaryMatch(q: string[], t: string[], starts: boolean[]): boolean {
  let ends = new Set([-1]);  // where the letters so far could have ended
  for (const c of q) {
    const next = new Set<number>();
    for (const p of ends) {
      if (p >= 0 && p + 1 < t.length && t[p + 1] === c) next.add(p + 1);
      for (let j = p + 1; j < t.length; j++) if (starts[j] === true && t[j] === c) next.add(j);
    }
    if (next.size === 0) return false;
    ends = next;
  }
  return true;
}

/**
 * The grey text after the caret in the palette and New Session: what Tab would add, shown only
 * when Tab adds to the end of what is typed ("~/macb" → "ook-battery-rule/"). Case aside:
 * "~/down" shows "loads/", and Tab makes it "~/Downloads/".
 */
export function ghostText(typed: string, completed: string | null): string | null {
  if (completed === null || count(completed) <= count(typed)) return null;
  if (!hasPrefix(completed.toLowerCase(), typed.toLowerCase())) return null;
  return dropFirst(completed, count(typed));
}

/** What is typed in the palette (⌘K): a place, a command after ":" (or ">"), or "?" for keys. */
export interface PaletteInput {
  mode: 'goTo' | 'command' | 'help';
  /** What to look for, or the command's name. */
  query: string;
  /** What follows the command's name and a space; null before the space. */
  argument: string | null;
}

export function parsePaletteInput(text: string): PaletteInput {
  const t = text.replace(/^ +/, '');
  if (t.startsWith(':') || t.startsWith('>')) {
    const body = t.slice(1).replace(/^ +/, '');
    const space = body.indexOf(' ');
    if (space >= 0) {
      return { mode: 'command', query: body.slice(0, space), argument: body.slice(space + 1).replace(/^ +/, '') };
    }
    return { mode: 'command', query: body, argument: null };
  }
  if (t.startsWith('?')) return { mode: 'help', query: trimWhitespace(t.slice(1)), argument: null };
  return { mode: 'goTo', query: t, argument: null };
}

/**
 * The command `word` names: one whose name or alias it is, else the only one whose name or
 * alias starts with it (vim's ":q"). Commands marked `exact` (the ones that destroy something)
 * answer only to their full name.
 */
export function resolveCommandName(word: string, commands: readonly { names: readonly string[]; exact: boolean }[]): number | null {
  const w = word.toLowerCase();
  if (w === '') return null;
  const i = commands.findIndex((c) => c.names.includes(w));
  if (i >= 0) return i;
  const hits = commands.flatMap((c, k) => (!c.exact && c.names.some((n) => n.startsWith(w)) ? [k] : []));
  return hits.length === 1 ? (hits[0] ?? null) : null;
}

/**
 * Where you have been: Back and Forward (⌘[ ⌘]) like a browser, and the most recent places
 * first, for the last one (⌃⇥) and the palette's order. Places are compared with ===, so use
 * keys (strings) for places.
 */
export class NavHistory<P> {
  private backStack: P[] = [];
  private forwardStack: P[] = [];
  private recentList: P[];
  limit = 50;

  constructor(recent: P[] = []) { this.recentList = [...recent]; }

  get back(): readonly P[] { return this.backStack; }
  get forward(): readonly P[] { return this.forwardStack; }
  get recent(): readonly P[] { return this.recentList; }

  /** Went from `old` to `next` some other way than Back or Forward. */
  visit(old: P | null, next: P | null): void {
    if (old !== null && old !== next) {
      this.backStack.push(old);
      if (this.backStack.length > this.limit) this.backStack.shift();
      this.forwardStack = [];
    }
    this.touch(next);
  }

  goBack(current: P | null, isValid: (p: P) => boolean): P | null {
    return this.step(this.backStack, this.forwardStack, current, isValid);
  }

  goForward(current: P | null, isValid: (p: P) => boolean): P | null {
    return this.step(this.forwardStack, this.backStack, current, isValid);
  }

  /** The place you were at before this one. */
  alternate(current: P | null, isValid: (p: P) => boolean): P | null {
    return this.recentList.find((p) => p !== current && isValid(p)) ?? null;
  }

  private step(from: P[], to: P[], current: P | null, isValid: (p: P) => boolean): P | null {
    for (let p = from.pop(); p !== undefined; p = from.pop()) {
      if (p === current || !isValid(p)) continue;
      if (current !== null) to.push(current);
      this.touch(p);
      return p;
    }
    return null;
  }

  private touch(p: P | null): void {
    if (p === null) return;
    this.recentList = [p, ...this.recentList.filter((x) => x !== p)];
    if (this.recentList.length > this.limit) this.recentList.pop();
  }
}
