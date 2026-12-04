// The terminal's file targets, through the real `terminalExtras` run in node with a stand-in
// for xterm, as 0.2's zm-check does: what counts as a file (Chinese punctuation, names with
// spaces, OSC 8 file links), and that the underline, the preview, a click, the menu and Open
// File all take the same one. And (M7 step 6, commit 6) that the app's own page, with the rules
// in src/core/screen-targets.ts, finds the same targets on the same rows.
import { describe, expect, test } from 'vitest';
import type { PageMessage } from '../../src/shims/page';
import { palettes } from '../../src/core/appearance';
import { clickTarget, fileTargets, readRow, targetsPerRow } from '../../src/core/screen-targets';
import { terminalExtras } from '../../src/shims/terminal-extras';

interface Token { text: string; col: number; fileLink: boolean }
interface FakeCell { getChars(): string; getWidth(): number; extended?: { urlId: number } }
interface Provider { provideLinks(y: number, cb: (links: { text: string; range: { start: { x: number; y: number }; end: { x: number; y: number } }; decorations: { underline: boolean } }[] | undefined) => void): void }

const width = (ch: string) => ((ch.codePointAt(0) ?? 0) < 128 ? 1 : 2);
const cellsOf = (text: string, urlId = 0): FakeCell[] => Array.from(text).flatMap((ch) => {
  const one = (c: string, w: number): FakeCell => ({ getChars: () => c, getWidth: () => w, extended: { urlId } });
  return width(ch) === 1 ? [one(ch, 1)] : [one(ch, 2), one('', 0)];
});
const columns = (text: string) => Array.from(text).reduce((n, ch) => n + width(ch), 0);
const tick = () => new Promise((r) => setImmediate(r));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * A page of `rows` (one cell per pixel across, one row per pixel down), with the shim running.
 * `resolve` answers the app's part: which tokens are files.
 */
function page(rows: FakeCell[][], cols: number, resolve: (t: Token, index: number) => object | null, links: Record<number, string> = {}) {
  const win = new EventTarget() as EventTarget & Record<string, unknown>;
  win.matchMedia = () => ({ matches: false, addEventListener: () => undefined });
  const doc = new EventTarget() as EventTarget & Record<string, unknown>;
  const bounds = { left: 0, top: 0, right: cols, bottom: rows.length, width: cols, height: rows.length };
  doc.querySelector = () => ({ getBoundingClientRect: () => bounds });
  const asked: Token[][] = [], previews: object[] = [], told: PageMessage[] = [];
  win.webkit = { messageHandlers: {
    zm: { postMessage: (m: PageMessage) => { told.push(m); } },
    zmpath: { postMessage: ({ tokens }: { tokens: Token[] }) => {
      asked.push(tokens);
      return Promise.resolve(tokens.flatMap((t, index) => { const hit = resolve(t, index); return hit ? [{ ...hit, index }] : []; }));
    } },
    zmpreview: { postMessage: (body: object) => { previews.push(body); return Promise.resolve(null); } },
  } };
  Object.assign(globalThis, { window: win, document: doc });
  terminalExtras(palettes);
  let provider: Provider | undefined;
  const blank: FakeCell = { getChars: () => ' ', getWidth: () => 1 };
  win.term = {
    cols, rows: rows.length, options: {}, hasSelection: () => false,
    buffer: { active: { viewportY: 0, getLine: (y: number) => ({ getCell: (x: number) => rows[y]?.[x] ?? blank }) } },
    _core: { _oscLinkService: { getLinkData: (id: number) => ({ uri: links[id] }) } },
    registerLinkProvider: (p: Provider) => { provider = p; },
    onRender: () => undefined,
  };
  const mouse = (type: string, x: number, y: number, more: object = {}) => {
    win.dispatchEvent(Object.assign(new Event(type), { clientX: x, clientY: y, button: 0, buttons: 0 }, more));
  };
  const underlined = (row: number) => new Promise<Parameters<Parameters<Provider['provideLinks']>[1]>[0]>((r) => { provider?.provideLinks(row + 1, r); });
  const screenPaths = () => (win.__zmScreenPaths as () => { row: number; tokens: Token[] }[])();
  return { asked, previews, told, mouse, underlined, screenPaths };
}

