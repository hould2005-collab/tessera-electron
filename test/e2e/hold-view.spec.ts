// A hold session in the app's own terminal page (M7 step 5, commit 4), on This Mac in the test
// profile with `TESSERA_HOLDER=hold`: the page draws a stand-in program's output and takes
// typing; the app quits and starts again, and the screen comes back with the same text, cursor
// and colours; the window's size becomes the program's; and the program's end is shown, seen,
// and let go with Return. Nothing is pasted: no pasteboard is touched.

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Terminal } from '@xterm/xterm';
import type { Store } from '../../src/app/store';
import type { KittyKeys, PaneView } from '../../src/core/pane-page';
import type { TerminalPool } from '../../src/main/terminals';
import type { ViewerView } from '../../src/main/viewer';
import type { AppWindow } from '../../src/main/window';
import { launchApp, printLogsOnFailure, type TestApp } from './app';
import { until } from './throwaway-zellij';

const MAC = randomUUID().toUpperCase();
interface TesseraTest { store: Store; terminals: TerminalPool; window: AppWindow; viewer: ViewerView }
interface PanesWindow { term?: Terminal; __panes?: { view: PaneView; kitty: KittyKeys; renderer: () => string } }
let t: TestApp | undefined;
printLogsOnFailure(() => t);
let page: Page;
let name = '';

const a = (): TestApp => { if (t === undefined) throw new Error('not launched'); return t; };
const holdBin = () => join(a().home, '.config/zellij-manager-test/bin/hold');
const holdDir = () => join(a().home, '.config/zellij-manager-test/hold');
/** What hold itself lists, asked apart from the app. */
const listed = (): { name: string; panes: { cols: number; rows: number }[] }[] => (existsSync(holdBin()) ? execFileSync(holdBin(), ['list', '-d', holdDir()], { encoding: 'utf8' }) : '')
  .split('\n').filter((l) => l !== '').map((l) => JSON.parse(l) as { name: string; panes: { cols: number; rows: number }[] });

// A program that draws like one: a cleared screen, colours and styles, the cursor put
// somewhere, then each line it reads said back. `ask` asks the terminal where the cursor is and
// says the answer; `keys` and `nokeys` ask for keys in kitty's form, and stop.
const standIn = `#!/bin/sh
printf '\\033[2J\\033[H\\033[1;32mstand-in ready\\033[0m\\r\\n\\033[38;5;208morange\\033[0m \\033[7minverse\\033[0m \\033[4;34munder\\033[0m\\r\\n'
printf '\\033[6;12H'
while IFS= read -r line; do
  case "$line" in
    size) printf 'size:%s\\n' "$(stty size)" ;;
    ask) stty -echo; printf '\\033[6n'; read -r at; stty echo; printf 'at:%s\\n' "$(printf '%s' "$at" | tr -d '\\033')" ;;
    keys) printf '\\033[>1u' ;;
    nokeys) printf '\\033[<u' ;;
    bye) exit 0 ;;
    *) printf 'got:%s\\n' "$(printf '%s' "$line" | tr -d '\\033')" ;;
  esac
done
`;

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  t = await launchApp({
    holder: 'hold',
    state: JSON.stringify({ hosts: [{ id: MAC, name: 'This Mac', kind: 'local' }], folders: {} }),
    prepareHome: (home) => {
      mkdirSync(join(home, 'proj'));
      // A prompt of the test's own, and no first-run questions from the shell.
      writeFileSync(join(home, '.zshrc'), "PS1='zm$ '\nunsetopt PROMPT_SP\n");
      writeFileSync(join(home, 'stand-in.sh'), standIn, { mode: 0o755 });
    },
  });
});
test.afterAll(async () => {
  if (t === undefined) return;
  // hold's servers outlive the app by design: whatever a failed case left is ended here.
  await t.close(() => { for (const s of listed()) execFileSync(holdBin(), ['kill', '-d', holdDir(), '-n', s.name]); });
});

