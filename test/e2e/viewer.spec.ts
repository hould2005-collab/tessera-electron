// The viewer in the real app, on This Mac in the test profile: Markdown, code, a picture, a PDF
// and a folder each show in its view, at the place the layout gives it; the preview tab is
// replaced and a double-click keeps it; a file changed on disk shows again; an HTML page loads
// only what is in its folder; filling the window hides the terminal views without resizing them;
// and ⌥⌘→ ⌥⌘←, View's items, the palette and the name's menu go through the files of a folder,
// each counted once it moved.

import { randomUUID } from 'node:crypto';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Store } from '../../src/app/store';
import type { Menus } from '../../src/main/menu';
import type { Recorded } from '../../src/main/platform';
import type { ViewerView } from '../../src/main/viewer';
import type { AppWindow } from '../../src/main/window';
import { launchApp, printLogsOnFailure, type TestApp } from './app';
import { png, tinyPDF } from './files';
import { until } from './throwaway-zellij';

const MAC = randomUUID().toUpperCase();
interface TesseraTest { store: Store; window: AppWindow; menus: Menus; viewer: ViewerView; recorded: Recorded }
let t: TestApp | undefined;
printLogsOnFailure(() => t);
let docs = '';

/** What the HTML page tried to load, written where the test reads it. */
const siteScript = `
const got = {};
const tryFetch = (name, url) => fetch(url).then((r) => r.ok ? r.text() : 'refused ' + r.status, () => 'failed').then((x) => { got[name] = x.trim(); });
Promise.all([
  tryFetch('inside', 'data.txt'), tryFetch('outside', '../secret.txt'), tryFetch('hidden', '.env'),
  tryFetch('linkOut', 'link-out.txt'), tryFetch('absolute', '/etc/hosts'),
]).then(() => { document.body.dataset.got = JSON.stringify(got); });
`;

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  t = await launchApp({ state: JSON.stringify({ hosts: [{ id: MAC, name: 'This Mac', kind: 'local' }], folders: {} }) });
  docs = join(t.home, 'docs');
  mkdirSync(join(docs, 'src'), { recursive: true });
  mkdirSync(join(docs, 'site'));
  mkdirSync(join(t.home, 'proj'));
  writeFileSync(join(docs, 'a.md'), '# First title\n\n![pic](pic.png)\n\n[the code](src/b.ts#L2)\n\n$$\n\\frac{1}{2}\n$$\n\n<script>document.title = "ran"</script>\n');
  writeFileSync(join(docs, 'src/b.ts'), 'const one = 1;\nconst two = 2;\nconst three = 3;\n');
  writeFileSync(join(docs, 'pic.png'), png);
  writeFileSync(join(docs, 'doc.pdf'), tinyPDF());
  writeFileSync(join(docs, 'secret.txt'), 'secret\n');
  writeFileSync(join(docs, 'site/index.html'), `<!doctype html><link rel="stylesheet" href="style.css"><p id="p">a page</p><script>${siteScript}</script>`);
  writeFileSync(join(docs, 'site/style.css'), '#p { color: rgb(1, 2, 3); }');
  writeFileSync(join(docs, 'site/data.txt'), 'inside\n');
  writeFileSync(join(docs, 'site/.env'), 'KEY=1\n');
  symlinkSync(join(docs, 'secret.txt'), join(docs, 'site/link-out.txt'));
  writeFileSync(join(t.home, 'blob.zip'), Buffer.from([80, 75, 3, 4, 0, 0, 1, 2]));
  await until('This Mac ready', () => a().app.evaluate(() =>
    (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.hosts[0]?.state.kind === 'ready'), 60_000);
});
test.afterAll(async () => { await t?.close(); });

const a = (): TestApp => { if (t === undefined) throw new Error('not launched'); return t; };
const dispatch = (i: Parameters<Store['dispatch']>[0]) =>
  a().app.evaluate((_e, i) => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.dispatch(i), i);
const recorded = () => a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.recorded);
const viewerRow = () => a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.snapshot().viewer);
const tabs = async () => (await viewerRow()).tabs.map((x) => `${x.name}${x.preview ? ' (preview)' : ''}`);
/** Opens a path as Open File does, relative to home. */
const open = async (input: string) => {
  expect(await a().app.evaluate((_e, input) => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.ask({ kind: 'openFile', input }), input)).toBeNull();
};

