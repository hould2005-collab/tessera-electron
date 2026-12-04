// What on a terminal's row can be opened (M7 step 6, commit 6): OSC 8 links, plain web
// addresses, and words that look like paths, which the host is asked about
// (`paths-on-screen.ts`). The underline, a click, the menu, the hover preview and Open File's
// list all take these.
//
// The app's own page for hold sessions takes them from here. zellij's page has the same rules
// in its shim (src/shims/terminal-extras.ts), which can import nothing; test/shims checks that
// the two find the same targets on the same rows, until step 9 takes the shim.

/** A cell as a row is read: its characters, its width (0 for a wide character's second half), and its OSC 8 link's id (0 for none). */
export interface RowCell { chars: string; width: number; link: number }

/** An OSC 8 link, with the columns its label takes. */
export interface RowLink { uri: string; col: number; endCol: number }

/**
 * A screen row: its text with each OSC 8 link's label blanked out (`plain`), the column each
 * UTF-16 unit of it starts at (one more at the end: the row's width), and its links.
 */
export interface Row { plain: string; cols: number[]; links: RowLink[] }

/** What can be a file on a row: an OSC 8 file link (`text` its URI), or a word. Columns are the row's, the end not included. */
export interface Target { text: string; col: number; endCol: number; fileLink: boolean }

/** A row of `width` columns, read a cell at a time; `uri` gives a link's address by its id. */
export function readRow(width: number, cell: (x: number) => RowCell | undefined, uri: (id: number) => string | undefined): Row {
  let plain = '', lastID = 0, now: string | undefined;
  const cols: number[] = [];
  const links: RowLink[] = [];
  for (let x = 0; x < width; x++) {
    const c = cell(x);
    if (c === undefined || c.width === 0) continue;
    const ch = c.chars === '' ? ' ' : c.chars;
    if (c.link !== lastID) {
      lastID = c.link;
      now = c.link === 0 ? undefined : uri(c.link);
      if (now !== undefined) links.push({ uri: now, col: x, endCol: x });
    }
    const link = links[links.length - 1];
    if (now !== undefined && link !== undefined) link.endCol = x + c.width;
    // One column a UTF-16 unit, as the expressions below count.
    cols.push(...new Array<number>(ch.length).fill(x));
    plain += now !== undefined ? ' '.repeat(ch.length) : ch;
  }
  cols.push(width);
  return { plain, cols, links };
}

const colAt = (cols: readonly number[], i: number): number => cols[i] ?? cols[cols.length - 1] ?? 0;

