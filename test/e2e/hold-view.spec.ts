// A hold session in the app's own terminal page (M7 step 5, commit 4), on This Mac in the test
// profile with `TESSERA_HOLDER=hold`: the page draws a stand-in program's output and takes
// typing; the app quits and starts again, and the screen comes back with the same text, cursor
// and colours; the window's size becomes the program's; and the program's end is shown, seen,
// and let go with Return. Then (step 6, commit 4) a session's tabs and splits: the bar, panes
// side by side each the size of its cells, a click and a dragged line, the app quit and started
// again with the same tabs, and panes that end; and (commit 5) the keys: ⌃Space and one key,
// rename, scroll and resize; and (commit 6) paths and links on screen, Open File's list, and a
// file dropped. Nothing is pasted: no pasteboard is touched.

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Terminal } from '@xterm/xterm';
import type { Store } from '../../src/app/store';
import type { MenuEntry, MenuItem } from '../../src/core/menus';
import type { KittyKeys, PaneView } from '../../src/core/pane-page';
import type { PageLine } from '../../src/core/page-panes';
import type { TerminalMove } from '../../src/core/terminal-moves';
import { centredFrame, frameKey } from '../../src/core/window-frame';
import type { TerminalPool } from '../../src/main/terminals';
import type { ViewerView } from '../../src/main/viewer';
import type { AppWindow } from '../../src/main/window';
import { launchApp, printLogsOnFailure, type TestApp } from './app';
import { editBounds, sameCaret } from './edit-bounds';
import { until } from './throwaway-zellij';

const MAC = randomUUID().toUpperCase();
interface TesseraTest { store: Store; terminals: TerminalPool; window: AppWindow; viewer: ViewerView; recorded: { clipboard: string[]; external: string[] }; menus: { lastContext: MenuEntry[] | null } }
interface Shown { pane: number; x: number; y: number; cols: number; rows: number; termCols: number; termRows: number; focused: boolean }
interface PanesWindow {
  term?: Terminal;
  __panes?: {
    view: PaneView; kitty: KittyKeys; renderer: () => string;
    shown: () => Shown[]; tabs: () => { title: string; shown: boolean }[]; lines: () => PageLine[];
    area: () => { cols: number; rows: number } | null; cell: () => { w: number; h: number } | null; text: (pane: number) => string | null;
    sizes: () => { cols: number; rows: number }[]; mode: () => string | null;
  };
}
let t: TestApp | undefined;
printLogsOnFailure(() => t);
let page: Page;
let name = '';

const a = (): TestApp => { if (t === undefined) throw new Error('not launched'); return t; };
const holdBin = () => join(a().home, '.config/tessera-test/bin/hold');
const holdDir = () => join(a().home, '.config/tessera-test/hold');
/** What hold itself lists, asked apart from the app. */
const listed = (): { name: string; panes: { id: number; cols: number; rows: number; ended: boolean }[] }[] => (existsSync(holdBin()) ? execFileSync(holdBin(), ['list', '-d', holdDir()], { encoding: 'utf8' }) : '')
  .split('\n').filter((l) => l !== '').map((l) => JSON.parse(l) as { name: string; panes: { id: number; cols: number; rows: number; ended: boolean }[] });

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
    status) stty -echo; printf '\\033]7501;?\\033\\\\'; read -r st; stty echo; printf 'status:%s\\n' "$(printf '%s' "$st" | tr -d '\\033\\\\')" ;;
    statusbel) stty -echo; printf '\\033]7501;?\\007'; read -r st; stty echo; printf 'statusbel:%s\\n' "$(printf '%s' "$st" | tr '\\007\\033' '!E')" ;;
    keys) printf '\\033[>1u' ;;
    nokeys) printf '\\033[<u' ;;
    bye) exit 0 ;;
    *) printf 'got:%s\\n' "$(printf '%s' "$line" | tr -d '\\033')" ;;
  esac