/** The app's own word on This Mac and the session selected. */
const app = () => a().app.evaluate(() => {
  const tt = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest;
  const h = tt.store.hosts[0], selected = tt.store.selected?.name ?? '';
  return { host: h?.state.kind, hold: h?.holdState?.state, selected, status: h?.status(selected) };
});
const dispatch = (i: Parameters<Store['dispatch']>[0]) =>
  a().app.evaluate((_e, i) => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.dispatch(i), i);
const ready = async () => {
  await until('This Mac ready', async () => (await app()).host === 'ready', 60_000);
  await until('hold checked', async () => (await app()).hold === 'ready', 60_000);
};
/** The session's page: the app's own, not one of a web server's. */
const panesPage = async (): Promise<Page> => {
  await until('the panes page', () => a().app.windows().some((p) => p.url().endsWith('/panes.html')), 30_000);
  const found = a().app.windows().filter((p) => p.url().endsWith('/panes.html'));
  expect(found).toHaveLength(1);
  if (found[0] === undefined) throw new Error('no page');
  return found[0];
};
const state = () => page.evaluate(() => {
  const w = window as unknown as PanesWindow;
  const v = w.__panes?.view;
  return v === undefined || w.term === undefined ? null
    : { replaying: v.replaying, driver: v.driver, own: v.sizeIsOwn, strip: v.strip, renderer: w.__panes?.renderer(), cols: w.term.cols, rows: w.term.rows };
});
const live = () => until('the pane live', async () => (await state())?.own === true, 30_000);
const text = () => page.evaluate(() => {
  const t = (window as unknown as PanesWindow).term;
  if (t === undefined) return '';
  const rows: string[] = [];
  for (let y = 0; y < t.rows; y++) rows.push(t.buffer.active.getLine(t.buffer.active.baseY + y)?.translateToString(true) ?? '');
  return rows.join('\n');
});
/** What the terminal shows: its size, cursor, each row's text, and each row's colours and styles as runs. */
const picture = () => page.evaluate(() => {
  const t = (window as unknown as PanesWindow).term;
  if (t === undefined) return null;
  const b = t.buffer.active;
  const cell = b.getNullCell();
  const lines: string[] = [], looks: string[] = [];
  for (let y = 0; y < t.rows; y++) {
    const line = b.getLine(b.baseY + y);
    lines.push(line?.translateToString(true) ?? '');
    let runs = '', last = '', n = 0;
    for (let x = 0; line !== undefined && x < t.cols; x++) {
      line.getCell(x, cell);
      const k = `${String(cell.getFgColorMode())}:${String(cell.getFgColor())}/${String(cell.getBgColorMode())}:${String(cell.getBgColor())}/${String(cell.isBold())}${String(cell.isInverse())}${String(cell.isUnderline())}`;
      if (k === last) n += 1;
      else { if (n > 0) runs += `${last}*${String(n)} `; last = k; n = 1; }
    }
    looks.push(n > 0 ? `${runs}${last}*${String(n)}` : runs);
  }
  return { cols: t.cols, rows: t.rows, cursor: [b.cursorX, b.cursorY], lines, looks };
});
const type = async (line: string) => {
  await page.keyboard.type(line);
  await page.keyboard.press('Enter');
};
const views = () => a().app.evaluate(() => {
  const tt = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest;
  const list = tt.window.win.contentView.children.flatMap((c) => ('webContents' in c ? [c as Electron.WebContentsView] : []))
    .map((v) => ({ url: v.webContents.getURL(), bounds: v.getBounds(), visible: v.getVisible() }))
    .filter((v) => v.url.endsWith('/panes.html'));
  return { list, terminal: tt.window.layout().terminal };
});

let before: Awaited<ReturnType<typeof picture>> = null;

