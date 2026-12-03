// What a turn changed (M6): its files, each with its diff and how many lines it added and
// removed, for a row at the turn's end. Codex says the turn's whole diff as it goes
// (`turn/diff/updated`, kept as the turn's `turnDiff` item). For agy, and for a Codex turn
// from its record (which has no such item), the turn's file changes are put together, a file
// changed twice counted once.

import type { FileChange, Turn } from './conversation';
import { utf8Decode, utf8Encode } from './utf8';

export interface ChangedFile {
  path: string;
  change: FileChange['change'];
  movedTo: string | null;
  /** Each change made to it in the turn, as a diff. */
  diffs: string[];
  added: number;
  removed: number;
}

export interface TurnChanges {
  files: ChangedFile[];
  added: number;
  removed: number;
  /** Characters left out of the diffs, for the conversation's limits. */
  cut: number;
}

/** The most lines of a hunk, either side, and edits, a line diff is worked out for; past them its marked lines are counted. */
const mostLines = 5000;
const mostEdits = 2000;
/**
 * The work a turn's line diffs may take, in lines times edits (about 100 ms): past it, what is
 * left is counted by its marks. The page works this out for every turn that has ended.
 */
export const turnWork = 30_000_000;

/**
 * The fewest lines removed from `a` and added to make `b` (Myers' diff, counting only), or
 * null past `most` edits.
 */
export function editCounts(a: readonly string[], b: readonly string[], most = mostEdits): { removed: number; added: number } | null {
  const n = a.length;
  const m = b.length;
  const max = Math.min(n + m, most);
  const off = max + 1;
  const v = new Int32Array(2 * max + 3);
  for (let d = 0; d <= max; d++) {
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && (v[off + k - 1] ?? 0) < (v[off + k + 1] ?? 0)) ? v[off + k + 1] ?? 0 : (v[off + k - 1] ?? 0) + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) { x += 1; y += 1; }
      v[off + k] = x;
      if (x >= n && y >= m) {
        const common = (n + m - d) / 2;
        return { removed: n - common, added: m - common };
      }
    }
  }
  return null;
}

/** A hunk's header, "@@ -1,3 +1,4 @@", with its two counts. */
const hunkHead = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/;
/** Lines before a diff's first hunk: git's, and the two names. */
const fileHead = /^(?:diff |index |--- |\+\+\+ |(?:new|deleted) file mode |(?:old|new) mode |similarity index |rename (?:from|to) )/;

/** Work left for line diffs, shared by the diffs of one turn. */
export interface Work { left: number }

/**
 * How many lines a diff adds and removes, by a line diff of each hunk's two sides: agy's diff
 * is one hunk from the first change to the last, so its marked lines may count more than
 * changed. A file added or deleted whole with no hunk (as Codex says it) is its lines; any
 * other diff with no hunk header is one hunk. Lines are split at "\n" only: a line whose "\r"
 * changed has changed.
 */
export function diffCounts(diff: string, change: FileChange['change'] = 'update', work: Work = { left: turnWork }): { added: number; removed: number } {
  const lines = diff.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const first = lines.findIndex((l) => !fileHead.test(l));
  const hunked = lines.some((l) => hunkHead.test(l));
  // Codex's whole file is its text, which may have a line that looks like a hunk's header.
  if ((change === 'add' || change === 'delete') && !(first >= 0 && hunkHead.test(lines[first] ?? '') && (first === 0 || lines[0]?.startsWith('--- ') === true || lines[0]?.startsWith('diff ') === true))) {
    return change === 'add' ? { added: lines.length, removed: 0 } : { added: 0, removed: lines.length };
  }
  let added = 0;
  let removed = 0;
  let old: string[] = [];
  let now: string[] = [];
  let marked = { added: 0, removed: 0 };
  let inHunk = false;
  const end = (): void => {
    if (!inHunk) return;
    // Only added or only removed lines: the marks are the fewest.
    const both = marked.added > 0 && marked.removed > 0;
    const size = old.length + now.length;
    const most = Math.min(mostEdits, Math.floor(work.left / Math.max(1, size)));
    const c = both && old.length <= mostLines && now.length <= mostLines && most > 0 ? editCounts(old, now, most) : null;
    if (both) work.left -= size * (c === null ? most : c.added + c.removed);
    added += (c ?? marked).added;
    removed += (c ?? marked).removed;
    old = [];
    now = [];
    marked = { added: 0, removed: 0 };
  };
  lines.forEach((l, at) => {
    if (hunkHead.test(l)) { end(); inHunk = true; return; }
    if (!inHunk) {
      if (hunked || at < first || first < 0) return;
      inHunk = true;
    }
    const mark = l[0];
    const text = l.slice(1);
    if (mark === '-') { old.push(text); marked.removed += 1; } else if (mark === '+') { now.push(text); marked.added += 1; } else if (mark === ' ' || l === '') { old.push(text); now.push(text); }
  });
  end();
  return { added, removed };
}