done
`;

// An editor that says which file it has and a line of it, and ends with 0 on Return. The file's
// path is also left in a file: on a narrow pane its line wraps.
const editor = `#!/bin/sh
printf '%s' "$1" > "$HOME/editor-file"
printf 'editing %s\\n' "$1"
printf 'found: %s\\n' "$(grep -m1 word-for-the "$1")"
read -r _
`;

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  t = await launchApp({
    holder: 'hold',
    state: JSON.stringify({ hosts: [{ id: MAC, name: 'This Mac', kind: 'local' }], folders: {} }),
    prepareHome: (home) => {
      mkdirSync(join(home, 'proj'));
      // A prompt of the test's own, and no first-run questions from the shell.
      // Scroll mode's editor is the one the shell's rc file names, as most people set it.
      writeFileSync(join(home, '.zshrc'), "PS1='zm$ '\nunsetopt PROMPT_SP\nexport VISUAL=\"$HOME/editor.sh\"\n");
      writeFileSync(join(home, 'stand-in.sh'), standIn, { mode: 0o755 });
      writeFileSync(join(home, 'editor.sh'), editor, { mode: 0o755 });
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
/** A pane's line: notes over its foot, its end under it. */
const paneStrip = '.pane .strip';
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

/** Where the window is and what the terminal is drawn in: what tells why a picture's size differs. */
const geometry = async () => ({
  window: await a().app.evaluate(({ screen }) => {
    const w = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.window.win;
    const bounds = w.getBounds();
    return { content: w.getContentSize(), bounds, workArea: screen.getDisplayMatching(bounds).workArea };
  }),
  views: (await views()).list.map((v) => v.bounds),
  page: await page.evaluate(() => {
    const area = document.getElementById('area');
    const core = (window as unknown as { term?: { _core?: { _renderService?: { dimensions?: { css?: { cell?: { width: number; height: number } } } } } } }).term?._core;
    return { area: [area?.clientWidth, area?.clientHeight], cell: core?._renderService?.dimensions?.css?.cell, dpr: window.devicePixelRatio };
  }),
});
/** The window's frame as the app kept it in its settings, if it did. */
const savedFrame = (root: string): unknown => {
  const f = join(root, 'support/data-v1/settings.json');
  return existsSync(f) ? (JSON.parse(readFileSync(f, 'utf8')) as Record<string, unknown>)[frameKey] : undefined;
};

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
  // One size said: the bar's line is kept before the layout comes, so it takes none from it.
  expect(await page.evaluate(() => (window as unknown as PanesWindow).__panes?.sizes())).toEqual([{ cols: s?.cols, rows: s?.rows }]);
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
  // OSC 7501's question, which xterm.js doesn't know: answered as zellij answers it (M7 step 7).
  await type('status');
  await page.waitForTimeout(300);
  await page.keyboard.press('Enter');
  await until('the states said', async () => (await text()).includes('status:]7501;?:states=idle,working'), 20_000);
  // Asked with BEL, the answer ends with BEL: no ESC in it.
  await type('statusbel');
  await page.waitForTimeout(300);
  await page.keyboard.press('Enter');
  await until('ended as it was asked', async () => (await text()).replaceAll('\n', '').includes('statusbel:E]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth!'), 20_000);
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
  const drawn = await geometry();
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
  // The window opens where it was left; one never moved or resized has no frame kept, and is
  // centred on the work area again. On CI the first window of a launch has been 2 points lower
  // than centring gives (642 for 644) and the second one not: 41 rows for 40. Put back to the
  // size it had, it shows the same cells.
  const saved = savedFrame(was.root), opened = await geometry();
  const said = JSON.stringify({ saved, before: drawn, after: opened });
  console.log(`the window before the restart and after: ${said}`);
  expect(opened.window.bounds, said).toEqual(saved ?? centredFrame(opened.window.workArea));
  if (JSON.stringify(opened.window.content) !== JSON.stringify(drawn.window.content)) {
    await a().app.evaluate((_e, [w, h]) => { (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.window.win.setContentSize(w ?? 0, h ?? 0); }, drawn.window.content);
    await until('the terminal the size it was', async () => { const s = await state(); return s?.cols === before?.cols && s?.rows === before?.rows; }, 10_000);
  }
  expect(await picture(), said).toEqual(before);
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
  expect(await page.evaluate((sel) => {
    const line = document.querySelector<HTMLElement>(sel);
    return line === null ? null : [getComputedStyle(line).position, line.hidden];
  }, paneStrip)).toEqual(['absolute', false]);
  const now = await state();
  expect([now?.cols, now?.rows]).toEqual([was?.cols, was?.rows]);
  // Nothing of it reached the program, which reads on.
  await type('after-paste');
  await until('the stand-in read it', async () => (await text()).includes('got:after-paste'), 20_000);
  expect(await text()).not.toContain('xxxx');
  await until('the note gone', async () => (await state())?.strip === null, 15_000);
  expect(await page.locator(paneStrip).isVisible()).toBe(false);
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
  expect(await page.locator(paneStrip).isVisible()).toBe(true);
  // The line is under the terminal, not over its last rows: the terminal took the room left.
  await until('the terminal above the line', () => page.evaluate((sel) => {
    const screen = document.querySelector('.xterm-screen')?.getBoundingClientRect(), line = document.querySelector(sel)?.getBoundingClientRect();
    return screen !== undefined && line !== undefined && screen.bottom <= line.top + 1 && line.bottom <= window.innerHeight + 1;
  }, paneStrip), 10_000);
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

// MARK: Tabs and splits (step 6, commit 4)

const shownPanes = () => page.evaluate(() => (window as unknown as PanesWindow).__panes?.shown() ?? []);
const paneText = (pane: number) => page.evaluate((p) => (window as unknown as PanesWindow).__panes?.text(p) ?? '', pane);
const bar = () => page.evaluate(() => (window as unknown as PanesWindow).__panes?.tabs() ?? []);
const lines = () => page.evaluate(() => (window as unknown as PanesWindow).__panes?.lines() ?? []);
const area = () => page.evaluate(() => (window as unknown as PanesWindow).__panes?.area() ?? null);
const move = (m: TerminalMove) => dispatch({ kind: 'terminalMove', move: m });
/** Each pane shown, its terminal the size of its cells, and hold's pane the same size. */
const sized = async (n: number) => {
  await until(`${String(n)} panes, each its cells' size here and in hold`, async () => {
    const s = await shownPanes(), held = listed().find((x) => x.name === name)?.panes ?? [];
    return s.length === n && s.every((p) => p.termCols === p.cols && p.termRows === p.rows
      && held.some((h) => h.id === p.pane && h.cols === p.cols && h.rows === p.rows));
  }, 20_000);
  return shownPanes();
};
/** A shown pane drawn at its size: its screen as wide as its columns, with WebGL. One made hidden is measured once shown. */
const drawnAt = (pane: number) => page.evaluate((p) => {
  const w = window as unknown as PanesWindow;
  const screen = document.querySelector(`.pane[data-pane="${String(p)}"] .xterm-screen`), box = w.__panes?.shown().find((x) => x.pane === p), c = w.__panes?.cell() ?? null;
  if (screen === null || box === undefined || c === null) return false;
  return screen.querySelectorAll('canvas').length > 0 && Math.abs(screen.getBoundingClientRect().width - box.termCols * c.w) < 2;
}, pane);
const focusedPane = async () => (await shownPanes()).find((p) => p.focused)?.pane ?? 0;
/** The two panes of the first tab, left and right, once split. */
let left = 0, right = 0;