/** The viewer's view and the terminals' (their address, bounds, whether shown; not a conversation's), and the layout. */
const views = () => a().app.evaluate(() => {
  const tt = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest;
  const of = (v: Electron.WebContentsView) => ({ url: v.webContents.getURL(), bounds: v.getBounds(), visible: v.getVisible(), focused: v.webContents.isFocused() });
  const terminals = tt.window.win.contentView.children.flatMap((c) => ('webContents' in c ? [c as Electron.WebContentsView] : []))
    .filter((v) => v !== tt.viewer.view && !v.webContents.getURL().includes('index.html#') && !v.webContents.getURL().endsWith('/conversation.html')).map(of);
  return { viewer: of(tt.viewer.view), terminals, layout: tt.window.layout(), size: tt.window.win.getContentSize(), windowFocused: tt.window.win.isFocused() };
});

/** The viewer's page, once it shows the file whose address ends so. */
async function shows(end: RegExp): Promise<Page> {
  const find = () => a().app.windows().find((p) => p.url().startsWith('zmfile://') && end.test(decodeURIComponent(p.url())));
  await until(`the viewer showing ${String(end)}`, () => find() !== undefined, 20_000);
  const p = find();
  if (p === undefined) throw new Error('no viewer page');
  return p;
}

test('Markdown: rendered in the viewer\'s view, with its picture and formula, and none of the file\'s scripts run', async () => {
  await open('~/docs/a.md');
  const page = await shows(/\/docs\/a\.md\?page=1$/);
  await expect(page.locator('h1')).toHaveText('First title');
  await expect(page.locator('article .math-display > math mfrac')).toBeVisible();
  await expect(page.locator('article math')).toHaveCSS('font-family', '"STIX Two Math", math');
  await until('the picture', () => page.locator('article img').evaluate((i: HTMLImageElement) => i.naturalWidth === 2 && i.naturalHeight === 3));
  expect(await page.title()).not.toBe('ran');
  const v = await views();
  expect(v.viewer.visible).toBe(true);
  expect(v.viewer.bounds).toEqual(v.layout.viewerContent);
  // 560, unless the screen is too small for it and a terminal of 320 (a CI runner's). `detail`
  // is the terminal's place, beside the viewer and its divider.
  const whole = v.layout.detail.width + 5 + (v.layout.viewer?.width ?? 0);
  expect(v.layout.viewer?.width).toBe(Math.min(560, whole - 5 - 320));
  expect(await tabs()).toEqual(['a.md (preview)']);
  await expect(a().page.getByRole('tab', { name: 'a.md' })).toHaveAttribute('aria-selected', 'true');
  await expect(a().page.getByText('~/docs/a.md')).toBeVisible();
});

test('a file changed on disk shows again by itself', async () => {
  const page = await shows(/\/docs\/a\.md\?page=1$/);
  writeFileSync(join(docs, 'a.md'), '# Second title, longer\n\n![pic](pic.png)\n\n[the code](src/b.ts#L2)\n');
  await shows(/\/docs\/a\.md\?page=2$/);
  await expect(page.locator('h1')).toHaveText('Second title, longer', { timeout: 10_000 });
});

test('a link in the document opens code at its line, in the preview tab\'s place', async () => {
  const md = await shows(/\/docs\/a\.md\?page=\d+$/);
  await md.getByRole('link', { name: 'the code' }).click();
  const page = await shows(/\/docs\/src\/b\.ts\?page=1$/);
  await expect(page.locator('.ln')).toHaveCount(3);
  await expect(page.locator('.ln.target')).toHaveText(/const two = 2;/);
  await expect(page.locator('.ln.target .no')).toHaveText('2');
  expect(await page.locator('.k').first().textContent()).toBe('const');
  expect(await tabs()).toEqual(['b.ts (preview)']);
});

test('a double-click on the tab\'s title keeps it; the next file opens beside it', async () => {
  await a().page.getByRole('tab', { name: 'b.ts' }).dblclick();
  await until('kept', async () => (await tabs())[0] === 'b.ts');
  await open('~/docs/pic.png');
  expect(await tabs()).toEqual(['b.ts', 'pic.png (preview)']);
});

test('a picture, with its size', async () => {
  const page = await shows(/\/docs\/pic\.png\?page=1$/);
  await until('the picture', () => page.locator('#img').evaluate((i: HTMLImageElement) => i.naturalWidth === 2));
  await expect(page.locator('#size')).toHaveText('2 × 3');
});

test('a PDF opens in Chromium\'s PDF viewer', async () => {
  await open('~/docs/doc.pdf');
  await shows(/\/docs\/doc\.pdf\?v=1$/);
  // Its viewer is a frame of its own inside the view.
  await until('the PDF viewer', () => a().app.evaluate(() => {
    const wc = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.viewer.view.webContents;
    return wc.mainFrame.framesInSubtree.length > 1;
  }), 20_000);
  expect(await tabs()).toEqual(['b.ts', 'doc.pdf (preview)']);
});