/** git's name for a file, unquoted: `"a/\303\274ber.txt"` is a/über.txt. */
function gitName(s: string): string {
  if (s.length < 2 || !s.startsWith('"') || !s.endsWith('"')) return s;
  const bytes: number[] = [];
  const named: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, '\\': 92 };
  const body = s.slice(1, -1);
  for (let i = 0; i < body.length; i++) {
    const c = body[i] ?? '';
    if (c !== '\\') { bytes.push(...utf8Encode(c)); continue; }
    const oct = /^[0-7]{3}/.exec(body.slice(i + 1, i + 4));
    if (oct !== null) { bytes.push(Number.parseInt(oct[0], 8)); i += 3; continue; }
    const n = named[body[i + 1] ?? ''];
    if (n === undefined) return s;
    bytes.push(n);
    i += 1;
  }
  return utf8Decode(new Uint8Array(bytes));
}

/** A path from a diff's `---` or `+++` line: without its `a/` or `b/` and a date after a tab; null for /dev/null. */
function diffPath(rest: string, side: 'a/' | 'b/', git: boolean): string | null {
  const p = gitName(rest.startsWith('"') ? rest : rest.split('\t')[0] ?? '');
  if (p === '/dev/null') return null;
  return git && p.startsWith(side) ? p.slice(2) : p;
}

/**
 * A unified diff of many files (Codex's turn diff, git's form) split by file: each one's path,
 * how it changed, and its hunks. A hunk's lines are taken by its counts, so a removed line
 * that reads "--- x" isn't taken for the next file; a "diff --git" line ends it whatever they say.
 */
export function splitDiff(text: string): FileChange[] {
  const files: FileChange[] = [];
  let f: { head: string | null; old: string | null; now: string | null; change: FileChange['change'] | null; from: string | null; to: string | null; body: string[]; git: boolean } | null = null;
  let oldLeft = 0;
  let newLeft = 0;
  const finish = (): void => {
    if (f === null) return;
    // A file with no "---" (a binary one, or one only renamed) is named by its "diff --git" line.
    const path = f.from ?? f.old ?? f.now ?? f.head;
    if (path !== null) {
      const change = f.change ?? (f.old === null && f.now !== null ? 'add' : f.now === null && f.old !== null ? 'delete' : 'update');
      const to = f.to ?? (f.old !== null && f.now !== null && f.old !== f.now ? f.now : null);
      files.push({ path, change, movedTo: change === 'update' ? to : null, diff: f.body.join('\n') });
    }
    f = null;
  };
  const fresh = (git: boolean, head: string | null = null) => ({ head, old: null, now: null, change: null, from: null, to: null, body: [] as string[], git });
  for (const raw of text.split('\n')) {
    if (f !== null && (oldLeft > 0 || newLeft > 0) && !raw.startsWith('diff --git ')) {
      f.body.push(raw);
      if (raw.startsWith('-')) oldLeft -= 1;
      else if (raw.startsWith('+')) newLeft -= 1;
      else if (!raw.startsWith('\\')) { oldLeft -= 1; newLeft -= 1; }
      continue;
    }
    oldLeft = 0;
    newLeft = 0;
    const l = raw.replace(/\r$/, '');
    if (l.startsWith('diff --git ')) {
      finish();
      // Only when its two names are the same can the line be split where they meet.
      const m = /^diff --git a\/(.+) b\/(.+)$/.exec(l);
      f = fresh(true, m !== null && m[1] === m[2] ? m[1] ?? null : null);
      continue;
    }
    if (l.startsWith('--- ')) {
      if (f === null || f.body.length > 0) { finish(); f = fresh(false); }
      f.old = diffPath(l.slice(4), 'a/', f.git);
      continue;
    }
    if (f === null) continue;
    if (l.startsWith('\\') && f.body.length > 0) { f.body.push(raw); continue; }
    if (l.startsWith('+++ ')) { f.now = diffPath(l.slice(4), 'b/', f.git); continue; }
    if (l.startsWith('new file mode')) { f.change = 'add'; continue; }
    if (l.startsWith('deleted file mode')) { f.change = 'delete'; continue; }
    if (l.startsWith('rename from ')) { f.from = gitName(l.slice(12)); continue; }
    if (l.startsWith('rename to ')) { f.to = gitName(l.slice(10)); continue; }
    const h = hunkHead.exec(l);
    if (h !== null) {
      f.body.push(raw);
      oldLeft = h[1] === undefined ? 1 : Number(h[1]);
      newLeft = h[2] === undefined ? 1 : Number(h[2]);
    }
  }
  finish();
  return files;
}