test("a split: two panes side by side, each the size of its cells, a line between them, the new one focused", async () => {
  test.setTimeout(120_000);
  await dispatch({ kind: 'newSession', host: MAC, folder: '~/proj' });
  name = (await app()).selected;
  page = await panesPage();
  await live();
  await until('a prompt', async () => (await text()).includes('zm$'), 20_000);
  // The bar: the session's one tab, shown.
  expect(await bar()).toEqual([{ title: '1', shown: true }]);
  await expect(page.locator('#bar .tab')).toHaveCount(1);
  const [one] = await sized(1);
  left = one?.pane ?? 0;
  await move({ kind: 'split', direction: 'right' });
  const both = await sized(2);
  const a = await area();
  expect(both.map((p) => [p.x, p.y, p.rows])).toEqual([[0, 0, a?.rows], [both[0]?.cols, 0, a?.rows]]);
  expect((both[0]?.cols ?? 0) + (both[1]?.cols ?? 0)).toBe(a?.cols);
  right = both.find((p) => p.pane !== left)?.pane ?? 0;
  expect(await focusedPane()).toBe(right);
  expect(await lines()).toMatchObject([{ axis: 'v', x: both[0]?.cols, y: 0, length: a?.rows, before: left, after: right, focused: true }]);
  // What is typed goes to the focused pane.
  await until('a prompt on the right', async () => (await paneText(right)).includes('zm$'), 20_000);
  await type('echo right-$((1+1))');
  await until('said on the right', async () => (await paneText(right)).includes('right-2'), 20_000);
  expect(await paneText(left)).not.toContain('right-2');
});

test('a click focuses a pane; the line dragged moves the border, here and in hold', async () => {
  await page.locator(`.pane[data-pane="${String(left)}"]`).click();
  await until('the left focused', async () => (await focusedPane()) === left, 10_000);
  await type('echo left-$((2+2))');
  await until('said on the left', async () => (await paneText(left)).includes('left-4'), 20_000);
  const was = await shownPanes();
  const cell = await page.evaluate(() => (window as unknown as PanesWindow).__panes?.cell() ?? null);
  const box = await page.locator('.line.v').boundingBox();
  if (cell === null || box === null) throw new Error('no line');
  const y = box.y + box.height / 2, x = box.x + box.width / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 5 * cell.w, y, { steps: 5 });
  await page.mouse.up();
  const now = await sized(2);
  expect(now.map((p) => p.cols)).toEqual([(was[0]?.cols ?? 0) + 5, (was[1]?.cols ?? 0) - 5]);
  // The focus stayed where it was.
  expect(await focusedPane()).toBe(left);
  const drag = async (cells: number, o: { esc?: boolean } = {}) => {
    const b = await page.locator('.line.v').boundingBox();
    if (b === null) throw new Error('no line');
    const ly = b.y + b.height / 2, lx = b.x + b.width / 2;
    await page.mouse.move(lx, ly);
    await page.mouse.down();
    await page.mouse.move(lx + cells * cell.w, ly, { steps: 5 });
    if (o.esc === true) await page.keyboard.press('Escape');
    await page.mouse.up();
  };
  // Dragged far past the right pane: it stops where that pane is 10 columns.
  const total = (await area())?.cols ?? 0;
  await drag(200);
  await until('the right pane at 10 columns', async () => (await shownPanes())[1]?.cols === 10, 20_000);
  await sized(2);
  expect((await shownPanes())[0]?.cols).toBe(total - 10);
  // Esc before letting go: nothing moves, and the line is back in its place.
  await drag(-20, { esc: true });
  await page.waitForTimeout(300);
  expect((await shownPanes()).map((p) => p.cols)).toEqual([total - 10, 10]);
  const lineBox = await page.locator('.line.v').boundingBox(), paneBox = await page.locator(`.pane[data-pane="${String(right)}"]`).boundingBox();
  expect(Math.round((lineBox?.x ?? 0) + 4 - (paneBox?.x ?? -100))).toBe(0);
  // Back where it was.
  await drag((now[0]?.cols ?? 0) - (total - 10));
  await until('back', async () => (await shownPanes())[0]?.cols === now[0]?.cols, 20_000);
  await sized(2);
});

test("the input method is told the focused pane's cursor, before anything is composed: a click in the other pane moves it there", async () => {
  const b = await editBounds(page);
  const cursorIn = (pane: number) => page.evaluate((p) => {
    const t = (window as unknown as PanesWindow).term, s = document.querySelector(`.pane[data-pane="${String(p)}"] .xterm-screen`)?.getBoundingClientRect();
    if (t === undefined || s === undefined) return null;
    const c = t.buffer.active;
    return { x: s.left + c.cursorX * (s.width / t.cols), y: s.top + (c.cursorY + c.baseY - c.viewportY) * (s.height / t.rows) };
  }, pane);
  for (const pane of [right, left]) {
    await b.forget();
    await page.locator(`.pane[data-pane="${String(pane)}"]`).click();
    await until('the pane focused', async () => (await focusedPane()) === pane, 10_000);
    await until(`told the cursor in pane ${String(pane)}`, async () => {
      const told = await b.told(), c = await cursorIn(pane);
      return told !== null && c !== null && sameCaret(told, await b.element()) && Math.abs(told.y - c.y) < 1 && told.x >= c.x && told.x - c.x < 2;
    }, 10_000);
  }
});

test('a new tab: shown alone in the bar\'s second place; the first again from the bar, its panes as they were', async () => {
  const before = await shownPanes();
  await move({ kind: 'newTab' });
  await until('two tabs, the second shown', async () => JSON.stringify(await bar()) === JSON.stringify([{ title: '1', shown: false }, { title: '2', shown: true }]), 20_000);
  const [only] = await sized(1);
  expect([only?.cols, only?.rows]).toEqual([(await area())?.cols, (await area())?.rows]);
  await until('a prompt in the new tab', async () => (await text()).includes('zm$'), 20_000);
  await type('echo tab-$((1+2))');
  await until('said in the new tab', async () => (await text()).includes('tab-3'), 20_000);
  // The first tab's panes are kept while hidden, fed, and hold no WebGL context: its canvases
  // are in the screen's element (the addon's own 2D one for glyphs may be beside it).
  expect([(await paneText(left)).includes('left-4'), (await paneText(right)).includes('right-2')]).toEqual([true, true]);
  const hiddenCanvases = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.pane')].filter((e) => e.style.display === 'none').map((e) => e.querySelectorAll('.xterm-screen canvas').length));
  expect(await hiddenCanvases()).toEqual([0, 0]);
  await page.locator('#bar .tab').first().click();
  await until('the first tab shown', async () => (await bar())[0]?.shown === true, 10_000);
  const again = await sized(2);
  expect(again.map((p) => [p.pane, p.x, p.cols])).toEqual(before.map((p) => [p.pane, p.x, p.cols]));
  expect([(await paneText(left)).includes('left-4'), (await paneText(right)).includes('right-2')]).toEqual([true, true]);
  expect(await hiddenCanvases()).toEqual([0]);
});

