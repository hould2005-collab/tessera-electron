// What on a terminal's row can be opened (src/core/screen-targets.ts): the rules the app's own
// page takes, and which pane's folder a word is tried in. test/shims/file-links.test.ts runs zellij's shim and these on the same rows.
import { describe, expect, test } from 'vitest';
import { pathTries, type ScreenRow } from '../../src/core/paths-on-screen';
import { candidates, claimed, clickOpens, clickTarget, fileTargets, readRow, targetsAt, webLinks, type Release, type RowCell } from '../../src/core/screen-targets';
import { pathRequest, screenRows } from '../../src/core/terminal-page';
import { foldersAt, type PaneSpot } from '../../src/core/viewer';

const width = (ch: string) => ((ch.codePointAt(0) ?? 0) < 128 ? 1 : 2);
/** A row's cells from text: a wide character takes two, its second empty; `link` an OSC 8 link's id for all of them. */
const cells = (text: string, link = 0): RowCell[] => Array.from(text).flatMap((ch) => (width(ch) === 1
  ? [{ chars: ch, width: 1, link }]
  : [{ chars: ch, width: 2, link }, { chars: '', width: 0, link }]));
const row = (cs: RowCell[], cols = 80, uris: Record<number, string> = {}) => readRow(cols, (x) => cs[x] ?? { chars: '', width: 1, link: 0 }, (id) => uris[id]);

describe("a row's text", () => {
  test("each column a UTF-16 unit starts at; a wide character's second half and an OSC 8 label's text are not read", () => {
    const r = row([...cells('a日'), ...cells('xy', 1), ...cells('😀b')], 8, { 1: 'file:///f' });
    expect(r.plain).toBe('a日  😀b');
    // 😀 is two UTF-16 units, at one column.
    expect(r.cols).toEqual([0, 1, 3, 4, 5, 5, 7, 8]);
    expect(r.links).toEqual([{ uri: 'file:///f', col: 3, endCol: 5 }]);
  });

  test('a link whose id the terminal no longer knows is plain text', () => {
    expect(row(cells('see', 4), 3).plain).toBe('see');
  });
});

describe('words that look like paths', () => {
  test('a path, a name with a known extension, a location after it; not a URL, a number or a fraction; words before a name, for the host to confirm', () => {
    expect(candidates('see src/app.ts:42, README.md and https://x.test/a.md 1.2.3 3/4 // ok').map((c) => c.text)).toEqual(['src/app.ts:42', 'README.md', 'see src/app.ts:42']);
  });

  test("Chinese punctuation touching a name: the whole word first, then its parts; a quoted name with spaces; up to 8 words before an extension", () => {
    expect(candidates('打开 docs/设计（终稿）.md').map((c) => c.text)).toEqual(['docs/设计（终稿）.md', 'docs/设计', '.md']);
    expect(candidates('Read "docs/Network Design (draft).pdf".').map((c) => c.text)).toEqual(['docs/Network Design (draft).pdf', 'docs/Network', '.pdf']);
    expect(candidates('题面 PDF: Hands-on Lab #3 Network Agent.pdf (98 KB)').map((c) => c.text)).toEqual([
      'Agent.pdf', 'Network Agent.pdf', '#3 Network Agent.pdf', 'Lab #3 Network Agent.pdf', 'Hands-on Lab #3 Network Agent.pdf', 'PDF: Hands-on Lab #3 Network Agent.pdf', '题面 PDF: Hands-on Lab #3 Network Agent.pdf',
    ]);
    // A word from /, ~/ or ./ starts the name, and comes first.
    expect(candidates('at ~/My Notes.md').map((c) => c.text)).toEqual(['~/My Notes.md', '~/My', 'Notes.md']);
  });

  test("a row's targets: its file links first, then its words, by column", () => {
    const r = row([...cells('see '), ...cells('文档', 1), ...cells(' a/b.md:3 '), ...cells('w', 2)], 20, { 1: 'file:///docs/x.html', 2: 'https://example.test/' });
    expect(fileTargets(r)).toEqual([
      { text: 'file:///docs/x.html', col: 4, endCol: 8, fileLink: true },
      { text: 'a/b.md:3', col: 9, endCol: 17, fileLink: false },
      // The label is blanks to the words: the words before the name, with it.
      { text: 'see    a/b.md:3', col: 0, endCol: 17, fileLink: false },
    ]);
    // Under a column: each target there; past the row's last, none.
    expect([targetsAt(r, 9).map((k) => k.text), targetsAt(r, 5).map((k) => k.text), targetsAt(r, 17)]).toEqual([['a/b.md:3', 'see    a/b.md:3'], ['file:///docs/x.html', 'see    a/b.md:3'], []]);
  });
});

