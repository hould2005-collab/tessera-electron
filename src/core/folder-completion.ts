import { fuzzyScore } from './navigation';
import { count, graphemes, hasPrefix, trimWhitespace } from './text';

// Completing a folder typed for a host, in New Session and ":new". The folders of the parent
// are listed once and matched as the name is typed; Tab finishes the name as far as it is
// certain, as a shell does, and the list is the way on when it isn't.

/**
 * The folder to list (with its slash) and the part of a name typed after it:
 * "~/code/li" → ["~/code/", "li"]. With no slash the folder is in home ("li" → ["~/", "li"]),
 * and "~" is home itself.
 */
export function splitTyped(typed: string): { parent: string; leaf: string } {
  const t = trimWhitespace(typed);
  if (t === '~') return { parent: '~/', leaf: '' };
  const slash = t.lastIndexOf('/');
  if (slash < 0) return { parent: '~/', leaf: t };
  return { parent: t.slice(0, slash + 1), leaf: t.slice(slash + 1) };
}

/** The path to list for a parent from `splitTyped`: "~/code/" → "~/code"; "/" stays. */
export function listed(parent: string): string {
  return parent === '/' ? '/' : graphemes(parent).slice(0, -1).join('');
}

// localizedStandardCompare: as Finder sorts (case aside, numbers by value), then exactly.
const finder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'accent' });
export function finderCompare(a: string, b: string): number {
  return finder.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
}

/**
 * The folders that fit a leaf, best first, by fuzzy score ("rev" finds "cce_reverse"; names
 * starting with it come first). Hidden folders only once the leaf starts with a dot.
 */
export function matches(names: readonly string[], leaf: string, limit = 60): string[] {
  const scored: { name: string; score: number }[] = [];
  for (const n of names) {
    if (!leaf.startsWith('.') && n.startsWith('.')) continue;
    const s = fuzzyScore(leaf, n);
    if (s !== null) scored.push({ name: n, score: s });
  }
  scored.sort((a, b) => (a.score !== b.score ? b.score - a.score : finderCompare(a.name, b.name)));
  return scored.slice(0, limit).map((x) => x.name);
}

/**
 * What Tab makes of the text when no row is picked. The whole name and a slash when one folder
 * starts with the leaf ("~/macb" → "~/macbook-battery-rule/"), or when it is the only match at
 * all ("~/rev" → "~/cce_reverse/"); else what every folder starting with it shares ("~/zm-v" →
 * "~/zm-viewer-test"). Null when that adds nothing: then the list is the way on. `found` is
 * `matches(…, leaf)` for this text.
 */
export function tab(typed: string, found: readonly string[]): string | null {
  const t = trimWhitespace(typed);
  if (t === '~') return '~/';
  const { parent, leaf } = splitTyped(t);
  const starting = found.filter((n) => hasPrefix(n.toLowerCase(), leaf.toLowerCase()));
  if (starting.length === 1) return `${parent}${starting[0] ?? ''}/`;
  if (starting.length === 0) return found.length === 1 ? `${parent}${found[0] ?? ''}/` : null;
  const common = commonPrefix(starting);
  return count(common) > count(leaf) ? parent + common : null;
}

/**
 * What Return opens: the row picked by hand; else the one folder starting with a partial name
 * ("~/zm" → "~/zm-viewer-test"); else the text as typed. A folder that only matches loosely is
 * never opened for a name that doesn't exist.
 */
export function target(typed: string, found: readonly string[], picked: number | null): string {
  const t = trimWhitespace(typed);
  const { parent, leaf } = splitTyped(t);
  if (picked !== null && picked >= 0 && picked < found.length) return parent + (found[picked] ?? '');
  const starting = found.filter((n) => hasPrefix(n.toLowerCase(), leaf.toLowerCase()));
  if (leaf !== '' && starting.length === 1) return parent + (starting[0] ?? '');
  return t;
}

/** The start every name shares, case aside; the letters are the first name's. */
export function commonPrefix(names: readonly string[]): string {
  const first = names[0];
  if (first === undefined) return '';
  let common = graphemes(first);
  for (const n of names.slice(1)) {
    const c = graphemes(n);
    let i = 0;
    while (i < common.length && i < c.length && (common[i] ?? '').toLowerCase() === (c[i] ?? '').toLowerCase()) i++;
    common = common.slice(0, i);
  }
  return common.join('');
}
