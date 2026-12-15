// The terminal views on This Mac, in the test profile: the host connects, a new session's
// terminal loads at the terminal's place, takes typing, paste and a drop from Finder (files
// into the shell's folder), hides when the detail shows something else, and goes when the
// session is quit. The pasteboard is the test profile's own (`zm-test-<port>`), never the
// person's clipboard.

import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Store } from '../../src/app/store';
import { localEnvironment } from '../../src/core/environment';
import { testProfile } from '../../src/core/profile';
import type { TerminalPool } from '../../src/main/terminals';
import type { ViewerView } from '../../src/main/viewer';
import type { AppWindow } from '../../src/main/window';
import type { XtermTerminal } from '../../src/shims/page';
import { launchApp, printLogsOnFailure, type TestApp } from './app';
import { until } from './throwaway-zellij';

const MAC = randomUUID().toUpperCase();
interface TesseraTest { store: Store; terminals: TerminalPool; window: AppWindow; viewer: ViewerView }
let t: TestApp | undefined;
printLogsOnFailure(() => t);
let page: Page;
let name = '';

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  t = await launchApp({ state: JSON.stringify({ hosts: [{ id: MAC, name: 'This Mac', kind: 'local' }], folders: {} }) });
  mkdirSync(join(t.home, 'proj'));
});
test.afterAll(async () => {
  if (t === undefined) return;
  put('pb.releaseGlobally');
  await t.close();
});

/** The app, launched. */
const a = (): TestApp => { if (t === undefined) throw new Error('not launched'); return t; };
const pasteboard = () => `zm-test-${String(a().port)}`;
function put(script: string): void {
  execFileSync('/usr/bin/osascript', ['-l', 'JavaScript', '-e', `ObjC.import('AppKit');
    const pb = $.NSPasteboard.pasteboardWithName(${JSON.stringify(pasteboard())}); pb.clearContents; ${script}; 'ok'`]);
}

const dispatch = (i: Parameters<Store['dispatch']>[0]) =>
  a().app.evaluate((_e, i) => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.dispatch(i), i);

/** The terminal views (not the viewer's, a conversation's, the overlay's or the corner's): their page's address, bounds and whether shown, and where the terminal goes. */
const views = () => a().app.evaluate(() => {
  const tt = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest;
  const list = tt.window.win.contentView.children.flatMap((c) => ('webContents' in c ? [c as Electron.WebContentsView] : []))
    .filter((v) => v !== tt.viewer.view)
    .map((v) => ({ url: v.webContents.getURL(), bounds: v.getBounds(), visible: v.getVisible() }))
    .filter((v) => !v.url.includes('index.html#') && !v.url.endsWith('/conversation.html'));
  return { list, terminal: tt.window.layout().terminal };
});

const screen = () => page.evaluate(() => {
  const t = (window as unknown as { term: XtermTerminal }).term;
  const rows: string[] = [];
  for (let y = 0; y < t.rows; y++) rows.push(t.buffer.active.getLine(t.buffer.active.viewportY + y)?.translateToString(true) ?? '');
  return rows.join('\n');
});
/**
 * The screen's rows run together, each its full width. zellij wraps a long line itself (xterm
 * never marks it wrapped), and a CI runner's long host name in the prompt can split a path
 * typed after it across two rows.
 */
const screenRun = () => page.evaluate(() => {
  const t = (window as unknown as { term: XtermTerminal }).term;
  let text = '';
  for (let y = 0; y < t.rows; y++) text += t.buffer.active.getLine(t.buffer.active.viewportY + y)?.translateToString(false) ?? '';
  return text;
});

test('This Mac connects; a new session loads in a view at the terminal\'s place and takes typing', async () => {
  test.setTimeout(120_000);
  await until('This Mac ready', () => a().app.evaluate(() =>
    (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.hosts[0]?.state.kind === 'ready'), 60_000);
  await dispatch({ kind: 'newSession', host: MAC, folder: '~/proj' });
  name = await a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.selected?.name ?? '');
  expect(name).not.toBe('');
  const base = `http://127.0.0.1:${String(a().port)}/`;
  await until('the session\'s page', () => a().app.windows().some((p) => p.url().startsWith(base)), 30_000);
  const found = a().app.windows().find((p) => p.url().startsWith(base));
  if (found === undefined) throw new Error('no page');
  page = found;
  await until('the client\'s terminal', () => page.evaluate(() => (window as unknown as { term?: XtermTerminal }).term?.__zmHooked === true), 30_000);
  await until('the view shown', async () => (await views()).list.some((v) => v.visible));
  const v = await views();
  expect(v.list).toHaveLength(1);
  expect(v.list[0]?.bounds).toEqual(v.terminal);
  await until('a prompt', async () => (await screen()).trim() !== '', 20_000);
  await page.keyboard.type('echo zm-$((6*7))');
  await page.keyboard.press('Enter');
  await until('the command ran', async () => (await screen()).includes('zm-42'), 20_000);
});