test("the Terminal menu's moves from the palette (⇧⌘P): made once the palette has gone", async () => {
  const run = (command: string, argument: string) => a().app.evaluate((_e, q) =>
    (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.ask({ kind: 'run', ...q }), { command, argument });
  const overlay = () => a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.snapshot().overlay);
  await dispatch({ kind: 'palette', seed: ':' });
  expect(await run('tab', '2')).toBeNull();
  expect(await overlay()).toBeNull();
  await until('the second tab shown', async () => (await bar())[1]?.shown === true, 10_000);
  await dispatch({ kind: 'palette', seed: ':' });
  expect(await run('previous-tab', '')).toBeNull();
  await until('the first again', async () => (await bar())[0]?.shown === true, 10_000);
  await sized(2);
});

test('the app quits and starts again: the same tabs, and the same panes in the same cells', async () => {
  test.setTimeout(120_000);
  const tabs = (await bar()).map((x) => x.title);
  const panes = (await shownPanes()).map((p) => [p.pane, p.x, p.y, p.cols, p.rows]);
  const was = a();
  await was.quit();
  t = await launchApp({ again: was, holder: 'hold' });
  await ready();
  await until('the session selected', async () => (await app()).selected === name, 30_000);
  page = await panesPage();
  await until('the bar', async () => (await bar()).length === 2, 30_000);
  expect((await bar()).map((x) => x.title)).toEqual(tabs);
  // The tab shown is the one hold's layout last named: the first, if it isn't.
  if ((await bar())[0]?.shown !== true) await page.locator('#bar .tab').first().click();
  await until('the first tab\'s panes', async () => JSON.stringify((await shownPanes()).map((p) => [p.pane, p.x, p.y, p.cols, p.rows])) === JSON.stringify(panes), 30_000);
  await sized(2);
  await until('their screens replayed', async () => (await paneText(left)).includes('left-4') && (await paneText(right)).includes('right-2'), 20_000);
  // The tab not shown as the page opened was made hidden: shown, it is measured and drawn.
  await until('the first tab drawn', async () => (await drawnAt(left)) && drawnAt(right), 10_000);
  await page.locator('#bar .tab').nth(1).click();
  const [second] = await sized(1);
  await until('the second tab drawn', async () => (await paneText(second?.pane ?? -1)).includes('tab-3') && drawnAt(second?.pane ?? -1), 10_000);
  await page.locator('#bar .tab').first().click();
  await sized(2);
});

test('a pane that ends with a status stays with it until Return; one that ends with 0 closes; the last one ends the session', async () => {
  test.setTimeout(120_000);
  await page.locator(`.pane[data-pane="${String(right)}"]`).click();
  await until('the right focused', async () => (await focusedPane()) === right, 10_000);
  await type('exit 4');
  await until('its end said', async () => (await state())?.strip === 'Ended with status 4. Return closes it.', 20_000);
  // It stays, in hold too, until Return: someone may be reading it.
  await page.waitForTimeout(500);
  expect(await shownPanes()).toHaveLength(2);
  expect(listed().find((x) => x.name === name)?.panes.find((p) => p.id === right)?.ended).toBe(true);
  await page.keyboard.press('Enter');
  // The left pane takes the tab.
  const [whole] = await sized(1);
  expect([whole?.pane, whole?.cols, whole?.rows]).toEqual([left, (await area())?.cols, (await area())?.rows]);
  expect(listed().find((x) => x.name === name)?.panes.map((p) => p.id)).not.toContain(right);
  // The second tab's shell, ended with 0, closes its pane and the tab.
  await page.locator('#bar .tab').nth(1).click();
  await until('the second tab shown', async () => (await bar())[1]?.shown === true, 10_000);
  await type('exit');
  await until('one tab left', async () => (await bar()).length === 1, 20_000);
  await sized(1);
  // The session's last pane: its end shown, and Return closes the view.
  await type('exit');
  await until('the end said', async () => (await state())?.strip === 'Ended. Return closes it.', 20_000);
  await until('hold let it go', () => !listed().some((x) => x.name === name), 20_000);
  await page.keyboard.press('Enter').catch(() => undefined);
  await until('the view gone', async () => (await views()).list.length === 0, 20_000);
});

// MARK: The keys (step 6, commit 5)

const prefix = () => page.keyboard.press('Control+Space');
const mode = () => page.evaluate(() => (window as unknown as PanesWindow).__panes?.mode() ?? null);
const recorded = () => a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.recorded);
/** ⌃Space, then one key: text as typed, or a key by its name. */
const after = async (k: string) => {
  await prefix();
  await until('the prefix waits', async () => (await mode()) === '⌃Space', 10_000);
  if (k.length === 1) await page.keyboard.type(k); else await page.keyboard.press(k);
};
const focusedRect = async () => (await shownPanes()).find((p) => p.focused);
const viewport = () => page.evaluate(() => {
  const b = (window as unknown as PanesWindow).term?.buffer.active;
  return b === undefined ? null : { top: b.viewportY, base: b.baseY };
});