/** The most paths each side `repoRoot` compares. */
const mostPaths = 500;

/**
 * Where the turn diff's paths start: the folder that the most of them, put after it, make one
 * of the turn's own file changes' (whole) paths; the shortest of equals. Null if none does.
 */
function repoRoot(relative: string[], whole: string[]): string | null {
  const votes = new Map<string, number>();
  const known = [...new Set(whole)].slice(0, mostPaths);
  for (const p of [...new Set(relative)].slice(0, mostPaths)) {
    for (const w of known) if (w.endsWith(`/${p}`)) { const r = w.slice(0, w.length - p.length - 1); votes.set(r, (votes.get(r) ?? 0) + 1); }
  }
  let best: string | null = null;
  let most = 0;
  for (const [r, n] of votes) if (n > most || (n === most && best !== null && r.length < best.length)) { best = r; most = n; }
  return best;
}

/**
 * What the turn changed, once it has ended; null while it runs or when it changed nothing.
 * Codex's turn diff when there is one: its paths, relative to the repository, are put in the
 * folder the turn's own file changes say the repository is. Else the file changes that went
 * (not declined or failed), by path.
 */
export function turnChanges(turn: Turn): TurnChanges | null {
  if (turn.state === 'running') return null;
  const work: Work = { left: turnWork };
  const made = turn.items.filter((i) => i.kind === 'fileChange' && i.status === 'done');
  const fromItems = made.flatMap((i) => (i.kind === 'fileChange' ? i.changes : []));
  const whole = turn.items.findLast((i) => i.kind === 'turnDiff');
  const useWhole = whole?.kind === 'turnDiff' && whole.changes.length > 0;
  const changes = useWhole ? whole.changes : fromItems;
  let full = (p: string): string => p;
  if (useWhole) {
    const root = repoRoot(
      changes.flatMap((c) => [c.path, ...(c.movedTo === null ? [] : [c.movedTo])]).filter((p) => !p.startsWith('/')),
      fromItems.flatMap((c) => [c.path, ...(c.movedTo === null ? [] : [c.movedTo])]),
    );
    if (root !== null) full = (p) => (p.startsWith('/') ? p : `${root}/${p}`);
  }
  const files = new Map<string, ChangedFile>();
  for (const c of changes) {
    const path = full(c.path);
    const movedTo = c.movedTo === null ? null : full(c.movedTo);
    const n = diffCounts(c.diff, c.change, work);
    const had = files.get(path);
    if (had === undefined) {
      files.set(path, { path, change: c.change, movedTo, diffs: [c.diff], ...n });
      continue;
    }
    had.diffs.push(c.diff);
    had.added += n.added;
    had.removed += n.removed;
    // Deleted last, it is gone; made again after, it is there.
    if (c.change === 'delete') had.change = 'delete';
    else if (had.change === 'delete') had.change = 'update';
    if (movedTo !== null) had.movedTo = movedTo;
  }
  if (files.size === 0) return null;
  const list = [...files.values()];
  const cut = useWhole ? whole.cut : made.reduce((s, i) => s + i.cut, 0);
  return { files: list, added: list.reduce((s, f) => s + f.added, 0), removed: list.reduce((s, f) => s + f.removed, 0), cut };
}

/** "3 files changed +12 −4". */
export function changesLine(c: TurnChanges): string {
  const n = c.files.length;
  return `${String(n)} ${n === 1 ? 'file' : 'files'} changed +${String(c.added)} −${String(c.removed)}`;
}
