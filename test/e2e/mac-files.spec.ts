// Hover previews and the Mac's side of a host's files, in the real app on This Mac in the test
// profile: resting the pointer on a path in a terminal shows its card (text around a line, a
// picture QuickLook drew, a PDF's first page, a folder); Copy “name” puts the file on the test's
// own pasteboard (`zm-test-<port>`) as Finder's Copy does; Open on This Mac and Show in Finder
// are recorded, not done; Copy as Plain Text puts a file's text on the recorded clipboard. An
// ssh host's cache and Download are test/app/mac-files.test.ts'.

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Store } from '../../src/app/store';
import type { Recorded } from '../../src/main/platform';
import type { XtermTerminal } from '../../src/shims/page';
import { launchApp, printLogsOnFailure, type TestApp } from './app';
import { png, tinyPDF } from './files';
import { until } from './throwaway-zellij';

const MAC = randomUUID().toUpperCase();
interface TesseraTest { store: Store; recorded: Recorded }
let t: TestApp | undefined;
printLogsOnFailure(() => t);
let page: Page;
let proj = '';

const a = (): TestApp => { if (t === undefined) throw new Error('not launched'); return t; };
const pasteboard = () => `zm-test-${String(a().port)}`;
const dispatch = (i: Parameters<Store['dispatch']>[0]) =>
  a().app.evaluate((_e, i) => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.dispatch(i), i);
const recorded = () => a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.recorded);

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  test.setTimeout(120_000);
  t = await launchApp({ state: JSON.stringify({ hosts: [{ id: MAC, name: 'This Mac', kind: 'local' }], folders: {} }) });
  proj = join(t.home, 'proj');
  mkdirSync(join(proj, 'sub/deeper'), { recursive: true });
  writeFileSync(join(proj, 'notes.txt'), Array.from({ length: 60 }, (_, i) => `line ${String(i + 1)}`).join('\n'));
  writeFileSync(join(proj, 'pic.png'), png);
  execFileSync('/usr/bin/sips', ['-z', '1500', '2000', join(proj, 'pic.png'), '--out', join(proj, 'big.png')], { stdio: 'ignore' });
  writeFileSync(join(proj, 'doc.pdf'), tinyPDF());
  writeFileSync(join(proj, 'sub/x.txt'), 'x');
  writeFileSync(join(proj, '.env'), 'KEY=1\n');
  await until('This Mac ready', () => a().app.evaluate(() =>
    (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.hosts[0]?.state.kind === 'ready'), 60_000);
  await dispatch({ kind: 'newSession', host: MAC, folder: '~/proj' });
  const base = `http://127.0.0.1:${String(a().port)}/`;
  await until("the session's page", () => a().app.windows().some((p) => p.url().startsWith(base)), 30_000);
  const found = a().app.windows().find((p) => p.url().startsWith(base));
  if (found === undefined) throw new Error('no page');
  page = found;
  await until("the client's terminal", () => page.evaluate(() => (window as unknown as { term?: XtermTerminal }).term?.__zmHooked === true), 30_000);
  await until('a prompt', () => page.evaluate(() => {
    const term = (window as unknown as { term: XtermTerminal }).term;
    return (term.buffer.active.getLine(term.buffer.active.cursorY)?.translateToString(true) ?? '').trim() !== '';
  }), 20_000);
});
test.afterAll(async () => {
  if (t === undefined) return;
  execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', `ObjC.import('AppKit'); $.NSPasteboard.pasteboardWithName(${JSON.stringify(pasteboard())}).releaseGlobally; 'ok'`]);
  await t.close();
});

/** What the app answers the page's zmpreview, as the page asks it. */
const ask = (body: unknown) => page.evaluate((b) =>
  (window as unknown as { webkit: { messageHandlers: { zmpreview: { postMessage(b: unknown): Promise<unknown> } } } }).webkit.messageHandlers.zmpreview.postMessage(b), body);