test("a new session is hold's, and the app's own page shows it at the terminal's place", async () => {
  test.setTimeout(120_000);
  await ready();
  await dispatch({ kind: 'newSession', host: MAC, folder: '~/proj' });
  name = (await app()).selected;
  expect(name).not.toBe('');
  expect(listed().map((s) => s.name)).toEqual([name]);
  page = await panesPage();
  await live();
  await until('the view shown', async () => (await views()).list.some((v) => v.visible));
  const v = await views();
  expect(v.list).toHaveLength(1);
  expect(v.list[0]?.bounds).toEqual(v.terminal);
  // Nothing of zellij's is in it.
  expect(await page.evaluate(() => 'webkit' in window)).toBe(false);
  await until('a prompt', async () => (await text()).includes('zm$'), 20_000);
  expect((await state())?.renderer).toMatch(/^(webgl|dom)$/);
  // The pane has the page's size, and never had a smaller one: the page waited to be laid out.
  const s = await state();
  expect(listed()[0]?.panes[0]).toMatchObject({ cols: s?.cols, rows: s?.rows });
  expect(await text()).not.toMatch(/zm\$[\s\S]*zm\$/);
});

test("it draws a program's output, and what is typed reaches the program", async () => {
  await type('sh ~/stand-in.sh');
  await until('the stand-in drew', async () => (await text()).includes('stand-in ready'), 20_000);
  await type('hello');
  await until('the stand-in read it', async () => (await text()).includes('got:hello'), 20_000);
  // Its colours are in the cells, not only its text.
  const p = await picture();
  expect(p?.lines[0]).toBe('stand-in ready');
  expect(p?.lines[1]).toBe('orange inverse under');
  expect(new Set(p?.looks.slice(0, 2)).size).toBe(2);
  expect(p?.looks[1]?.split(' ').length).toBeGreaterThan(4);
});