test('⌃Space, then % or ": a pane to the right or below; the bar says the prefix while it waits', async () => {
  test.setTimeout(120_000);
  await dispatch({ kind: 'newSession', host: MAC, folder: '~/proj' });
  name = (await app()).selected;
  page = await panesPage();
  await live();
  await until('a prompt', async () => (await text()).includes('zm$'), 20_000);
  await prefix();
  await until('the prefix in the bar', async () => (await page.locator('#bar .mode').textContent()) === '⌃Space', 10_000);
  await page.keyboard.type('%');
  await sized(2);
  expect([await mode(), await page.locator('#bar .mode').isVisible()]).toEqual([null, false]);
  const right = await focusedRect();
  expect(right?.x).toBeGreaterThan(0);
  await after('"');
  const three = await sized(3);
  // The new pane is under the one that was focused.
  const below = three.find((p) => p.focused);
  expect([below?.x, below?.y]).toEqual([right?.x, (below?.y ?? 0) > 0 ? below?.y : -1]);
});

test('the moves: the arrows and h j k l, o, z, } and {, ! and c, n, p and 1–9, and ⌘ keys too', async () => {
  test.setTimeout(120_000);
  const from = (await focusedRect())?.pane;
  await after('k');
  await until('the pane above', async () => (await focusedRect())?.pane !== from && (await focusedRect())?.y === 0, 10_000);
  await after('h');
  await until('the left pane', async () => (await focusedRect())?.x === 0, 10_000);
  const leftPane = (await focusedRect())?.pane;
  await after('ArrowRight');
  await until('a right pane', async () => ((await focusedRect())?.x ?? 0) > 0, 10_000);
  await after('o');
  await until('the next pane', async () => (await focusedRect())?.pane !== undefined, 10_000);
  // Zoomed: the focused pane over the whole area; again, the tab as it was.
  await after('z');
  await until('zoomed', async () => (await shownPanes()).length === 1, 10_000);
  await sized(1);
  await after('z');
  await sized(3);
  // The left pane moved on, and back.
  await page.locator(`.pane[data-pane="${String(leftPane)}"]`).click();
  await until('the left pane focused', async () => (await focusedRect())?.pane === leftPane, 10_000);
  await after('}');
  await until('moved on', async () => ((await focusedRect())?.x ?? 0) > 0, 10_000);
  await after('{');
  await until('moved back', async () => (await focusedRect())?.x === 0, 10_000);
  // Broken out into a tab of its own, then a new tab.
  await after('!');
  await until('its own tab', async () => JSON.stringify(await bar()) === JSON.stringify([{ title: '1', shown: false }, { title: '2', shown: true }]), 10_000);
  await after('c');
  await until('a third tab', async () => (await bar()).length === 3 && (await bar())[2]?.shown === true, 20_000);
  await after('p');
  await until('the second', async () => (await bar())[1]?.shown === true, 10_000);
  await after('n');
  await until('the third', async () => (await bar())[2]?.shown === true, 10_000);
  await after('1');
  await until('the first', async () => (await bar())[0]?.shown === true, 10_000);
  // ⇧⌘], as for zellij: main takes it before the page. Playwright's keys don't reach main's
  // before-input-event; the view's own input event does.
  await a().app.evaluate(() => {
    const tt = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest;
    const v = tt.window.win.contentView.children.flatMap((c) => ('webContents' in c ? [c as Electron.WebContentsView] : []))
      .find((c) => c.webContents.getURL().endsWith('/panes.html'));
    v?.webContents.sendInputEvent({ type: 'keyDown', keyCode: ']', modifiers: ['meta', 'shift'] });
  });
  await until('the second by ⇧⌘]', async () => (await bar())[1]?.shown === true, 10_000);
  await after('1');
  await until('the first again', async () => (await bar())[0]?.shown === true, 10_000);
  await sized(2);
});

test("⌃Space twice writes NUL to the program; any other key leaves the prefix and isn't written", async () => {
  await type('cat -v');
  await page.waitForTimeout(300);
  await prefix();
  await prefix();
  await page.keyboard.press('Enter');
  await until('NUL, as cat shows it', async () => (await text()).includes('^@'), 20_000);
  expect(await mode()).toBeNull();
  await after('x');
  await until('the prefix left', async () => (await mode()) === null, 10_000);
  await type('y');
  await until('y read', async () => /^y$/m.test(await text()), 20_000);
  expect(await text()).not.toMatch(/^xy$/m);
  await page.keyboard.press('Control+D');
  await until('the shell back', async () => (await text()).trimEnd().endsWith('zm$'), 20_000);
});

test('rename: ⌃Space , then a name in the bar, where the key element is; Return keeps it, Esc leaves the old one', async () => {
  await after(',');
  await until('renaming', async () => (await mode()) === 'Rename', 10_000);
  // The key element sits in the bar, at the end of the name being typed.
  const keyBox = await page.locator('#zm-input').boundingBox();
  const barBox = await page.locator('#bar').boundingBox();
  expect(keyBox !== null && barBox !== null && keyBox.y >= barBox.y - 1 && keyBox.y < barBox.y + barBox.height).toBe(true);
  await page.keyboard.type('logs');
  await until('the draft shown', async () => (await page.locator('#bar .tab.renaming').textContent()) === 'logs', 10_000);
  await page.keyboard.press('Enter');
  await until('named', async () => (await bar())[0]?.title === 'logs', 10_000);
  expect(await mode()).toBeNull();
  await after(',');
  await page.keyboard.type('zzz');
  await page.keyboard.press('Escape');
  await until('renaming left', async () => (await mode()) === null, 10_000);
  expect((await bar())[0]?.title).toBe('logs');
});

test('scroll: ⌃Space [ then the page keys, g and G move the view, and nothing is typed; q leaves at the bottom', async () => {
  await type('seq 1 300');
  await until('the numbers', async () => /^300$/m.test(await text()), 20_000);
  await after('[');
  await until('scrolling', async () => (await mode()) === 'Scroll', 10_000);
  await page.keyboard.press('PageUp');
  await until('a screen up', async () => { const v = await viewport(); return v !== null && v.top < v.base; }, 10_000);
  await page.keyboard.type('g');
  await until('the top', async () => (await viewport())?.top === 0, 10_000);
  await page.keyboard.type('x');
  await page.keyboard.type('G');
  await until('the bottom', async () => { const v = await viewport(); return v !== null && v.top === v.base; }, 10_000);
  await page.keyboard.press('PageUp');
  await page.keyboard.type('q');
  await until('scroll left, at the bottom', async () => { const v = await viewport(); return (await mode()) === null && v !== null && v.top === v.base; }, 10_000);
  await type('echo $((6*7))');
  await until('42', async () => /^42$/m.test(await text()), 20_000);
  expect(await text()).not.toContain('xecho');
});

