// The terminal preload in zellij's real page: the shims, built as they ship, against a
// throwaway zellij. `npm run e2e` builds first.

import { homedir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { localEnvironment } from '../../src/core/environment';
import { terminalFont, terminalLook } from '../../src/core/terminal-look';
import { terminalChannels } from '../../src/core/terminal-page';
import type { PageMessage, XtermTerminal } from '../../src/shims/page';
import { throwawayZellij, until, type Throwaway } from './throwaway-zellij';

const SESSION = `zme2e-${String(process.pid)}`;
const root = join(import.meta.dirname, '../..');

interface Seen { messages: PageMessage[]; asked: { row: number; tokens: { text: string; col: number; fileLink: boolean }[] }[] }
let z: Throwaway;
let app: ElectronApplication;
let page: Page;
const seen = (): Promise<Seen> => app.evaluate(() => (globalThis as unknown as { e2e: Seen }).e2e);
/** The page's terminal: what a test reads from it. */
type Term = XtermTerminal & { options: XtermTerminal['options'] & { theme?: Record<string, string> } };
const term = <T>(fn: (t: Term) => T): Promise<T> =>
  page.evaluate((src) => {
    const t = (window as unknown as { term: Term }).term;
    // eslint-disable-next-line @typescript-eslint/no-implied-eval -- the test's own function, sent as text
    return (new Function('t', `return (${src})(t);`) as (t: Term) => T)(t);
  }, fn.toString());
/** The screen's rows as text. */
const screen = () => term((t) => {
  const rows: string[] = [];
  for (let y = 0; y < t.rows; y++) {
    rows.push(t.buffer.active.getLine(t.buffer.active.viewportY + y)?.translateToString(true) ?? '');
  }
  return rows;
});

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  z = await throwawayZellij([SESSION]);
  app = await electron.launch({
    args: [join(root, 'test/e2e/terminal-page/main.mjs')],
    env: {
      ...localEnvironment(process.env, homedir()),
      E2E_BASE: z.base, E2E_TOKEN: z.token, E2E_SESSION: SESSION,
      E2E_PRELOAD: join(root, 'out/preload/terminal.cjs'),
      E2E_CHANNELS: JSON.stringify(terminalChannels),
      E2E_VALUES: JSON.stringify({ fontDelta: 2, previewMode: 'option' }),
      E2E_FILES: '/etc/hosts',
    },
  });
  await until('the session\'s page', () => app.windows().some((p) => p.url().endsWith(`/${SESSION}`)), 30_000);
  const found = app.windows().find((p) => p.url().endsWith(`/${SESSION}`));
  if (!found) throw new Error('no page');
  page = found;
  await until('the client\'s terminal', () => page.evaluate(() => (window as unknown as { term?: XtermTerminal }).term?.__zmHooked === true), 30_000);
});

test.afterAll(async () => {
  await app.close().catch(() => undefined);
  z.stop();
});

test('the bridge gives the terminal the app\'s look, at the app\'s size', async () => {
  await until('the config', () => page.evaluate(() => typeof window.__zmBaseFontSize === 'number'));
  // zellij's web client sends a background and foreground of its own (always the same); the
  // look's win over them, Day's here (Playwright makes the page see light), and the 16 ANSI
  // colours are the look's.
  const look = await term((t) => ({ font: t.options.fontFamily, size: t.options.fontSize, red: t.options.theme?.red, background: t.options.theme?.background }));
  expect(look).toEqual({ font: terminalFont, size: terminalLook.font_size + 2, red: terminalLook.light.red, background: terminalLook.light.background });
  expect(await page.evaluate(() => [window.__zmBaseFontSize, window.__zmPreviewMode])).toEqual([terminalLook.font_size, 'option']);
  await page.evaluate(() => { window.__zmSetFontDelta?.(-1); });
  await until('a size step', async () => (await term((t) => t.options.fontSize)) === terminalLook.font_size - 1);
});

test('diagnostics tell main about the sockets and the cell size', async () => {
  await until('a cell size', async () => (await seen()).messages.some((m) => 'cell' in m));
  const { messages } = await seen();
  const logs = messages.flatMap((m) => ('log' in m ? [`${m.log}: ${m.text}`] : []));
  expect(logs.some((l) => /^ws: open .*\/ws\/terminal/.test(l))).toBe(true);
  const cell = messages.find((m): m is { cell: [number, number] } => 'cell' in m);
  expect(cell?.cell[0]).toBeGreaterThan(0);
});