describe('what a click opens', () => {
  const r = row([...cells('go https://a.test/x). '), ...cells('here', 1), ...cells(' notes.md')], 40, { 1: 'https://b.test/' });

  test("a plain address without the sentence's end after it; an OSC 8 link's own address; a file for the host to confirm", () => {
    expect(webLinks(r)).toEqual([{ url: 'https://a.test/x', col: 3, endCol: 19 }]);
    expect([clickTarget(r, 3), clickTarget(r, 19), clickTarget(r, 23), clickTarget(r, 28), clickTarget(r, 0)]).toEqual([
      { kind: 'link', uri: 'https://a.test/x' },
      // The marks after it are on the row it was printed on: a click there opens it too.
      { kind: 'link', uri: 'https://a.test/x' },
      { kind: 'link', uri: 'https://b.test/' },
      { kind: 'file', found: [{ text: 'notes.md', col: 27, endCol: 35, fileLink: false }, { text: '.      notes.md', col: 20, endCol: 35, fileLink: false }] },
      null,
    ]);
  });

  test('a click opens after a moment, ⇧ at once; a drag, a long press, a second click or another button or key, never', () => {
    const at = { x: 10, y: 10, at: 1000 };
    const up = (o: Partial<Release> = {}): Release => ({ x: 12, y: 11, at: 1300, button: 0, shift: false, meta: false, ctrl: false, alt: false, detail: 1, ...o });
    expect([clickOpens(at, up()), clickOpens(at, up({ shift: true }))]).toEqual(['later', 'now']);
    expect([
      clickOpens(null, up()), clickOpens(at, up({ x: 20 })), clickOpens(at, up({ at: 1700 })), clickOpens(at, up({ detail: 2 })),
      clickOpens(at, up({ button: 2 })), clickOpens(at, up({ meta: true })), clickOpens(at, up({ ctrl: true })), clickOpens(at, up({ alt: true })),
    ]).toEqual([null, null, null, null, null, null, null, null]);
  });

  test('of the files the host found, the likeliest has its cells; one over it is no second link', () => {
    const found = [{ text: 'docs/设计（终稿）.md', col: 3, endCol: 20, fileLink: false }, { text: 'docs/设计', col: 3, endCol: 10, fileLink: false }, { text: 'x.md', col: 30, endCol: 34, fileLink: false }];
    expect(claimed(found, [{ index: 0 }, { index: 1 }, { index: 2 }, { index: 7 }]).map((c) => c.target.text)).toEqual(['docs/设计（终稿）.md', 'x.md']);
    expect(claimed(found, [{ index: 1 }, { index: 0 }]).map((c) => c.target.text)).toEqual(['docs/设计']);
  });
});

describe("a word's pane", () => {
  const spots: PaneSpot[] = [
    { x: 0, y: 0, width: 40, height: 20, cwd: '/a', focused: true, floating: false, pane: 1 },
    { x: 41, y: 0, width: 40, height: 20, cwd: '/b', focused: false, floating: false, pane: 2 },
  ];

  test("the pane named is tried first, wherever the page drew it; with none named, or one not there, the pane at the word's place", () => {
    expect([foldersAt(5, 5, spots, 2), foldersAt(5, 5, spots), foldersAt(50, 5, spots), foldersAt(5, 5, spots, 9)]).toEqual([['/b', '/a'], ['/a', '/b'], ['/b', '/a'], ['/a', '/b']]);
    const rows: ScreenRow[] = [{ row: 5, tokens: [{ text: 'x.md', column: 5 }], pane: 2 }];
    expect(pathTries(rows, spots, '/s', '/home/me').tries.map((t) => t.path)).toEqual(['/b/x.md', '/s/x.md', '/a/x.md']);
  });

  test("main takes a pane only from the app's own page", () => {
    const body = { row: 3, pane: 2, tokens: [{ text: 'a.md', col: 1 }] };
    expect([pathRequest(body, true)?.pane, pathRequest(body)?.pane, pathRequest({ ...body, pane: -1 }, true)?.pane, pathRequest({ ...body, pane: 1.5 }, true)?.pane]).toEqual([2, undefined, undefined, undefined]);
    expect([screenRows([body], true)[0]?.pane, screenRows([body])[0]?.pane]).toEqual([2, undefined]);
  });
});