const pasteFromClipboard = (mode: 'smart' | 'asPaths') =>
  a().app.evaluate((_e, mode) => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.terminals.pasteFromClipboard(mode), mode);
const transfers = () => a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.snapshot().transfers
  .map((x) => ({ id: x.id, title: x.title, detail: x.detail, state: x.state })));

test('⌘V pastes text from the pasteboard, and files at a shell into its folder, shown in the corner; Paste as Paths types their own', async () => {
  put("pb.setStringForType($('zm-pasted-text'), 'public.utf8-plain-text')");
  await pasteFromClipboard('smart');
  await until('the text', async () => (await screen()).includes('zm-pasted-text'));
  await page.keyboard.press('Control+U');
  const file = join(a().home, 'drop', 'a b.txt');
  mkdirSync(join(a().home, 'drop'), { recursive: true });
  writeFileSync(file, 'x');
  put(`pb.writeObjects($([$.NSURL.fileURLWithPath(${JSON.stringify(file)})]))`);
  await pasteFromClipboard('smart');
  await until('the name', async () => (await screenRun()).includes('a\\ b.txt'));
  await page.keyboard.press('Control+U');
  expect(existsSync(join(a().home, 'proj', 'a b.txt'))).toBe(true);
  // The pane's folder is /private/tmp's, HOME /tmp's, so it isn't shown as ~/proj here.
  const pasted = await transfers();
  expect(pasted).toEqual([{ id: expect.any(String) as unknown, title: expect.stringMatching(/^Pasted “a b\.txt” into .*\/proj$/) as unknown, detail: 'a b.txt', state: 'finished' }]);
  // As paths: This Mac's own file (a temporary copy's path wouldn't end in drop/), and no
  // transfer begun. The finished one may have gone by now (6 s), so it is left out.
  await pasteFromClipboard('asPaths');
  await until('the path', async () => (await screenRun()).includes('drop/a\\ b.txt'));
  await page.keyboard.press('Control+U');
  expect((await transfers()).filter((x) => x.id !== pasted[0]?.id)).toEqual([]);
});

test('files dropped on the terminal are pasted the same way', async () => {
  const file = join(a().home, 'drop', 'dropped.txt');
  writeFileSync(file, 'y');
  const cdp = await page.context().newCDPSession(page);
  const data = { items: [], files: [file], dragOperationsMask: 1 };
  for (const type of ['dragEnter', 'dragOver', 'drop'] as const) await cdp.send('Input.dispatchDragEvent', { type, x: 200, y: 150, data });
  await until('the dropped name', async () => (await screen()).includes('dropped.txt'));
  await page.keyboard.press('Control+U');
  expect(existsSync(join(a().home, 'proj', 'dropped.txt'))).toBe(true);
  await cdp.detach();
});

test('the view hides while the detail shows something else, and comes back as it was', async () => {
  await dispatch({ kind: 'select', ref: null });
  await until('hidden', async () => (await views()).list.every((v) => !v.visible));
  const origin = await page.evaluate(() => performance.timeOrigin);
  await dispatch({ kind: 'select', ref: { host: MAC, name } });
  await until('shown', async () => (await views()).list.some((v) => v.visible));
  // The same page, still connected: not loaded again.
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(origin);
});

test('keys main takes: ⌘= is a size step, ⌘ held alone shows the hints', async () => {
  const send = (input: Electron.KeyboardInputEvent) => a().app.evaluate((_e, input) => {
    const tt = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest;
    const wc = tt.window.win.contentView.children.flatMap((c) => ('webContents' in c ? [(c as Electron.WebContentsView).webContents] : []))[0];
    wc?.sendInputEvent(input);
  }, input);
  const snap = () => a().app.evaluate(() => {
    const s = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.snapshot();
    return { font: s.settings.fontDelta, hints: s.hints };
  });
  await send({ type: 'keyDown', keyCode: '=', modifiers: ['meta'] });
  await until('a size step', async () => (await snap()).font === 1);
  // The window losing focus to another app within the 450 ms cancels the hints, as it should
  // (the Mac is in use while the tests run): ⌘ is pressed again then.
  for (let i = 0; i < 3 && !(await snap()).hints; i++) {
    await send({ type: 'keyDown', keyCode: 'Meta', modifiers: ['meta'] });
    await until('the hints', async () => (await snap()).hints, 2000).catch(() => send({ type: 'keyUp', keyCode: 'Meta' }));
  }
  expect((await snap()).hints).toBe(true);
  await send({ type: 'keyUp', keyCode: 'Meta' });
  await until('no hints', async () => !(await snap()).hints);
});

