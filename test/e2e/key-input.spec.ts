// The terminal's key input in zellij's real page: keys pressed in the page reach a program in
// a pane as the bytes it asked for, text and an input method's text arrive once, in any order
// of events, and focus stays with the input. Against a throwaway zellij with the app's config
// (locked: zellij keeps no key but Ctrl+Shift+G and Ctrl+Space); `npm run e2e` builds first. Input methods are stood in for by Chromium's own (CDP Input.imeSetComposition and
// insertText), which go the same way into the page as a real one's text.

import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test, type CDPSession, type ElectronApplication, type Page } from '@playwright/test';
import { localEnvironment } from '../../src/core/environment';
import { keyInputNames, terminalChannels } from '../../src/core/terminal-page';
import { editBounds, sameCaret } from './edit-bounds';
import { throwawayZellij, until, type Throwaway } from './throwaway-zellij';

const SESSION = `zmkeys-${String(process.pid)}`;
const root = join(import.meta.dirname, '../..');
const reader = join(import.meta.dirname, 'terminal-page/reader.py');

let z: Throwaway;
let app: ElectronApplication;
let page: Page;
let cdp: CDPSession;
let files = '';
let runs = 0;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const screen = () => page.evaluate(() => {
  const t = window.term;
  const rows: string[] = [];
  if (!t) return rows;
  for (let y = 0; y < t.rows; y++) rows.push(t.buffer.active.getLine(t.buffer.active.viewportY + y)?.translateToString(true) ?? '');
  return rows;
});

type Mode = 'legacy' | 'kitty' | 'app' | 'paste';
/** What a program in `mode` reads while `act` runs (as text: UTF-8 decoded). */
async function read(mode: Mode, act: () => Promise<void>): Promise<string> {
  const name = `${mode}-${String(++runs)}.json`;
  const out = join(files, name);
  z.type(SESSION, `clear; python3 -I '${reader}' '${out}' ${mode}`);
  await until('the reader', async () => (await screen()).some((r) => r.startsWith(`READY ${name}`)), 30_000);
  // The mode it asked for reaches zellij before the first key.
  await sleep(300);
  await act();
  await page.keyboard.type('%%');
  await until('what it read', () => existsSync(out));
  const got = JSON.parse(readFileSync(out, 'utf8')) as string;
  return Buffer.from(got, 'latin1').toString('utf8').replace(/%%$/, '');
}

/** Every byte shown, DEL too (JSON.stringify leaves it as it is). */
const shown = (s: string) => Array.from(s, (c) => {
  const n = c.charCodeAt(0);
  return n < 0x20 || n === 0x7f ? `\\x${n.toString(16).padStart(2, '0')}` : c;
}).join('');

const presses = (keys: string[]) => async () => {
  for (const k of keys) { await page.keyboard.press(k); await sleep(40); }
};

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  files = mkdtempSync(join(tmpdir(), 'zm-keys-'));
  z = await throwawayZellij([SESSION], { config: readFileSync(join(root, 'assets/host/config.kdl'), 'utf8') });
  app = await electron.launch({
    args: [join(root, 'test/e2e/terminal-page/main.mjs')],
    env: {
      ...localEnvironment(process.env, homedir()),
      E2E_BASE: z.base, E2E_TOKEN: z.token, E2E_SESSION: SESSION,
      E2E_PRELOAD: join(root, 'out/preload/terminal.cjs'),
      E2E_CHANNELS: JSON.stringify(terminalChannels),
      E2E_VALUES: '{}',
    },
  });
  await until('the session\'s page', () => app.windows().some((p) => p.url().endsWith(`/${SESSION}`)), 30_000);
  const found = app.windows().find((p) => p.url().endsWith(`/${SESSION}`));
  if (!found) throw new Error('no page');
  page = found;
  await until('the key input', () => page.evaluate((id) => document.activeElement?.id === id, keyInputNames.element), 30_000);
  // On a fresh CI runner the pane's shell can still be starting, and what is typed before it reads
  // is lost: wait until it answers (the command line itself shows `$((40+2))`, not 42).
  await until('the shell', async () => {
    if ((await screen()).some((r) => r.trim() === 'READY-42')) return true;
    z.type(SESSION, 'echo READY-$((40+2))');
    await sleep(2000);
    return false;
  }, 60_000);
  cdp = await page.context().newCDPSession(page);
});