describe('names in prose', () => {
  // [what the row shows, the name in it, the file it is, its line]
  const samples: [string, string, string, number][] = [
    ['已修正 docs/.memory/notes.md:18（明确说明）', 'docs/.memory/notes.md:18', '/work/docs/.memory/notes.md', 18],
    ['交互全景图谱 HTML：reports/catalog.html（含图）', 'reports/catalog.html', '/work/reports/catalog.html', 0],
    ['工程总表 Markdown：docs/TASKS.md。', 'docs/TASKS.md', '/work/docs/TASKS.md', 0],
    ['全局规则：~/.gemini/rule.md', '~/.gemini/rule.md', '/home/test/.gemini/rule.md', 0],
    ['打开 reports/catalog.html 浏览后', 'reports/catalog.html', '/work/reports/catalog.html', 0],
    ['打开 docs/设计（终稿）.md', 'docs/设计（终稿）.md', '/work/docs/设计（终稿）.md', 0],
    ['题面 PDF: Hands-on Lab #3 Network Agent.pdf (98 KB)', 'Hands-on Lab #3 Network Agent.pdf', '/work/Hands-on Lab #3 Network Agent.pdf', 0],
    ['压缩包（/home/test/course/Hands-on Lab #3 Network Agent.zip）', '/home/test/course/Hands-on Lab #3 Network Agent.zip', '/home/test/course/Hands-on Lab #3 Network Agent.zip', 0],
    ['题面：/home/test/course/Hands-on Lab #3 Network Agent.pdf。', '/home/test/course/Hands-on Lab #3 Network Agent.pdf', '/home/test/course/Hands-on Lab #3 Network Agent.pdf', 0],
    ['Read "docs/Network Design (draft).pdf".', 'docs/Network Design (draft).pdf', '/work/docs/Network Design (draft).pdf', 0],
    ['读取 docs/My Notes.md:18', 'docs/My Notes.md:18', '/work/docs/My Notes.md', 18],
  ];
  const files = new Map(samples.map(([, name, path, line]) => [name, { path, line, dir: false }]));
  // A shorter name inside a longer one that is also a file: the longer one wins.
  files.set('docs/设计', { path: '/work/docs/设计', line: 0, dir: false });

  test('each is one link, listed for Open File, previewed and opened as that file', async () => {
    const p = page(samples.map(([text]) => cellsOf(text)), 160, (t) => (t.fileLink ? null : files.get(t.text) ?? null));
    const listed = p.screenPaths();
    const previewed = new Set<string>();
    for (const [row, [text, name, path, line]] of samples.entries()) {
      const column = columns(text.slice(0, text.indexOf(name))), end = column + columns(name);
      expect(listed.find((r) => r.row === row)?.tokens).toContainEqual({ text: name, col: column, fileLink: false });
      expect((await p.underlined(row))?.map((l) => [l.text, l.range.start.x, l.range.end.x])).toEqual([[name, column + 1, end]]);
      p.mouse('mousemove', column + 1.5, row + 0.5, { altKey: true });
      await tick();
      if (!previewed.has(path)) expect(p.previews.at(-1)).toEqual({ path, dir: false, line });
      previewed.add(path);
      expect(p.previews).toHaveLength(previewed.size);
      p.mouse('mousedown', column + 1.5, row + 0.5, { metaKey: true });
      p.mouse('mouseup', column + 1.5, row + 0.5, { metaKey: true });
      await tick();
      expect(p.told).toHaveLength(row + 1);
      expect(p.told.at(-1)).toMatchObject({ openPath: { path, line } });
    }
  });

  test('.zip counts; a URL and a bare number do not', () => {
    const p = page([cellsOf('backup.zip https://example.test/a.md 1.2.3')], 80, () => null);
    expect(p.screenPaths()[0]?.tokens.map((t) => t.text)).toEqual(['backup.zip']);
  });
});

describe('an OSC 8 file link', () => {
  const file = 'file:///docs/user%20guide.html';
  const fileHit = { path: '/docs/user guide.html', dir: false };
  // Row 0: "、" then a link labelled "文档" (wide characters); row 1: a web link; row 2: a word.
  const rows = [
    [...cellsOf('、'), ...cellsOf('文档', 1)],
    cellsOf('w', 2),
    cellsOf('notes.md:42'),
  ];
  const resolve = (t: Token) => {
    if (t.fileLink && t.text === file) return fileHit;
    if (!t.fileLink && t.text === 'notes.md:42') return { path: '/docs/notes.md', dir: false, line: 42 };
    return null;
  };

  test('is underlined, listed, previewed, given its menu and opened as the file it names', async () => {
    const p = page(rows, 12, resolve, { 1: file, 2: 'https://example.test/' });
    const token = { text: file, col: 2, fileLink: true };
    const under = await p.underlined(0);
    expect(under?.map((l) => [l.range, l.decorations.underline])).toEqual([[{ start: { x: 3, y: 1 }, end: { x: 6, y: 1 } }, true]]);
    expect(p.screenPaths()[0]?.tokens).toEqual([token]);
    // The second half of a wide character in the label, held still: a preview after 500 ms.
    p.mouse('mousemove', 3.5, 0.5);
    await sleep(550);
    expect(p.previews).toEqual([{ ...fileHit, line: 0 }]);
    // The underline's answer was used: the app was asked once.
    expect(p.asked).toEqual([[token]]);
    // A web link is no file.
    p.mouse('mousemove', 0.5, 1.5, { altKey: true });
    await tick();
    expect(p.previews).toHaveLength(1);
    // A word beside it still is.
    p.mouse('mousemove', 3.5, 2.5, { altKey: true });
    await tick();
    expect(p.asked[1]).toEqual([{ text: 'notes.md:42', col: 0, fileLink: false }]);
    expect(p.previews[1]).toEqual({ path: '/docs/notes.md', dir: false, line: 42 });
    // A right-click gives the app's menu for it; ⌘-click opens it.
    p.mouse('mousedown', 3.5, 0.5, { button: 2 });
    await sleep(20);
    p.mouse('mousedown', 3.5, 0.5, { metaKey: true });
    await tick();
    expect(p.told).toEqual([{ pathMenu: { ...fileHit, index: 0 } }, { openPath: { ...fileHit, index: 0 } }]);
  });

  test("its label isn't read as a path of its own, and a web link opens in the browser", async () => {
    const p = page([[...cellsOf('see '), ...cellsOf('notes.md', 1)], cellsOf('docs', 2)], 20, () => null, { 1: file, 2: 'https://example.test/x' });
    expect(p.screenPaths()).toEqual([{ row: 0, tokens: [{ text: file, col: 4, fileLink: true }] }]);
    p.mouse('mousedown', 1.5, 1.5, { metaKey: true });
    await tick();
    expect(p.told).toEqual([{ open: 'https://example.test/x' }]);
  });
});