/** zellij's own view of the session: its panes, and the tab (from 1) and pane its terminal is at. */
const z = (args: string[]): string => {
  const env = { ...localEnvironment(process.env, a().home, testProfile(a().root, a().port).zellijSocketDir ?? undefined), HOME: a().home };
  return spawnSync('zellij', ['--session', name, 'action', ...args], { env, encoding: 'utf8', timeout: 20_000 }).stdout;
};
const panes = () => (JSON.parse(z(['list-panes', '--json', '--all'])) as { id: number; tab_position: number; is_plugin: boolean }[]).filter((p) => !p.is_plugin);
const where = () => {
  const at = z(['list-clients']).split('\n').slice(1).map((l) => l.trim().split(/\s+/)[1] ?? '').filter((c) => c !== '');
  const p = panes().find((x) => at.length > 0 && at.every((c) => c === `terminal_${String(x.id)}`));
  return p === undefined ? null : { tab: p.tab_position + 1, pane: p.id };
};
const reaches = (what: string, ok: (w: { tab: number; pane: number }) => boolean) =>
  until(what, () => { const w = where(); return w !== null && ok(w); }, 15_000);
let first: number | undefined;

test("the terminal's moves on ⌘ keys: a shell tab, tabs by key and by place (⌃1), a split, a pane by an arrow", async () => {
  const send = (input: Electron.KeyboardInputEvent) => a().app.evaluate((_e, input) => {
    const tt = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest;
    const wc = tt.window.win.contentView.children.flatMap((c) => ('webContents' in c ? [(c as Electron.WebContentsView).webContents] : []))[0];
    wc?.sendInputEvent(input);
  }, input);

  await reaches('the first tab', (w) => w.tab === 1);
  first = where()?.pane;
  await send({ type: 'keyDown', keyCode: 'T', modifiers: ['meta', 'alt'] });
  await reaches('a new tab, shown', (w) => w.tab === 2);
  await send({ type: 'keyDown', keyCode: '[', modifiers: ['meta', 'shift'] });
  await reaches('the previous tab', (w) => w.tab === 1);
  await send({ type: 'keyDown', keyCode: ']', modifiers: ['meta', 'shift'] });
  await reaches('the next tab', (w) => w.tab === 2);
  await send({ type: 'keyDown', keyCode: '1', modifiers: ['control'] });
  await reaches('the first tab by its place', (w) => w.tab === 1 && w.pane === first);
  await send({ type: 'keyDown', keyCode: 'D', modifiers: ['meta'] });
  await reaches('a pane to the right, focused', (w) => w.tab === 1 && w.pane !== first);
  expect(panes().filter((p) => p.tab_position === 0)).toHaveLength(2);
  await send({ type: 'keyDown', keyCode: 'Left', modifiers: ['meta', 'control'] });
  await reaches('the pane to the left', (w) => w.pane === first);
  // A key held down doesn't make a pane per repeat.
  await send({ type: 'keyDown', keyCode: 'D', modifiers: ['meta', 'isautorepeat'] });
  await new Promise((r) => setTimeout(r, 1500));
  expect(panes().filter((p) => p.tab_position === 0)).toHaveLength(2);
  expect((await a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.snapshot().alert))).toBeNull();
});