test.afterAll(async () => {
  await app.close().catch(() => undefined);
  z.stop();
  rmSync(files, { recursive: true, force: true });
});

// Each key, and what a program gets for it: one that asked for nothing, one that asked for
// the kitty keyboard protocol (Claude Code), one that asked for application cursor keys (vim).
const table: [key: string, legacy: string, kitty: string, app?: string][] = [
  ['Escape', '\x1b', '\x1b[27u'],
  ['Control+c', '\x03', '\x1b[99;5u'],
  ['Control+BracketLeft', '\x1b', '\x1b[91;5u'],
  ['Control+Shift+A', '\x01', '\x1b[97;6u'],
  ['Enter', '\r', '\r'],
  ['Shift+Enter', '\r', '\x1b[13;2u'],
  ['Tab', '\t', '\t'],
  ['Shift+Tab', '\x1b[Z', '\x1b[9;2u'],
  ['Backspace', '\x7f', '\x7f'],
  ['Alt+Backspace', '\x1b\x7f', '\x1b[127;3u'],
  ['ArrowUp', '\x1b[A', '\x1b[A', '\x1bOA'],
  ['Alt+ArrowUp', '\x1b[1;3A', '\x1b[1;3A'],
  ['Home', '\x1b[H', '\x1b[H', '\x1bOH'],
  ['Control+ArrowLeft', '\x1b[1;5D', '\x1b[1;5D'],
  // ⌥ is Meta; ⌥← ⌥→ move a word, as in a Mac terminal.
  ['Alt+ArrowLeft', '\x1bb', '\x1b[98;3u'],
  ['Alt+KeyF', '\x1bf', '\x1b[102;3u'],
  ['Alt+Digit1', '\x1b1', '\x1b[49;3u'],
  ['Alt+Shift+Period', '\x1b>', '\x1b[62;3u'],
  ['Delete', '\x1b[3~', '\x1b[3~'],
  ['F1', '\x1bOP', '\x1bOP'],
  ['F5', '\x1b[15~', '\x1b[15~'],
  // ⌘← is the line start, as in a Mac terminal: Ctrl+A.
  ['Meta+ArrowLeft', '\x01', '\x1b[97;5u'],
  ['a', 'a', 'a'],
  ['Shift+KeyZ', 'Z', 'Z'],
];

for (const [mode, column] of [['legacy', 1], ['kitty', 2], ['app', 3]] as const) {
  test(`each key reaches a program as it asked (${mode})`, async () => {
    const got = await read(mode, presses(table.map(([k]) => k)));
    const want = table.map((row) => row[column] ?? row[1]).join('');
    expect(shown(got)).toBe(shown(want));
  });
}

test('text and an input method\'s text arrive once, the composing not at all', async () => {
  const got = await read('legacy', async () => {
    await page.keyboard.type('hi ');
    await cdp.send('Input.imeSetComposition', { text: 'zhong', selectionStart: 5, selectionEnd: 5 });
    await cdp.send('Input.imeSetComposition', { text: 'zhongwen', selectionStart: 8, selectionEnd: 8 });
    await sleep(100);
    await cdp.send('Input.insertText', { text: '中文' });
    await cdp.send('Input.insertText', { text: '，' });
    // Esc while composing is the input method's (it drops the composition): nothing goes.
    await cdp.send('Input.imeSetComposition', { text: 'x', selectionStart: 1, selectionEnd: 1 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 229 });
    await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  });
  expect(got).toBe('hi 中文，');
});