test("scroll mode's search: / and a query in the bar; Return finds the newest match, n goes on up and N down; Esc keeps the search; Day or Night marks it again; q clears the marks", async () => {
  /** Where the shown marks are: the one shown has a second mark of its own over it. */
  const marks = () => page.evaluate(() => new Set([...document.querySelectorAll<HTMLElement>('.xterm-find-result-decoration')]
    .filter((e) => e.style.display !== 'none').map((e) => `${e.style.top} ${e.style.left}`)).size);
  const picked = () => page.evaluate(() => (window as unknown as PanesWindow).term?.getSelection() ?? null);
  const row = () => page.evaluate(() => {
    const t = (window as unknown as PanesWindow).term;
    const at = t?.getSelectionPosition();
    return t === undefined || at === undefined ? null : t.buffer.active.getLine(at.start.y)?.translateToString(true) ?? null;
  });
  // The command line itself holds no match.
  await type('for i in 1 2 3; do echo nee""dle-$i; done');
  await until('printed', async () => /^needle-3$/m.test(await text()), 20_000);
  await after('[');
  await until('scrolling', async () => (await mode()) === 'Scroll', 10_000);
  await page.keyboard.type('/');
  await until('searching', async () => (await mode()) === '/', 10_000);
  // The key element sits in the bar, at the end of the query.
  const keyBox = await page.locator('#zm-input').boundingBox();
  const barBox = await page.locator('#bar').boundingBox();
  expect(keyBox !== null && barBox !== null && keyBox.y >= barBox.y - 1 && keyBox.y < barBox.y + barBox.height).toBe(true);
  // A capital: its case counts.
  await page.keyboard.type('Needle');
  await until('the query shown', async () => (await mode()) === '/Needle', 10_000);
  await page.keyboard.press('Enter');
  await until('none', async () => (await mode()) === 'Scroll /Needle · no match', 10_000);
  await page.keyboard.type('/needle');
  await page.keyboard.press('Enter');
  await until('the newest', async () => (await mode()) === 'Scroll /needle · 3 of 3', 10_000);
  expect([await picked(), await row()]).toEqual(['needle', 'needle-3']);
  // Every match marked, once the terminal has drawn.
  await until('marked', async () => (await marks()) === 3, 10_000);
  await page.keyboard.type('n');
  await until('one up', async () => (await mode()) === 'Scroll /needle · 2 of 3', 10_000);
  expect(await row()).toBe('needle-2');
  await page.keyboard.type('N');
  await until('back down', async () => (await mode()) === 'Scroll /needle · 3 of 3', 10_000);
  // A search typed starts from the bottom, not from the match shown.
  await page.keyboard.type('n');
  await until('up again', async () => (await mode()) === 'Scroll /needle · 2 of 3', 10_000);
  await page.keyboard.type('/needle');
  await page.keyboard.press('Enter');
  await until('the newest again', async () => (await mode()) === 'Scroll /needle · 3 of 3' && (await row()) === 'needle-3', 10_000);
  // Day or Night: marked again in its colours, on the same match.
  const outline = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('.xterm-find-result-decoration')].map((e) => e.style.outline).find((o) => o !== '') ?? null);
  await until('outlined', async () => (await outline()) !== null, 10_000);
  const before = await outline();
  const light = await page.evaluate(() => window.matchMedia('(prefers-color-scheme: light)').matches);
  await page.emulateMedia({ colorScheme: light ? 'dark' : 'light' });
  try {
    await until('marked in the other colours', async () => { const o = await outline(); return o !== null && o !== before && (await marks()) === 3; }, 10_000);
    expect([await mode(), await row()]).toEqual(['Scroll /needle · 3 of 3', 'needle-3']);
  } finally {
    await page.emulateMedia({ colorScheme: null });
  }
  // Seen to fail now and then (BACKLOG.md): what the page has then says which half is behind.
  await until('marked as before', async () => (await outline()) === before, 10_000).catch(async (e: unknown) => {
    const now = await page.evaluate(() => window.matchMedia('(prefers-color-scheme: light)').matches);
    throw new Error(`${String(e)}: ${JSON.stringify({ before, outline: await outline(), light, now, marks: await marks(), mode: await mode() })}`);
  });
  await page.keyboard.type('/zzz');
  await page.keyboard.press('Escape');
  await until('the search kept', async () => (await mode()) === 'Scroll /needle · 3 of 3', 10_000);
  expect(await marks()).toBe(3);
  await page.keyboard.type('q');
  await until('scroll left', async () => (await mode()) === null, 10_000);
  await until('the marks gone', async () => (await marks()) === 0 && (await picked()) === '', 10_000);
  await type('echo $((6*7))');
  await until('42', async () => /^42$/m.test(await text()), 20_000);
  expect(await text()).not.toContain('qecho');
});

test('resize: ⌃Space r then the arrows move the border on the page; Return writes it, once, to hold', async () => {
  const before = await sized(2);
  const top = before.find((p) => p.y === 0);
  if (top === undefined) throw new Error('no top pane');
  await page.locator(`.pane[data-pane="${String(top.pane)}"]`).click();
  await until('the top focused', async () => (await focusedRect())?.pane === top.pane, 10_000);
  await after('r');
  await until('resizing', async () => (await mode()) === 'Resize', 10_000);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await until('moved on the page', async () => (await focusedRect())?.rows === top.rows + 2, 10_000);
  // Not written yet: hold's pane is as it was, and so is the terminal its program draws for.
  const held = () => listed().find((x) => x.name === name)?.panes.find((p) => p.id === top.pane)?.rows;
  expect(held()).toBe(top.rows);
  await page.waitForTimeout(300);
  expect((await focusedRect())?.termRows).toBe(top.rows);
  await page.keyboard.press('Enter');
  await until('written', () => held() === top.rows + 2, 10_000);
  expect(await mode()).toBeNull();
  await sized(2);
});