test('the app answers each kind of path from the terminal\'s own host', async () => {
  test.setTimeout(60_000);
  const p = (name: string) => join(proj, name);
  expect(await ask({ path: p('notes.txt'), dir: false, line: 42 })).toEqual({
    kind: 'text', display: '~/proj/notes.txt', first: 38, mark: 42, lines: Array.from({ length: 14 }, (_, i) => `line ${String(38 + i)}`),
  });
  expect(await ask({ path: p('sub'), dir: true, line: 0 })).toEqual({
    kind: 'folder', display: '~/proj/sub', more: 0, entries: [{ name: 'deeper', dir: true }, { name: 'x.txt', dir: false }],
  });
  expect(await ask({ path: p('.env'), dir: false, line: 0 })).toEqual({
    kind: 'note', display: '~/proj/.env', text: 'Not previewed, as it may hold secrets. Click to open it.',
  });
  expect(await ask({ path: 'notes.txt', dir: false, line: 0 })).toBeNull();
  const pic = await ask({ path: p('pic.png'), dir: false, line: 0 }) as { kind: string; caption: string; src: string };
  expect([pic.kind, pic.caption]).toEqual(['image', `2×3 · ${String(statSync(p('pic.png')).size)} bytes`]);
  const pdf = await ask({ path: p('doc.pdf'), dir: false, line: 0 }) as { kind: string; caption: string; src: string };
  expect([pdf.kind, pdf.caption]).toEqual(['image', `PDF, 1 page · ${String(statSync(p('doc.pdf')).size)} bytes`]);
  const big = await ask({ path: p('big.png'), dir: false, line: 0 }) as { caption: string; src: string };
  expect(big.caption).toMatch(/^2000×1500 · /);
  // The pictures load in zellij's page as the card shows them, at most 720 pixels as in 0.2,
  // and a small one isn't made bigger.
  const size = (src: string) => page.evaluate((s) => new Promise<number[]>((resolve) => {
    const img = new Image();
    img.onload = () => { resolve([img.naturalWidth, img.naturalHeight]); };
    img.onerror = () => { resolve([0, 0]); };
    img.src = s;
  }), src);
  expect(await size(pic.src)).toEqual([2, 3]);
  expect(await size(big.src)).toEqual([720, 540]);
  const [pw, ph] = await size(pdf.src);
  expect(pw).toBeGreaterThan(0);
  expect(Math.max(pw ?? 0, ph ?? 0)).toBeLessThanOrEqual(720);
  const bad = join(proj, 'bad.png');
  writeFileSync(bad, 'not a picture');
  expect(await ask({ path: bad, dir: false, line: 0 })).toEqual({ kind: 'note', display: '~/proj/bad.png', text: "Can't show this image (13 bytes)." });
});

/**
 * Where on the page the row that is `word` alone (the command's output, not the line typed,
 * which `clear` then takes away) has it: its middle.
 */
const spot = (word: string) => page.evaluate((w) => {
  const term = (window as unknown as { term: XtermTerminal & { element?: HTMLElement } }).term;
  const screen = term.element?.querySelector('.xterm-screen')?.getBoundingClientRect();
  if (screen === undefined) return null;
  for (let y = term.rows - 1; y >= 0; y--) {
    const text = term.buffer.active.getLine(term.buffer.active.viewportY + y)?.translateToString(true) ?? '';
    if (text.trim() !== w) continue;
    const x = text.indexOf(w);
    const cw = screen.width / term.cols, ch = screen.height / term.rows;
    return { x: screen.left + (x + w.length / 2) * cw, y: screen.top + (y + 0.5) * ch };
  }
  return null;
}, word);

/** The card on the page: its text, and its picture's size once loaded. */
const card = () => page.evaluate(() => {
  const c = [...document.querySelectorAll<HTMLElement>('body > div')].find((d) => d.style.zIndex === '60');
  const img = c?.querySelector('img');
  return c === undefined ? null : { text: c.innerText, picture: img ? img.naturalWidth : null };
});

async function rest(word: string): Promise<void> {
  await page.mouse.move(2, 2);
  await until('the card gone', async () => (await card()) === null, 5000);
  await page.keyboard.type(`clear; printf '%s\\n' ${word}`);
  await page.keyboard.press('Enter');
  let at: { x: number; y: number } | null = null;
  await until(`${word} on screen`, async () => { at = await spot(word); return at !== null; }, 10_000);
  const { x, y } = at as unknown as { x: number; y: number };
  await page.mouse.move(x - 2, y);
  await page.mouse.move(x, y);
}