describe("the app's own page's rules (src/core/screen-targets.ts)", () => {
  const rows: [string, number][] = [
    ['已修正 docs/.memory/notes.md:18（明确说明）', 0], ['交互全景图谱 HTML：reports/catalog.html（含图）', 0], ['工程总表 Markdown：docs/TASKS.md。', 0],
    ['全局规则：~/.gemini/rule.md', 0], ['打开 docs/设计（终稿）.md', 0], ['题面 PDF: Hands-on Lab #3 Network Agent.pdf (98 KB)', 0],
    ['压缩包（/home/test/course/Hands-on Lab #3 Network Agent.zip）', 0], ['Read "docs/Network Design (draft).pdf".', 0], ["it's 'a b.md' or `c d.ts`", 0],
    ['读取 docs/My Notes.md:18', 0], ['backup.zip https://example.test/a.md 1.2.3 3/4 v1.2', 0], ['go https://a.test/x). see http://b.test/y?z=1,', 0],
    ['│ src/a.ts │ Update(src/x.swift) <lib/c.h> [d/e.rs:3:4] {f.go#L9}', 0], ['😀 ./run.sh ../up/x.py ~/n.md / // 12/34 ~', 0], ['', 0],
  ];
  const uris: Record<number, string> = { 1: 'file:///docs/user%20guide.html', 2: 'https://example.test/', 3: 'file:///etc/hosts' };
  // Rows with OSC 8 links among words: labels of wide characters, a web link, and two file links side by side.
  const linked = [
    [...cellsOf('、'), ...cellsOf('文档', 1), ...cellsOf(' notes.md')],
    [...cellsOf('see '), ...cellsOf('README.md', 2), ...cellsOf(' or a/b.md')],
    [...cellsOf('x '), ...cellsOf('hosts', 3), ...cellsOf('guide', 1), ...cellsOf(' .md')],
  ];
  const all = [...rows.map(([text]) => cellsOf(text)), ...linked];
  const cols = 120;
  const core = (cells: FakeCell[]) => readRow(cols, (x) => {
    const c = cells[x];
    return c === undefined ? { chars: ' ', width: 1, link: 0 } : { chars: c.getChars(), width: c.getWidth(), link: c.extended?.urlId ?? 0 };
  }, (id) => uris[id]);

  test("a row's file targets, as Open File lists them", () => {
    const p = page(all, cols, () => null, uris);
    const ours = all.flatMap((cells, row) => {
      const tokens = fileTargets(core(cells)).slice(0, targetsPerRow).map((k) => ({ text: k.text, col: k.col, fileLink: k.fileLink }));
      return tokens.length > 0 ? [{ row, tokens }] : [];
    });
    expect(ours).toEqual(p.screenPaths());
    // Not vacuous: every row with words has some.
    expect(ours.length).toBeGreaterThan(rows.length);
  });

  test('what a ⌘-click on each cell opens in the browser', async () => {
    const p = page(all, cols, () => null, uris);
    for (const [y, cells] of all.entries()) {
      const r = core(cells);
      for (let x = 0; x < cells.length; x++) {
        const before = p.told.length;
        p.mouse('mousedown', x + 0.5, y + 0.5, { metaKey: true });
        p.mouse('mouseup', x + 0.5, y + 0.5, { metaKey: true });
        await tick();
        const t = clickTarget(r, x);
        expect([y, x, p.told.slice(before)]).toEqual([y, x, t?.kind === 'link' ? [{ open: t.uri }] : []]);
      }
    }
  });
});