test('a move the layout refuses is said over the pane: ⌃Space ! on a tab of one pane', async () => {
  await after('2');
  await until('the second tab', async () => (await bar())[1]?.shown === true, 10_000);
  await sized(1);
  await after('!');
  await until('the note', async () => (await state())?.strip === 'This tab has one pane.', 10_000);
  expect((await bar()).length).toBe(3);
});

test("scroll mode's c: the last command's output, where the shell marks it (OSC 133), is copied, and a note says so", async () => {
  // zsh marks nothing by itself: the command writes the marks around its output.
  await type("printf '\\033]133;C\\007'; seq 41 43; printf '\\033]133;D;0\\007'");
  await until('the numbers', async () => /^43$/m.test(await text()), 20_000);
  await after('[');
  await until('scrolling', async () => (await mode()) === 'Scroll', 10_000);
  await page.keyboard.type('c');
  await until('copied', async () => (await recorded()).clipboard.length === 1, 10_000);
  expect((await recorded()).clipboard[0]).toBe('41\n42\n43');
  await until('the note', async () => (await state())?.strip === "Copied the last command's output.", 10_000);
  expect(await mode()).toBeNull();
});

test("scroll mode's e: the scrollback in the editor the shell's rc file names, over the tab; Return in it ends it, the pane closes, and its file goes", async () => {
  test.setTimeout(60_000);
  await type('echo word-for-the-editor');
  await until('echoed', async () => /^word-for-the-editor$/m.test(await text()), 20_000);
  const from = (await focusedRect())?.pane;
  await after('[');
  await page.keyboard.type('e');
  await until('the editor, zoomed over the tab', async () => {
    const s = await shownPanes();
    return s.length === 1 && s[0]?.pane !== from && /^editing \//m.test(await text());
  }, 30_000);
  expect(await text()).toMatch(/^found: .*word-for-the-editor/m);
  const path = readFileSync(join(a().home, 'editor-file'), 'utf8');
  expect(path).toMatch(/\/tessera-scrollback\.\w+$/);
  expect(existsSync(path)).toBe(true);
  await page.keyboard.press('Enter');
  await until('back on the pane it came from', async () => {
    const s = await shownPanes();
    return s.length === 1 && s[0]?.pane === from && s[0]?.focused === true;
  }, 20_000);
  await until('the file gone', () => !existsSync(path), 10_000);
  await sized(1);
});

// MARK: Beside the terminal (step 6, commit 6)

/** Where a pane shows a word: the middle of its third character, in the page's pixels. */
const wordAt = async (pane: number, word: string) => {
  const at = await page.evaluate(({ pane, word }) => {
    const w = window as unknown as PanesWindow;
    const rows = (w.__panes?.text(pane) ?? '').split('\n');
    const y = rows.findIndex((r) => r.includes(word));
    const s = w.__panes?.shown().find((p) => p.pane === pane);
    const screen = document.querySelector(`.pane[data-pane="${String(pane)}"] .xterm-screen`);
    if (y < 0 || s === undefined || screen === null) return null;
    const r = screen.getBoundingClientRect(), cw = r.width / s.termCols, ch = r.height / s.termRows;
    return { x: r.left + ((rows[y] ?? '').indexOf(word) + 2.5) * cw, y: r.top + (y + 0.5) * ch };
  }, { pane, word });
  if (at === null) throw new Error(`${word} isn't on pane ${String(pane)}`);
  return at;
};
const tt = <T>(f: (t: TesseraTest) => T) => a().app.evaluate((_e, src) => {
  const t = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest;
  // eslint-disable-next-line @typescript-eslint/no-implied-eval -- the test's own function, sent as text
  return (new Function('t', `return (${src})(t);`) as (t: TesseraTest) => T)(t);
}, f.toString());

let shell = 0;
/** A menu's items and their submenus' (menus.ts's `allItems`, which brings in what Playwright can't load). */
const allItems = (entries: readonly MenuEntry[]): MenuItem[] => entries.flatMap((e) => (e === 'separator' ? [] : [e, ...allItems(e.submenu ?? [])]));