test('resting the pointer on a path shows its card: lines around the line named, a picture', async () => {
  test.setTimeout(60_000);
  await rest('notes.txt:42');
  await until('the text card', async () => (await card())?.text.includes('line 42') === true, 10_000);
  const text = (await card())?.text ?? '';
  // The pane's folder comes back resolved (/private/tmp), so the test's HOME under /tmp isn't shortened to ~.
  expect(text).toContain('/proj/notes.txt:42');
  expect(text).toContain('line 38');
  expect(text).not.toContain('line 37');
  await rest('pic.png');
  await until('the picture card', async () => ((await card())?.picture ?? 0) > 0, 10_000);
  expect((await card())?.text).toContain('2×3');
  await page.mouse.move(2, 2);
});

/** What the test's pasteboard holds: its file URLs' paths, its text, and whether a picture is there. */
const held = () => JSON.parse(execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', `ObjC.import('AppKit');
  const pb = $.NSPasteboard.pasteboardWithName(${JSON.stringify(pasteboard())});
  const urls = pb.readObjectsForClassesOptions($([$.NSURL]), $({ NSPasteboardURLReadingFileURLsOnlyKey: true }));
  const files = [];
  if (urls && !urls.isNil()) for (let i = 0; i < urls.count; i++) files.push(ObjC.unwrap(urls.objectAtIndex(i).path));
  const s = pb.stringForType('public.utf8-plain-text');
  JSON.stringify({ files, text: s.isNil() ? null : ObjC.unwrap(s), types: ObjC.deepUnwrap(pb.types) || [] })`], { encoding: 'utf8' })) as { files: string[]; text: string | null; types: string[] };

test('Copy “name” puts the file on the pasteboard as Finder does; Open on This Mac and Show in Finder', async () => {
  const f = (path: string, isDirectory = false) => ({ host: MAC, path, line: null, isDirectory, session: null });
  const real = (p: string) => p.replace(/^\/private/, '').replace(/\/$/, '');
  await dispatch({ kind: 'file', action: 'copyItem', file: f(join(proj, 'pic.png')) });
  await until('the file copied', () => held().files.length === 1, 5000);
  const h = held();
  expect([h.files.map(real), h.text]).toEqual([[real(join(proj, 'pic.png'))], 'pic.png']);
  expect(h.types).toEqual(expect.arrayContaining(['public.png', 'public.tiff']));
  await dispatch({ kind: 'file', action: 'copyItem', file: f(join(proj, 'sub'), true) });
  await until('the folder copied', () => held().text === 'sub', 5000);
  expect(held().files.map(real)).toEqual([real(join(proj, 'sub'))]);
  await dispatch({ kind: 'file', action: 'openOnMac', file: f(join(proj, 'notes.txt')) });
  await dispatch({ kind: 'file', action: 'reveal', file: f(join(proj, 'notes.txt')) });
  await until('opened and shown', async () => (await recorded()).revealed.length === 1, 5000);
  const r = await recorded();
  expect([r.opened, r.revealed, r.clipboard]).toEqual([[join(proj, 'notes.txt')], [join(proj, 'notes.txt')], []]);
});

test('Copy as Plain Text puts a file\'s text on the clipboard, and says why not for a picture', async () => {
  const f = (path: string) => ({ host: MAC, path, line: null, isDirectory: false, session: null });
  const alert = () => a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.snapshot().alert);
  await dispatch({ kind: 'file', action: 'copyText', file: f(join(proj, 'notes.txt')) });
  await until('copied', async () => (await recorded()).clipboard.length === 1, 5000);
  expect((await recorded()).clipboard[0]).toBe(Array.from({ length: 60 }, (_, i) => `line ${String(i + 1)}`).join('\n'));
  await dispatch({ kind: 'file', action: 'copyText', file: f(join(proj, 'pic.png')) });
  await until('said', async () => (await alert()) !== null, 5000);
  expect(await alert()).toBe("“pic.png” isn't text, so it can't be copied as text.");
  await dispatch({ kind: 'dismissAlert' });
  expect((await recorded()).clipboard).toHaveLength(1);
});