test('a path on screen: underlined, listed, and a click opens it', async () => {
  z.type(SESSION, 'clear; echo see /etc/hosts:3 now');
  await until('the echo', async () => (await screen()).some((r) => r.startsWith('see /etc/hosts:3')));
  const listed = await page.evaluate(() => window.__zmScreenPaths?.() ?? []);
  const hit = listed.flatMap((r) => r.tokens.map((t) => ({ row: r.row, ...t }))).find((t) => t.text === '/etc/hosts:3');
  expect(hit).toBeDefined();
  if (!hit) return;
  // Where that word is on screen.
  const at = await page.evaluate(({ row, col }) => {
    const t = window.term, el = document.querySelector('#terminal .xterm-screen');
    if (!t || !el) return null;
    const r = el.getBoundingClientRect(), cw = r.width / t.cols, ch = r.height / t.rows;
    return { x: r.left + (col + 2.5) * cw, y: r.top + (row + 0.5) * ch };
  }, hit);
  if (!at) throw new Error('no terminal');
  // Shift-click opens at once (a plain click waits to see if it's a double-click).
  await page.keyboard.down('Shift');
  await page.mouse.click(at.x, at.y);
  await page.keyboard.up('Shift');
  await until('openPath', async () => (await seen()).messages.some((m) => 'openPath' in m));
  const open = (await seen()).messages.find((m) => 'openPath' in m);
  expect(open).toMatchObject({ openPath: { path: '/etc/hosts', line: 3, dir: false } });
  // The page asked about the word's row, by its column.
  expect((await seen()).asked).toContainEqual({ row: hit.row, tokens: [{ text: '/etc/hosts:3', col: hit.col, fileLink: false }] });
});

test('an OSC 8 link to a file is that file: listed, and a click opens it', async () => {
  z.type(SESSION, "clear; printf 'link: \\033]8;;file:///etc/hosts\\033\\\\the hosts file\\033]8;;\\033\\\\ end\\n'");
  await until('the link', async () => (await screen()).some((r) => r.startsWith('link: the hosts file end')));
  const listed = await page.evaluate(() => window.__zmScreenPaths?.() ?? []);
  const hit = listed.flatMap((r) => r.tokens.map((t) => ({ row: r.row, ...t }))).find((t) => t.fileLink);
  // The link's URI, at the label's first column; the label's words are not paths of their own.
  expect(hit).toMatchObject({ text: 'file:///etc/hosts', col: 'link: '.length });
  if (!hit) return;
  expect(listed.find((r) => r.row === hit.row)?.tokens).toHaveLength(1);
  const at = await page.evaluate(({ row, col }) => {
    const t = window.term, el = document.querySelector('#terminal .xterm-screen');
    if (!t || !el) return null;
    const r = el.getBoundingClientRect(), cw = r.width / t.cols, ch = r.height / t.rows;
    return { x: r.left + (col + 4.5) * cw, y: r.top + (row + 0.5) * ch };
  }, hit);
  if (!at) throw new Error('no terminal');
  const before = (await seen()).messages.filter((m) => 'openPath' in m).length;
  await page.keyboard.down('Shift');
  await page.mouse.click(at.x, at.y);
  await page.keyboard.up('Shift');
  await until('openPath', async () => (await seen()).messages.filter((m) => 'openPath' in m).length > before);
  expect((await seen()).messages.filter((m) => 'openPath' in m).at(-1)).toMatchObject({ openPath: { path: '/etc/hosts', dir: false } });
  // Nothing went to the browser.
  expect((await seen()).messages.some((m) => 'open' in m && m.open.startsWith('file:'))).toBe(false);
});

test('copies and window.open go to main', async () => {
  // Not within a second of a click: that's xterm opening a link the click already opened.
  await new Promise((r) => setTimeout(r, 1100));
  await page.evaluate(() => navigator.clipboard.writeText('copied by the page'));
  await page.evaluate(() => { window.open('https://example.com/x'); });
  await until('both', async () => {
    const m = (await seen()).messages;
    return m.some((x) => 'copy' in x) && m.some((x) => 'open' in x);
  }, 5000).catch(async (e: unknown) => {
    console.log('messages:', JSON.stringify((await seen()).messages.filter((x) => !('log' in x))));
    throw e;
  });
  const m = (await seen()).messages;
  expect(m).toContainEqual({ copy: 'copied by the page' });
  expect(m).toContainEqual({ open: 'https://example.com/x' });
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('');
});

// xterm.js alone sends a plain Enter for it. zellij passes the modified one on to a program that
// asks for the kitty keyboard protocol, as Claude Code does.
test('Shift+Enter reaches the pane as a modified Enter', async () => {
  z.type(SESSION, `clear; python3 -I '${join(import.meta.dirname, 'terminal-page/keys.py')}'`);
  await until('the key reader', async () => (await screen()).some((r) => r.startsWith('READY')));
  await page.evaluate(() => { (window.term as unknown as { focus(): void } | undefined)?.focus(); });
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.press('Enter');
  await until('the keys', async () => (await screen()).some((r) => r.startsWith('GOT ')));
  const got = (await screen()).find((r) => r.startsWith('GOT '));
  expect(got?.trim()).toBe(String.raw`GOT b'\x1b[13;2u\r'`);
});

// zellij's own client logs one error as it starts, with no preload too: a key sent before its
// terminal socket is open.
const zellijsOwn = /^Uncaught InvalidStateError: Failed to execute 'send' on 'WebSocket': Still in CONNECTING state\. at .*\/assets\/app\.js:\d+$/;

test('the shims raised nothing', async () => {
  const { messages } = await seen();
  const bad = messages.flatMap((m) => ('log' in m && ((m.log === 'error' && !zellijsOwn.test(m.text)) || m.text.includes('zm ')) ? [m.text] : []));
  expect(bad).toEqual([]);
});