test("a file the viewer doesn't show says so, and its button opens it on this Mac", async () => {
  await open('~/blob.zip');
  const page = await shows(/\/blob\.zip\?page=1$/);
  await expect(page.locator('p')).toHaveText('8 bytes — not something the viewer shows.');
  // The mouse itself: nothing loads after the click, which a locator's click would wait for.
  const box = await page.getByRole('link', { name: 'Open on This Mac' }).boundingBox();
  if (box === null) throw new Error('no button');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await until('opened', async () => (await recorded()).opened.includes(join(a().home, 'blob.zip')));
  // The view stays on the note.
  expect(decodeURIComponent(page.url())).toMatch(/\/blob\.zip\?page=1$/);
});

test('a folder lists folders first; a folder in it opens in place and the tab is kept; a file opens beside it', async () => {
  await open('~/docs');
  const page = await shows(/\/docs\?page=1$/);
  await expect(page.locator('a.row')).toHaveText(['..', 'site/', 'src/', 'a.md', 'doc.pdf', 'pic.png', 'secret.txt']);
  expect(await tabs()).toEqual(['b.ts', 'docs (preview)']);
  await page.getByRole('link', { name: 'src/' }).click();
  const src = await shows(/\/docs\/src\?page=\d+$/);
  await expect(src.locator('a.row')).toHaveText(['..', 'b.ts']);
  expect(await tabs()).toEqual(['b.ts', 'src']);
  await src.getByRole('link', { name: '..' }).click();
  const back = await shows(/\/docs\?page=\d+$/);
  await back.getByRole('link', { name: 'secret.txt' }).click();
  const text = await shows(/\/docs\/secret\.txt\?page=1$/);
  await expect(text.locator('.ln .tx')).toHaveText(['secret']);
  expect(await tabs()).toEqual(['b.ts', 'docs', 'secret.txt (preview)']);
});

test('a right-click on a folder\'s row gives the path\'s menu, for the tab\'s host', async () => {
  const id = (await viewerRow()).tabs.find((x) => x.name === 'docs')?.id ?? '';
  await dispatch({ kind: 'viewerTab', id, action: 'select' });
  const page = await shows(/\/docs\?page=\d+$/);
  await page.getByRole('link', { name: 'a.md' }).click({ button: 'right' });
  await until('the menu', () => a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.menus.lastContext !== null));
  expect(await a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.menus.click('ctx.path.copyPath'))).toBe(true);
  await until('copied', async () => (await a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.recorded.clipboard)).at(-1) === join(docs, 'a.md'));
});

test('an HTML page runs, and loads only what is in its folder; its script sends the view nowhere', async () => {
  // A Markdown tab kept in the background: its address would give any file of the host.
  await open('~/docs/a.md');
  await shows(/\/docs\/a\.md\?page=\d+$/);
  const md = (await viewerRow()).tabs.find((x) => x.name === 'a.md')?.id ?? '';
  await dispatch({ kind: 'viewerTab', id: md, action: 'keep' });
  await open('~/docs/site/index.html');
  const page = await shows(/\/docs\/site\/index\.html\?v=1$/);
  await until('its script', () => page.evaluate(() => document.body.dataset.got !== undefined));
  expect(JSON.parse(await page.evaluate(() => document.body.dataset.got ?? '{}'))).toEqual({
    inside: 'inside', outside: 'refused 404', hidden: 'refused 404', linkOut: 'refused 404', absolute: 'refused 404',
  });
  expect(await page.locator('#p').evaluate((e) => getComputedStyle(e).color)).toBe('rgb(1, 2, 3)');
  // The Markdown tab's address, had this page learned it, gives nothing while that tab is in the
  // background. A picture needs no CORS, so it would load if it were served.
  const picture = (u: string) => page.evaluate((u) => new Promise<string>((r) => {
    const i = new Image();
    i.onload = () => { r('loaded'); };
    i.onerror = () => { r('refused'); };
    i.src = u;
  }), u);
  expect(await picture(`zmfile://${md}${join(docs, 'pic.png')}`)).toBe('refused');
  // A picture in its own folder loads, so the refusal above is the background tab's.
  writeFileSync(join(docs, 'site/dot.png'), png);
  expect(await picture('dot.png')).toBe('loaded');
  // `location.href = …` with no click: the view stays as it is, and nothing goes to the browser.
  // Asked through main: Playwright waits on a page for a navigation it saw begin.
  const inMain = (script: string) => a().app.evaluate((_e, script) =>
    (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.viewer.view.webContents.executeJavaScript(script) as Promise<unknown>, script);
  await inMain("setTimeout(() => { location.href = 'https://example.com/left-by-script'; }, 0); 0");
  await new Promise((r) => setTimeout(r, 500));
  expect(await inMain('location.href + " " + document.getElementById("p").textContent')).toMatch(/index\.html\?v=1 a page$/);
  expect(await a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.recorded.external)).toEqual([]);
  // Nor, on a click, can it have itself opened on this Mac as the note's button does: in the
  // browser it would run outside the viewer's rules.
  await inMain("document.addEventListener('click', () => { document.body.dataset.clicked = '1'; location.search = '?mac=1'; }); 0");
  const at = JSON.parse(await inMain('JSON.stringify(document.getElementById("p").getBoundingClientRect())') as string) as { x: number; y: number };
  await a().app.evaluate((_e, at) => {
    const wc = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.viewer.view.webContents;
    for (const type of ['mouseDown', 'mouseUp'] as const) wc.sendInputEvent({ type, x: Math.round(at.x) + 2, y: Math.round(at.y) + 2, button: 'left', clickCount: 1 });
  }, at);
  expect(await inMain('new Promise((r) => setTimeout(() => r(1), 300))')).toBe(1);
  expect(await inMain('document.body.dataset.clicked')).toBe('1');
  expect((await recorded()).opened).not.toContain(join(docs, 'site/index.html'));
  expect(await inMain('location.href')).toMatch(/index\.html\?v=1$/);
});