test('⌃Space and one key, as in tmux, then back to locked; ⌃Space twice reaches the program', async () => {
  // From the ⌘ test: tab 1 has two panes, the first focused, and there is a second tab.
  await reaches('the first pane', (w) => w.tab === 1 && w.pane === first);
  await page.keyboard.type('stty echoctl; cat');
  await page.keyboard.press('Enter');
  await page.keyboard.press('Control+Space');
  await page.keyboard.press('Control+Space');
  await until('⌃Space twice reaches cat as itself', async () => (await screen()).includes('^@'), 10_000);
  await page.keyboard.press('Control+Space');
  await page.keyboard.press('c');
  await reaches('a third tab, shown', (w) => w.tab === 3);
  await page.keyboard.press('Control+Space');
  await page.keyboard.press('p');
  await reaches('the tab before it', (w) => w.tab === 2);
  await page.keyboard.press('Control+Space');
  await page.keyboard.press('1');
  await reaches('the first tab by its place', (w) => w.tab === 1 && w.pane === first);
  // Locked again: ⌃P (zellij's pane mode when unlocked) reaches cat.
  await page.keyboard.press('Control+P');
  await until('⌃P reaches cat', async () => (await screen()).includes('^@^P'), 10_000);
  // A key the prefix doesn't know leaves it and goes nowhere: q, A, and x (which closes the
  // pane in zellij's own tmux mode) reach neither zellij nor cat.
  for (const k of ['q', 'Shift+A', 'x']) {
    await page.keyboard.press('Control+Space');
    await page.keyboard.press(k);
  }
  await page.keyboard.press('Control+P');
  await until('locked after them', async () => (await screen()).includes('^@^P^P'), 10_000);
  expect(await screen()).not.toMatch(/\^P[qAx]/);
  expect(panes().filter((p) => p.tab_position === 0)).toHaveLength(2);
  // A Ctrl key it doesn't know waits for esc: zellij has no catch-all for chords.
  await page.keyboard.press('Control+Space');
  await page.keyboard.press('Control+P');
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+P');
  await until('locked after esc', async () => (await screen()).includes('^@^P^P^P'), 10_000);
  expect(await screen()).not.toContain('^P^P^P^P');
  await page.keyboard.press('Control+Space');
  await page.keyboard.press('Shift+Digit5');
  await until('a third pane in the first tab', () => panes().filter((p) => p.tab_position === 0).length === 3, 15_000);
  await reaches('the new pane, focused', (w) => w.tab === 1 && w.pane !== first);
  await page.keyboard.type('exit');
  await page.keyboard.press('Enter');
  await until('the pane closed', () => panes().filter((p) => p.tab_position === 0).length === 2, 15_000);
  await page.keyboard.press('Control+Space');
  await page.keyboard.press('h');
  await reaches('back at cat, the pane on the left', (w) => w.pane === first);
  await page.keyboard.press('Control+C');
});

test("Day and Night: the app's pages, the terminal's own colours and zellij's theme follow; the setting is kept", async () => {
  /** What each part draws now: Electron's source, the window's page, xterm's theme and zellij's first cell. */
  const looks = async () => ({
    source: await a().app.evaluate(({ nativeTheme }) => nativeTheme.themeSource),
    window: await a().page.evaluate(() => getComputedStyle(document.body).backgroundColor),
    terminal: await page.evaluate(() => {
      const t = (window as unknown as { term: XtermTerminal }).term;
      // The first row is zellij's tab bar, which zellij paints in its theme's colours.
      const cell = t.buffer.active.getLine(t.buffer.active.viewportY)?.getCell(0) as unknown as { isBgRGB(): boolean; getBgColor(): number } | undefined;
      return { theme: t.options.theme?.background, cell: cell?.isBgRGB() === true ? cell.getBgColor() : null, page: getComputedStyle(document.body).backgroundColor };
    }),
  });
  // The settings are written a moment after a change (FileSettings), so they are waited for.
  const settings = () => {
    const f = join(a().root, 'support/data-v1/settings.json');
    return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) as Record<string, unknown> : {};
  };
  const night = { source: 'dark', window: 'rgb(40, 42, 54)', terminal: { theme: '#282a36', cell: 0x282a36, page: 'rgb(40, 42, 54)' } };
  const day = { source: 'light', window: 'rgb(255, 251, 235)', terminal: { theme: '#fffbeb', cell: 0xfffbeb, page: 'rgb(255, 251, 235)' } };
  for (const [value, look] of [['night', night], ['day', day], ['night', night]] as const) {
    await dispatch({ kind: 'appearance', value });
    let now: Awaited<ReturnType<typeof looks>> | undefined;
    await until(`${value}: ${JSON.stringify(look)}`, async () => { now = await looks(); return JSON.stringify(now) === JSON.stringify(look); }, 20_000)
      .catch((e: unknown) => { throw new Error(`${String(e)}; drawn: ${JSON.stringify(now)}`); });
    await expect.poll(() => settings().Appearance).toBe(value);
  }
});

test('quitting the session lets its view go', async () => {
  await dispatch({ kind: 'quit', ref: { host: MAC, name } });
  await until('no view', async () => (await views()).list.length === 0);
  expect(page.isClosed()).toBe(true);
});