const ext = /\.(md|markdown|mdx|txt|rst|org|html?|xhtml|svg|png|jpe?g|gif|webp|heic|bmp|tiff?|ico|avif|pdf|zip|json|jsonl|ya?ml|toml|ini|cfg|conf|env|lock|csv|tsv|xml|plist|log|ipynb|sh|bash|zsh|fish|ps1|py|pyi|rb|pl|php|lua|vim|el|clj|ex|exs|erl|hs|ml|mli|fs|go|rs|c|h|cc|cpp|cxx|hpp|hh|m|mm|swift|kt|kts|java|scala|groovy|gradle|dart|cs|vb|r|jl|nim|zig|v|sol|js|mjs|cjs|jsx|ts|tsx|vue|svelte|astro|css|scss|sass|less|sql|graphql|proto|tex|bib|cmake|mk|dockerfile|tf|nix|patch|diff)$/i;
const isURL = (word: string) => /^[a-z][a-z0-9+.-]*:\/\//i.test(word);
const trimSentence = (word: string) => word.replace(/[.,:;!?]+$/, '');
const withoutLocation = (word: string) => word.replace(/(?::\d+(?::\d+)?|#L\d+)$/, '');

/** A word that may be a path, by where it is in the text (the end not included). */
export interface Candidate { text: string; start: number; end: number }

/**
 * Words that look like paths, the likeliest first: "src/app.ts:42", "~/notes.md", "./a/b",
 * "/etc/hosts", "README.md", "Update(src/x.swift)", "docs/设计（终稿）.md", "My Notes.md". The
 * host says which exist.
 */
export function candidates(text: string): Candidate[] {
  const explicit: Candidate[] = [], words: Candidate[] = [], spaced: Candidate[] = [];
  const add = (list: Candidate[], word: string, start: number) => {
    if (isURL(word)) return;
    const plain = withoutLocation(word);
    if (plain.length < 2 || plain.length > 512) return;
    const pathy = plain.includes('/') && !/^\/+$/.test(plain) && !/^\d+\/\d+/.test(plain);
    if (!pathy && !ext.test(plain)) return;
    if (/^[0-9.]+$/.test(plain)) return;
    list.push({ text: word, start, end: start + word.length });
  };
  // A quoted name with a space in it: "docs/Network Design (draft).pdf".
  for (const q of text.matchAll(/"([^"\r\n]+)"|'([^'\r\n]+)'|`([^`\r\n]+)`/g)) {
    const name = q[1] ?? q[2] ?? q[3] ?? '';
    if (/\s/.test(name)) add(explicit, name, q.index + 1);
  }
  // Words. Chinese punctuation may touch a path, or be part of a real name: the whole word
  // comes first, then its parts between those marks.
  for (const w of text.matchAll(/[^\s"'`()<>[\]{}|│┃║╎╏┆┇┊┋,;]+/g)) {
    if (isURL(w[0])) continue;
    add(words, trimSentence(w[0]), w.index);
    for (const part of w[0].matchAll(/[^：；，。！？、（）【】《》〈〉「」『』“”‘’]+/g)) {
      if (part[0] !== w[0]) add(words, trimSentence(part[0]), w.index + part.index);
    }
  }
  // A name with spaces shown without its quotes (agents style them away): up to 8 words before
  // a known extension, for the host to confirm. A word starting with /, ~/ or ./ starts the name.
  for (const phrase of text.matchAll(/[^"'`()<>[\]{}|│┃║╎╏┆┇┊┋,;：；，。！？、（）【】《》〈〉「」『』“”‘’\r\n]+/g)) {
    const ws = Array.from(phrase[0].matchAll(/\S+/g));
    for (const [i, word] of ws.entries()) {
      const last = trimSentence(word[0]);
      if (isURL(last) || !ext.test(withoutLocation(last))) continue;
      const end = word.index + last.length;
      for (const previous of ws.slice(Math.max(0, i - 8), i).reverse()) {
        if (isURL(previous[0])) break;
        const rooted = /^(?:\/|~\/|\.\.?\/)/.test(previous[0]);
        add(rooted ? explicit : spaced, phrase[0].slice(previous.index, end), phrase.index + previous.index);
        if (rooted) break;
      }
    }
  }
  const seen = new Set<string>();
  return explicit.concat(words, spaced).filter(({ start, end }) => {
    const range = `${String(start)}:${String(end)}`;
    if (seen.has(range)) return false;
    seen.add(range);
    return true;
  });
}

export const isFileLink = (uri: string): boolean => /^file:/i.test(uri);

/** What on a row can be a file: its OSC 8 file links, then the words that look like paths. */
export function fileTargets(row: Row): Target[] {
  return [
    ...row.links.filter((l) => isFileLink(l.uri)).map((l) => ({ text: l.uri, col: l.col, endCol: l.endCol, fileLink: true })),
    ...candidates(row.plain).map((k) => ({ text: k.text, col: colAt(row.cols, k.start), endCol: colAt(row.cols, k.end), fileLink: false })),
  ];
}

/** At most this many of a row's targets are asked about, as 0.2 did. */
export const targetsPerRow = 40;

/** The targets under column `x`: several when punctuation or spaces touch a name. */
export function targetsAt(row: Row, x: number): Target[] {
  return fileTargets(row).filter((k) => x >= k.col && x < k.endCol);
}

/** A plain web address (no OSC 8 link of its own), without the punctuation that ends a sentence after it. */
export interface WebLink { url: string; col: number; endCol: number }

export function webLinks(row: Row): WebLink[] {
  const out: WebLink[] = [];
  for (const m of row.plain.matchAll(/https?:\/\/[^\s"'`<>│]+/g)) {
    const url = m[0].replace(/[.,;:!?)\]]+$/, '');
    if (!/^https?:\/\/./.test(url)) continue;
    out.push({ url, col: colAt(row.cols, m.index), endCol: colAt(row.cols, m.index + url.length) });
  }
  return out;
}

/** What a click at column `x` opens: a web or OSC 8 link in the browser, else the files that may be there, for the host to confirm. */
export type ClickTarget = { kind: 'link'; uri: string } | { kind: 'file'; found: Target[] };

export function clickTarget(row: Row, x: number): ClickTarget | null {
  const link = row.links.find((l) => x >= l.col && x < l.endCol);
  if (link !== undefined && !isFileLink(link.uri)) return { kind: 'link', uri: link.uri };
  if (link === undefined) {
    // The address as it is on the row: a click on its last mark opens it too.
    for (const m of row.plain.matchAll(/https?:\/\/[^\s"'`<>│]+/g)) {
      if (x >= colAt(row.cols, m.index) && x < colAt(row.cols, m.index + m[0].length)) return { kind: 'link', uri: m[0].replace(/[.,;:!?)\]]+$/, '') };
    }
  }
  const found = targetsAt(row, x);
  return found.length > 0 ? { kind: 'file', found } : null;
}

/** A press and its release of the main button, where and when (ms). */
export interface Press { x: number; y: number; at: number }
export interface Release extends Press { button: number; shift: boolean; meta: boolean; ctrl: boolean; alt: boolean; detail: number }

/** How long a plain click waits to see whether it is a double-click's first. */
export const clickWaitMs = 250;

/**
 * Whether a click opens what is under it: at once with ⇧, after `clickWaitMs` otherwise (a
 * double-click selects a word and opens nothing). A drag selects, and a press held long is no
 * click. ⌘-click opens at once, and isn't this: it never reaches the program.
 */
export function clickOpens(down: Press | null, up: Release): 'now' | 'later' | null {
  if (down === null || up.button !== 0 || up.meta || up.ctrl || up.alt || up.detail > 1) return null;
  if (Math.abs(up.x - down.x) + Math.abs(up.y - down.y) > 4 || up.at - down.at > 600) return null;
  return up.shift ? 'now' : 'later';
}

/**
 * Which targets the host found get an underline: the likeliest that exists wins its cells, and
 * one overlapping it isn't a second link. `hits` are the host's answers, by the target's index.
 */
export function claimed<H extends { index: number }>(found: readonly Target[], hits: readonly H[]): { target: Target; hit: H }[] {
  const out: { target: Target; hit: H }[] = [];
  for (const hit of hits) {
    const c = found[hit.index];
    if (c === undefined || out.some((o) => c.col < o.target.endCol && o.target.col < c.endCol)) continue;
    out.push({ target: c, hit });
  }
  return out;
}