test('Fill Window hides the terminal views, which keep their size; Esc leaves it', async () => {
  test.setTimeout(120_000);
  await dispatch({ kind: 'newSession', host: MAC, folder: '~/proj' });
  await until('the terminal shown', async () => (await views()).terminals.some((v) => v.visible), 60_000);
  const before = await views();
  const terminal = before.terminals.find((v) => v.visible);
  expect(terminal?.bounds).toEqual(before.layout.terminal);
  expect(before.viewer.bounds.x).toBeGreaterThan((terminal?.bounds.x ?? 0) + (terminal?.bounds.width ?? 0));

  await a().page.getByRole('button', { name: 'Fill Window' }).click();
  await until('filling', async () => (await viewerRow()).filling);
  await until('the terminals hidden', async () => (await views()).terminals.every((v) => !v.visible));
  const filling = await views();
  const [width = 0, height = 0] = filling.size;
  expect(filling.layout.terminal).toBeNull();
  expect(filling.terminals.map((v) => v.bounds)).toEqual(before.terminals.map((v) => v.bounds));
  expect(filling.viewer).toMatchObject({ visible: true, bounds: { x: 0, y: 77, width, height: height - 77 } });
  expect(await a().page.getByLabel('Viewer', { exact: true }).boundingBox()).toEqual({ x: 0, y: 0, width, height });
  if (filling.windowFocused) await until('the viewer has the keys', async () => (await views()).viewer.focused);
  else test.info().annotations.push({ type: 'not checked', description: "the window didn't have the keys" });

  // Esc, as main's key handler sees it on the view with the keys.
  await a().app.evaluate(() => {
    (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.viewer.view.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Escape' });
  });
  await until('not filling', async () => !(await viewerRow()).filling);
  await until('the terminal back', async () => (await views()).terminals.some((v) => v.visible));
  const after = await views();
  expect(after.terminals.find((v) => v.visible)?.bounds).toEqual(terminal?.bounds);
  expect(after.viewer.bounds).toEqual(before.viewer.bounds);
  // Fill Window was clicked, so the window's page had the keys then; they go back to the terminal.
  if (after.windowFocused) await until('the terminal has the keys', async () => (await views()).terminals.some((v) => v.visible && v.focused));
});

test('the viewer hides and comes back; closing the last tab takes it away', async () => {
  await a().page.getByRole('button', { name: 'Hide Viewer' }).click();
  await until('hidden', async () => !(await views()).viewer.visible);
  expect((await views()).layout.viewer).toBeNull();
  expect(await a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.menus.click('view.viewer'))).toBe(true);
  await until('shown', async () => (await views()).viewer.visible);
  await dispatch({ kind: 'viewer', action: 'closeAll' });
  await until('gone', async () => !(await views()).viewer.visible);
  // Its page goes too, so an HTML page's script stops.
  await until('its page unloaded', async () => (await views()).viewer.url === 'about:blank');
  expect(await tabs()).toEqual([]);
  await expect(a().page.getByLabel('Viewer', { exact: true })).toHaveCount(0);
  await dispatch({ kind: 'quit', ref: { host: MAC, name: (await a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.selected?.name)) ?? '' } });
});