// An input method asks where the caret is as it starts a composition, before the page hears of
// it, so Chromium has to have been told already: told only while composing, the candidates came
// up where the last composition had been.
test('the input method is told where the cursor is as it moves, not only while composing', async () => {
  const b = await editBounds(page, cdp);
  const cursor = () => page.evaluate(() => {
    const t = window.term, s = document.querySelector('#terminal .xterm-screen')?.getBoundingClientRect();
    if (!t || !s) return null;
    const c = t.buffer.active;
    return { x: s.left + c.cursorX * (s.width / t.cols), y: s.top + (c.cursorY + c.baseY - c.viewportY) * (s.height / t.rows) };
  });
  const onCursor = async () => {
    const told = await b.told(), c = await cursor();
    return told !== null && c !== null && sameCaret(told, await b.element()) && Math.abs(told.y - c.y) < 1 && told.x >= c.x && told.x - c.x < 2;
  };
  // A composition, dropped: its place was told then.
  await cdp.send('Input.imeSetComposition', { text: 'zhong', selectionStart: 5, selectionEnd: 5 });
  await cdp.send('Input.imeSetComposition', { text: '', selectionStart: 0, selectionEnd: 0 });
  await b.forget();
  // The cursor goes down a few rows and along one, with nothing composed: Chromium hears where.
  await page.keyboard.type("clear; printf 'a\\nb\\nc\\nd\\n'");
  await page.keyboard.press('Enter');
  await until('a few rows down', async () => (await screen()).some((r) => r.trim() === 'd'));
  await until('told the cursor\'s place', onCursor);
  const was = await b.told();
  await page.keyboard.type('xyz');
  await until('told it moved along', async () => (await onCursor()) && (await b.told())?.x !== was?.x);
  await page.keyboard.press('Control+c');
});

// What 0.2 lost (xterm.js ignores text that comes while a key is down): Squirrel commits a key's
// text before the key's own keydown, which the input method keeps (keyCode 229).
test('text committed ahead of its key, while another key is down, arrives once', async () => {
  const key = (type: 'rawKeyDown' | 'keyUp', k: string, code: string, vk: number, modifiers = 0) =>
    cdp.send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk, modifiers });
  const got = await read('legacy', async () => {
    // Shift+9 for "（".
    await page.keyboard.down('Shift');
    await cdp.send('Input.insertText', { text: '（' });
    await key('rawKeyDown', '(', 'Digit9', 229, 8);
    await key('keyUp', '(', 'Digit9', 57, 8);
    await page.keyboard.up('Shift');
    // A word picked with Space, and a comma pressed before Space is up.
    await cdp.send('Input.imeSetComposition', { text: 'ni', selectionStart: 2, selectionEnd: 2 });
    await key('rawKeyDown', ' ', 'Space', 229);
    await cdp.send('Input.insertText', { text: '你' });
    await cdp.send('Input.insertText', { text: '，' });
    await key('rawKeyDown', ',', 'Comma', 229);
    await key('keyUp', ' ', 'Space', 32);
    await key('keyUp', ',', 'Comma', 188);
  });
  expect(got).toBe('（你，');
});

test('a paste goes as a paste: bracketed when the program asked', async () => {
  const got = await read('paste', async () => {
    await page.evaluate((id) => {
      const data = new DataTransfer();
      data.setData('text/plain', 'two\nlines');
      document.getElementById(id)?.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }, keyInputNames.element);
  });
  expect(shown(got)).toBe(shown('\x1b[200~two\rlines\x1b[201~'));
});

test('focus stays with the key input, and xterm.js hears it come and go', async () => {
  const state = () => page.evaluate(() => ({
    active: document.activeElement === document.body ? 'BODY' : document.activeElement?.id,
    xterm: document.querySelector('#terminal .xterm')?.classList.contains('focus'),
  }));
  const box = await page.locator('#terminal .xterm-screen').boundingBox();
  if (!box) throw new Error('no terminal');
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  expect(await state()).toEqual({ active: keyInputNames.element, xterm: true });
  await page.evaluate((id) => { document.getElementById(id)?.blur(); }, keyInputNames.element);
  expect(await state()).toEqual({ active: 'BODY', xterm: false });
  // xterm.js asking for focus gives it to the key input.
  await page.evaluate(() => { (window.term as unknown as { focus(): void }).focus(); });
  expect(await state()).toEqual({ active: keyInputNames.element, xterm: true });
});