test("the terminal answers what the program asks, live; keys go in the form the program asked for", async () => {
  // The answer has no line end: Return ends the program's read.
  await type('ask');
  await page.waitForTimeout(300);
  await page.keyboard.press('Enter');
  await until('the answer said', async () => /at:\[\d+;\d+R/.test(await text()), 20_000);
  // Asked for nothing, Shift+Return is Return.
  await page.keyboard.type('plain');
  await page.keyboard.press('Shift+Enter');
  await until('a plain Return', async () => (await text()).includes('got:plain'), 20_000);
  // Asked for kitty's form, it says which key it was (the tty shows the escape as ^[).
  await type('keys');
  await until('the flags kept', () => page.evaluate(() => (window as unknown as PanesWindow).__panes?.kitty.disambiguates(false) === true), 10_000);
  await page.keyboard.press('Shift+Enter');
  await until('Shift+Return as itself', async () => (await text()).includes('^[[13;2u'), 20_000);
  await page.keyboard.press('Enter');
  await type('nokeys');
  await until('the flags gone', () => page.evaluate(() => (window as unknown as PanesWindow).__panes?.kitty.disambiguates(false) === false), 10_000);
});

test('the app quits and starts again: the same text, cursor and colours', async () => {
  test.setTimeout(120_000);
  before = await picture();
  expect(before).not.toBeNull();
  const was = a();
  await was.quit();
  // The session ran on without the app.
  expect(listed().map((s) => s.name)).toEqual([name]);
  t = await launchApp({ again: was, holder: 'hold' });
  await ready();
  // The session shown last is shown again.
  await until('the session selected', async () => (await app()).selected === name, 30_000);
  page = await panesPage();
  await live();
  await until('the replay drawn', async () => (await text()).includes('got:hello'), 20_000);
  expect(await picture()).toEqual(before);
  // And it is the same program, still reading. The replay held its question about the cursor:
  // an answer to it now would be in front of this line.
  await type('again');
  await until('the stand-in read it', async () => (await text()).includes('got:again'), 20_000);
});

test("the window made smaller: the terminal's size is the program's", async () => {
  const was = await state();
  await a().app.evaluate(() => {
    const w = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.window.win;
    const [width, height] = w.getContentSize();
    w.setContentSize((width ?? 1200) - 240, (height ?? 800) - 160);
  });
  await until('fewer columns and rows', async () => {
    const s = await state();
    return s !== null && was !== null && s.cols < was.cols && s.rows < was.rows;
  }, 20_000);
  const s = await state();
  const v = await views();
  expect(v.list[0]?.bounds).toEqual(v.terminal);
  await type('size');
  await until('the program saw it', async () => (await text()).includes(`size:${String(s?.rows)} ${String(s?.cols)}`), 20_000);
});

test('a paste too long to write at once is refused whole: a note over the terminal, which keeps its size', async () => {
  const was = await state();
  await page.evaluate(() => { (window as unknown as PanesWindow).term?.paste('x'.repeat((768 << 10) + 1)); });
  await until('the note', async () => (await state())?.strip === 'Too long to paste at once.', 10_000);
  // Over the terminal's foot, taking no room: a line that came and went would resize the program twice.
  expect(await page.evaluate(() => {
    const line = document.getElementById('strip');
    return line === null ? null : [getComputedStyle(line).position, line.hidden];
  })).toEqual(['absolute', false]);
  const now = await state();
  expect([now?.cols, now?.rows]).toEqual([was?.cols, was?.rows]);
  // Nothing of it reached the program, which reads on.
  await type('after-paste');
  await until('the stand-in read it', async () => (await text()).includes('got:after-paste'), 20_000);
  expect(await text()).not.toContain('xxxx');
  await until('the note gone', async () => (await state())?.strip === null, 15_000);
  expect(await page.locator('#strip').isVisible()).toBe(false);
});

test("a full reset in the output forgets what the program asked of the keyboard", async () => {
  await type('keys');
  await until('the flags kept', () => page.evaluate(() => (window as unknown as PanesWindow).__panes?.kitty.disambiguates(false) === true), 10_000);
  await page.evaluate(() => new Promise<void>((done) => { (window as unknown as PanesWindow).term?.write('\x1bc', done); }));
  expect(await page.evaluate(() => (window as unknown as PanesWindow).__panes?.kitty.disambiguates(false))).toBe(false);
  // hold's parser forgets them at the same place; the program is told too, to stay in step.
  await type('nokeys');
});

test('the program ends: its status is shown under its last output, hold lets the session go, and Return closes the view', async () => {
  await type('bye');
  await until('the shell again', async () => (await text()).trimEnd().endsWith('zm$'), 20_000);
  await type('echo last-words; exit 3');
  await until('the end said', async () => (await state())?.strip === 'Ended with status 3. Return closes it.', 20_000);
  expect(await text()).toContain('last-words');
  expect(await page.locator('#strip').isVisible()).toBe(true);
  // The line is under the terminal, not over its last rows: the terminal took the room left.
  await until('the terminal above the line', () => page.evaluate(() => {
    const screen = document.querySelector('.xterm-screen')?.getBoundingClientRect(), line = document.getElementById('strip')?.getBoundingClientRect();
    return screen !== undefined && line !== undefined && screen.bottom <= line.top + 1 && line.bottom <= window.innerHeight + 1;
  }), 10_000);
  // Shown, so seen: hold keeps nothing of it, and the row is no session any more.
  await until('hold let it go', () => listed().length === 0, 20_000);
  await until('the session closed', async () => (await app()).status === 'closed', 20_000);
  // The view stays, with the output, until the person has read it.
  expect((await views()).list.map((v) => v.visible)).toEqual([true]);
  expect(await text()).toContain('last-words');
  // The page goes on the key's way down: its way up has nowhere to go.
  await page.keyboard.press('Enter').catch(() => undefined);
  await until('the view gone', async () => (await views()).list.length === 0, 20_000);
  // What is left is the folder's row, to start a session in again.
  expect((await app()).status).toBe('closed');
  await expect(a().page.getByRole('button', { name: 'Start' })).toBeVisible();
});