test("⌥⌘→ ⌥⌘← step through the folder's files, folders skipped and hidden files kept, stopping at either end; the name's menu picks one, never moving a kept tab", async () => {
  const walk = join(a().home, 'walk');
  mkdirSync(join(walk, 'sub'), { recursive: true });
  writeFileSync(join(walk, '.notes'), 'hidden\n');
  writeFileSync(join(walk, 'a.md'), '# A\n');
  writeFileSync(join(walk, 'b.txt'), 'bee\n');
  writeFileSync(join(walk, 'c.md'), '# C\n');
  writeFileSync(join(walk, 'sub/inside.md'), '# inside\n');
  await open('~/walk/a.md');
  await shows(/\/walk\/a\.md\?page=\d+$/);
  // As main's key handler sees them, on the window's page or the viewer's view.
  const key = (on: 'window' | 'viewer', keyCode: 'Right' | 'Left') => a().app.evaluate((_e, { on, keyCode }) => {
    const tt = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest;
    const wc = on === 'viewer' ? tt.viewer.view.webContents : tt.window.win.webContents;
    wc.sendInputEvent({ type: 'keyDown', keyCode, modifiers: ['alt', 'meta'] });
    wc.sendInputEvent({ type: 'keyUp', keyCode, modifiers: ['alt', 'meta'] });
  }, { on, keyCode });
  const beeps = async () => (await recorded()).beeps;

  await key('window', 'Right');
  const b = await shows(/\/walk\/b\.txt\?page=\d+$/);
  await expect(b.locator('.ln .tx')).toHaveText(['bee']);
  expect(await tabs()).toEqual(['b.txt (preview)']);
  await expect(a().page.getByText('~/walk/b.txt')).toBeVisible();
  await key('viewer', 'Right');
  const c = await shows(/\/walk\/c\.md\?page=\d+$/);
  await expect(c.locator('h1')).toHaveText('C');
  // The last file: a beep, and it stays.
  const before = await beeps();
  await key('viewer', 'Right');
  await until('a beep', async () => (await beeps()) === before + 1);
  expect(await tabs()).toEqual(['c.md (preview)']);
  // View's item does the same.
  expect(await a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.menus.click('view.previousFile'))).toBe(true);
  await shows(/\/walk\/b\.txt\?page=\d+$/);
  await key('window', 'Left');
  await shows(/\/walk\/a\.md\?page=\d+$/);
  await key('window', 'Left');
  const hidden = await shows(/\/walk\/\.notes\?page=\d+$/);
  await expect(hidden.locator('.ln .tx')).toHaveText(['hidden']);
  // sub/ sorts first, but a folder is no step: the first file beeps.
  await key('window', 'Left');
  await until('a second beep', async () => (await beeps()) === before + 2);
  expect(await tabs()).toEqual(['.notes (preview)']);

  // The name in the bar: the folder's files, the one shown checked; a pick from a kept tab shows it in the preview tab.
  const menu = () => a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.menus.lastContext);
  await a().app.evaluate(() => { (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.menus.lastContext = null; });
  await a().page.getByRole('button', { name: '.notes', exact: true }).click();
  await until('the menu', async () => (await menu()) !== null);
  expect((await menu())?.map((e) => (e === 'separator' ? '—' : `${e.title}${e.checked === true ? ' ✓' : ''}`))).toEqual(['.notes ✓', 'a.md', 'b.txt', 'c.md']);
  await dispatch({ kind: 'viewerTab', id: (await viewerRow()).current ?? '', action: 'keep' });
  expect(await a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.menus.click('ctx.folder.file.c.md'))).toBe(true);
  await shows(/\/walk\/c\.md\?page=\d+$/);
  expect(await tabs()).toEqual(['.notes', 'c.md (preview)']);
  // The palette's, in the preview tab.
  expect(await a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.ask({ kind: 'run', command: 'previous-file', argument: '' }))).toBeNull();
  await shows(/\/walk\/b\.txt\?page=\d+$/);
  expect(await tabs()).toEqual(['.notes', 'b.txt (preview)']);

  // Each counted once it moved, by how; the beeps not at all.
  const counts = await a().app.evaluate(() => {
    const c = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.usage.counts;
    return Object.fromEntries(Object.entries(c).filter(([id]) => id.startsWith('viewerS')));
  });
  expect(counts).toEqual({ 'viewerStep.next': { key: 2 }, 'viewerStep.previous': { menu: 1, key: 2, palette: 1 }, viewerSibling: { context: 1 } });
  await dispatch({ kind: 'viewer', action: 'closeAll' });
});