test("a path in a pane's own folder: underlined, ⇧-click opens it in the viewer, a right-click gives its menu, and Open File lists it", async () => {
  test.setTimeout(60_000);
  mkdirSync(join(a().home, 'proj/sub'), { recursive: true });
  writeFileSync(join(a().home, 'proj/sub/deep.md'), 'one\ntwo\nthree\n');
  shell = (await focusedRect())?.pane ?? 0;
  // Each on a row of its own: the pane is narrow once split (on CI's window, about 34 columns), and a
  // word that wraps is cut at the row's end (BACKLOG).
  await type('cd sub; clear; echo see deep.md:2; echo https://example.test/x');
  await until('echoed', async () => /^see deep\.md:2$/m.test(await text()) && /^https:\/\/example\.test\/x$/m.test(await text()), 20_000);
  // A pane to its right, in the session's folder, takes the focus: the word is the left pane's, in its folder.
  await after('%');
  await sized(2);
  const at = await wordAt(shell, 'deep.md:2');
  await page.mouse.move(at.x, at.y);
  await until('underlined', async () => (await page.locator(`.pane[data-pane="${String(shell)}"] .xterm-cursor-pointer`).count()) > 0, 10_000);
  await page.keyboard.down('Shift');
  await page.mouse.click(at.x, at.y);
  await page.keyboard.up('Shift');
  await until('the viewer open', () => tt((t) => t.store.snapshot().viewer.shown), 10_000);
  const opened = await tt((t) => t.store.snapshot().viewer.tabs.map((x) => x.path));
  expect(opened).toHaveLength(1);
  expect(opened[0]).toMatch(/\/proj\/sub\/deep\.md$/);
  await dispatch({ kind: 'viewer', action: 'closeAll' });
  // A right-click: the app's menu for that file, its text among what it offers.
  await tt((t) => { t.menus.lastContext = null; });
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await until('the menu', () => tt((t) => t.menus.lastContext !== null), 10_000);
  expect(allItems(await tt((t) => t.menus.lastContext ?? [])).map((x) => x.title)).toContain('Copy as Plain Text');
  // Open File: the files the shown panes show.
  const listed = await tt((t) => t.store.ask({ kind: 'screenPaths' }));
  expect(listed.map((x) => [x.display.replace(/^.*\/proj\//, ''), x.line])).toContainEqual(['sub/deep.md', 2]);
});

test('a web address on screen opens in the browser after a click; a double-click on it opens nothing', async () => {
  const at = await wordAt(shell, 'https://example.test/x');
  await page.mouse.dblclick(at.x, at.y);
  await page.waitForTimeout(600);
  expect((await recorded()).external).toEqual([]);
  await page.mouse.click(at.x, at.y);
  await until('to the browser', async () => (await recorded()).external.length === 1, 10_000);
  expect((await recorded()).external).toEqual(['https://example.test/x']);
});

test("a path the pointer rests on shows what it holds, in the pane's folder; a key hides it, ⌥ shows it at once; a web address says where a click goes", async () => {
  test.setTimeout(60_000);
  const card = page.locator('.hover-preview'), hint = page.locator('.link-hint');
  const onBar = () => page.mouse.move(5, 5);
  await onBar();
  const at = await wordAt(shell, 'deep.md:2');
  await page.mouse.move(at.x, at.y);
  await until('the preview', async () => (await card.count()) === 1 && card.isVisible(), 10_000);
  const said = await card.innerText();
  expect(said).toMatch(/proj\/sub\/deep\.md:2/);
  expect(said).toMatch(/1\s+one\s+2\s+two\s+3\s+three/);
  // Under the word's row.
  expect((await card.boundingBox())?.y ?? 0).toBeGreaterThan(at.y);
  // A key hides it, and none comes back while the pointer stays.
  await page.keyboard.press('Shift');
  await until('hidden by a key', async () => (await card.count()) === 0, 5000);
  await page.waitForTimeout(1000);
  expect(await card.count()).toBe(0);
  // ⌥, at once.
  await page.keyboard.down('Alt');
  await until('shown by ⌥', async () => (await card.count()) === 1, 5000);
  await page.keyboard.up('Alt');
  // Off the word: it goes.
  await onBar();
  await until('hidden off the word', async () => (await card.count()) === 0, 5000);
  // Option: only while ⌥ is held.
  await dispatch({ kind: 'previewMode', mode: 'option' });
  await until('the page told', () => page.evaluate(() => (window as unknown as { __zmPreviewMode?: string }).__zmPreviewMode === 'option'), 5000);
  await page.mouse.move(at.x, at.y);
  await page.waitForTimeout(1000);
  expect(await card.count()).toBe(0);
  await page.keyboard.down('Alt');
  await until('shown while ⌥ is held', async () => (await card.count()) === 1, 5000);
  await page.keyboard.up('Alt');
  await until('hidden when it is let go', async () => (await card.count()) === 0, 5000);
  await dispatch({ kind: 'previewMode', mode: 'automatic' });
  // A web address: where a click goes, by the pointer, while it is on it.
  const web = await wordAt(shell, 'https://example.test/x');
  await page.mouse.move(web.x, web.y);
  await until('the hint', async () => (await hint.count()) === 1, 5000);
  expect(await hint.innerText()).toBe('Click to open https://example.test/x');
  await onBar();
  await until('the hint gone', async () => (await hint.count()) === 0, 5000);
  // Another tab shown by keys, the pointer left where it was: the hint and the card go with
  // their pane, and ⌥ shows nothing from the hidden tab.
  const tabs = await bar(), here = tabs.findIndex((x) => x.shown), other = here === 0 ? 1 : 0;
  expect(tabs.length).toBeGreaterThan(1);
  const showTab = async (i: number) => {
    await after(String(i + 1));
    await until(`tab ${String(i + 1)} shown`, async () => (await bar())[i]?.shown === true, 10_000);
  };
  // A cell along: xterm.js looks again only at a cell it wasn't last on.
  await page.mouse.move(web.x + 10, web.y);
  await until('the hint again', async () => (await hint.count()) === 1, 5000);
  await showTab(other);
  await until('the hint gone with its pane', async () => (await hint.count()) === 0, 5000);
  await showTab(here);
  await onBar();
  await page.mouse.move(at.x, at.y);
  await until('the preview again', async () => (await card.count()) === 1, 10_000);
  await showTab(other);
  await page.keyboard.down('Alt');
  await page.waitForTimeout(800);
  expect(await card.count()).toBe(0);
  await page.keyboard.up('Alt');
  await showTab(here);
  await onBar();
});

test("a file dropped on the page is copied into the focused pane's folder, and its name typed there", async () => {
  // The left pane, in proj/sub, has the focus: it was clicked. The right one is in proj.
  await until('the left pane focused', async () => (await focusedRect())?.pane === shell, 10_000);
  const file = join(a().home, 'drop', 'dropped.txt');
  mkdirSync(join(a().home, 'drop'), { recursive: true });
  writeFileSync(file, 'y');
  const cdp = await page.context().newCDPSession(page);
  const data = { items: [], files: [file], dragOperationsMask: 1 };
  for (const type of ['dragEnter', 'dragOver', 'drop'] as const) await cdp.send('Input.dispatchDragEvent', { type, x: 200, y: 150, data });
  await cdp.detach();
  await until('copied into proj/sub', () => existsSync(join(a().home, 'proj/sub/dropped.txt')), 20_000);
  await until('its name typed', async () => (await paneText(shell)).includes('dropped.txt'), 10_000);
  await page.keyboard.press('Control+U');
});
