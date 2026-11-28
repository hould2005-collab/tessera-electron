// Spike B: zellij 0.46.1's web client inside Electron, shown the way 1.0 plans to.
// Runs a throwaway zellij (its own socket folder, port 8193) and test/spikes/electron/main.mjs.
// SPIKE_LONG=1 also checks that a hidden view stays connected for 10 minutes.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { localEnvironment } from '../../src/core/environment';

const PORT = 8193;
const SESSIONS = ['spk1', 'spk2', 'spk3new'];
const root = mkdtempSync(join(tmpdir(), 'zmB.'));
const socketDir = join(root, 's');
const config = join(root, 'c.kdl');
const env = localEnvironment(process.env, homedir(), socketDir);

function zellij(...args: string[]): { out: string; ok: boolean } {
  const r = spawnSync('zellij', args, { env, encoding: 'utf8', timeout: 20_000, stdio: ['ignore', 'pipe', 'pipe'] });
  return { out: `${r.stdout}${r.stderr}`, ok: r.status === 0 };
}
function userSessions(): string[] {
  const env = localEnvironment(process.env, homedir());
  const r = spawnSync('zellij', ['list-sessions', '-n'], { env, encoding: 'utf8' });
  return r.stdout.split('\n').map((l) => l.split(' ')[0] ?? '').filter(Boolean);
}
async function until(what: string, ok: () => boolean | Promise<boolean>, ms = 15_000): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await ok()) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`timed out: ${what}`);
}

interface SpikeState {
  readyState: string; scriptsAtStart: number; termSets: number; jsonSeen: number;
  wsMessages: number; wsClosed: number; lastMessageAt: number; keydowns: string[];
  values: { fontDelta: number; previewMode: string }; visibility: string[];
}
interface MainState {
  login: { status: number; cookie: string | null } | null;
  requests: { url: string; own: boolean; at: number; allowedAt: number | null }[];
  inputs: { view: string; type: string; key: string; meta: boolean }[];
  menu: string[];
}
const state = (page: Page): Promise<SpikeState> =>
  page.evaluate(() => (window as unknown as { __spike: SpikeState }).__spike);
const mainState = (app: ElectronApplication): Promise<MainState> =>
  app.evaluate(() => {
    const s = (globalThis as unknown as { spike: MainState }).spike;
    return { login: s.login, requests: s.requests, inputs: s.inputs, menu: s.menu };
  });

let app: ElectronApplication;
let token = '';
const pages: Record<string, Page> = {};

test.describe.configure({ mode: 'serial' });

test.beforeAll(async () => {
  writeFileSync(config, `web_server_port ${PORT}\nweb_sharing "on"\nshow_startup_tips false\nshow_release_notes false\n`);
  spawnSync('zellij', ['--config', config, 'web', '--daemonize'], { env, stdio: 'ignore', timeout: 20_000 });
  await until('web server', () => zellij('--config', config, 'web', '--status', '--timeout', '2').out.includes('online'));
  for (const s of SESSIONS.slice(0, 2)) zellij('attach', '--create-background', s);
  // spk2 prints every 5 s, so a connected view keeps getting messages.
  zellij('--session', 'spk2', 'action', 'write-chars', 'while :; do date; sleep 5; done');
  zellij('--session', 'spk2', 'action', 'write', '13');
  const made = zellij('web', '--create-token').out;
  const m = /^(token_\d+): (\S+)$/m.exec(made);
  if (!m?.[2] || !m[1]) throw new Error('no token');
  token = m[1];
  app = await electron.launch({
    args: ['test/spikes/electron/main.mjs'],
    env: { ...localEnvironment(process.env, homedir()), SPIKE_PORT: String(PORT), SPIKE_TOKEN: m[2], SPIKE_SESSIONS: SESSIONS.join(',') },
  });
  await until('all views', () => app.windows().length >= SESSIONS.length + 1, 30_000);
  for (const s of SESSIONS) {
    const page = app.windows().find((p) => p.url().endsWith(`/${s}`));
    if (page) pages[s] = page;
  }
});

test.afterAll(async () => {
  await app.close().catch(() => undefined);
  if (token) zellij('web', '--revoke-token', token);
  for (const s of SESSIONS) { zellij('kill-session', s); zellij('delete-session', '--force', s); }
  zellij('web', '--stop');
  rmSync(root, { recursive: true, force: true });
});

test('signs in with a cookie set in the host partition', async () => {
  const s = await mainState(app);
  expect(s.login?.status).toBe(200);
  expect(s.login?.cookie).toMatch(/HttpOnly/i);
  console.log('login cookie:', s.login?.cookie);
});

test('Playwright lists every view as a page', () => {
  console.log('pages:', app.windows().map((p) => p.url().replace(/^data:.*/, 'data:(app)')));
  for (const s of SESSIONS) expect(pages[s], s).toBeDefined();
});

test('the shims run before zellij\'s app.js and CSP does not stop them', async () => {
  const page = pages.spk1;
  if (!page) throw new Error('no spk1');
  await until('the client sets window.term', async () => (await state(page)).termSets > 0, 20_000);
  await until('socket messages', async () => (await state(page)).wsMessages > 0);
  const s = await state(page);
  console.log('shim state:', JSON.stringify({ ...s, keydowns: undefined }));
  expect(s.readyState).toBe('loading');
  expect(s.termSets).toBeGreaterThan(0);
  expect(s.jsonSeen).toBeGreaterThan(0);
  expect(s.values).toEqual({ fontDelta: 2, previewMode: 'option' });
  // A <script> added by the page itself is blocked by zellij's CSP: that is why the shims go
  // through executeInMainWorld.
  const inline = await page.evaluate(() => {
    const el = document.createElement('script');
    el.textContent = 'window.__inline = 1';
    document.head.append(el);
    return (window as unknown as { __inline?: number }).__inline ?? null;
  });
  expect(inline).toBeNull();
});

test('a reply handler answers through main', async () => {
  const page = pages.spk1;
  if (!page) throw new Error('no spk1');
  const reply = await page.evaluate(() => (window as unknown as { __spikeAsk: () => Promise<unknown> }).__spikeAsk());
  expect(reply).toEqual({ reply: 'from main', got: { row: 1, tokens: ['a'] } });
});

test('the web server starts a session it is asked for in its own socket folder', async () => {
  await until('spk3new listed', () => zellij('list-sessions', '-n').out.includes('spk3new'), 20_000);
  expect(userSessions()).not.toContain('spk3new');
});

test('the installed font is found by name', async () => {
  const page = pages.spk1;
  if (!page) throw new Error('no spk1');
  const f = await page.evaluate(() => (window as unknown as { __spikeFont: () => { named: number; serif: number } }).__spikeFont());
  console.log('font widths:', f);
  expect(f.named).not.toBe(f.serif);
});

test('a reload the page starts itself is caught, and the callback can wait', async () => {
  const page = pages.spk1;
  if (!page) throw new Error('no spk1');
  const before = (await mainState(app)).requests.length;
  await page.evaluate(() => { location.reload(); });
  await until('the reload', async () => (await mainState(app)).requests.length > before);
  await until('allowed', async () => (await mainState(app)).requests.at(-1)?.allowedAt != null);
  const r = (await mainState(app)).requests.at(-1);
  console.log('reload request:', r);
  expect(r?.own).toBe(false);
  const waited = (r?.allowedAt ?? 0) - (r?.at ?? 0);
  expect(waited).toBeGreaterThanOrEqual(250);
  await until('the client again', async () => (await state(page)).termSets > 0, 20_000);
});

test('the views make one picture of the window', async () => {
  const file = join(process.env.SPIKE_OUT ?? root, 'spike-b-window.png');
  const r = await app.evaluate(async (_e, f) => (globalThis as unknown as { spike: { capture: (f: string) => Promise<unknown> } }).spike.capture(f), file);
  console.log('capture:', r, file);
  expect(r).toMatchObject({ layers: 2 });
});

test('zellij\'s own reload after its server restarts is caught too', async () => {
  const before = (await mainState(app)).requests.length;
  zellij('web', '--stop');
  await new Promise((r) => setTimeout(r, 3000));
  spawnSync('zellij', ['--config', config, 'web', '--daemonize'], { env, stdio: 'ignore', timeout: 20_000 });
  let seen = false;
  try {
    await until('a reload', async () => (await mainState(app)).requests.slice(before).some((q) => !q.own), 45_000);
    seen = true;
  } catch { /* reported below */ }
  const restarted = Date.now();
  for (const name of SESSIONS) {
    const page = pages[name];
    if (!page) continue;
    await until(`${name} receiving again`, async () => ((await state(page).catch(() => null))?.lastMessageAt ?? 0) > restarted, 45_000)
      .catch(() => { console.log(`${name}: not receiving 45 s after the restart`); });
  }
  const reqs = (await mainState(app)).requests.slice(before);
  console.log('after restart:', JSON.stringify(reqs.map((q) => ({ url: q.url, own: q.own }))));
  expect(seen).toBe(true);
});

test('an overlay view takes keys and gives focus back', async () => {
  await app.evaluate(async () => { await (globalThis as unknown as { spike: { showOverlay: () => Promise<void> } }).spike.showOverlay(); });
  await until('overlay page', () => app.windows().some((p) => p.url().endsWith('overlay.html')));
  const overlay = app.windows().find((p) => p.url().endsWith('overlay.html'));
  if (!overlay) throw new Error('no overlay');
  await overlay.keyboard.type('abc');
  expect(await overlay.locator('#q').inputValue()).toBe('abc');
  await new Promise((r) => setTimeout(r, 300));
  const focus = await app.evaluate(() => {
    const s = (globalThis as unknown as { spike: { win: { isFocused: () => boolean }; overlay: { webContents: { isFocused: () => boolean } }; views: Record<string, { webContents: { isFocused: () => boolean } }> } }).spike;
    return { window: s.win.isFocused(), overlay: s.overlay.webContents.isFocused(), terminal: s.views.spk1?.webContents.isFocused() };
  });
  console.log('focus with the overlay up:', focus);
  await app.evaluate(() => { (globalThis as unknown as { spike: { hideOverlay: (n: string) => void } }).spike.hideOverlay('spk1'); });
  const back = await app.evaluate(() => (globalThis as unknown as { spike: { views: Record<string, { webContents: { isFocused: () => boolean } }> } }).spike.views.spk1?.webContents.isFocused());
  console.log('terminal focused after:', back);
});

test('which key presses reach before-input-event and the menu', async () => {
  const page = pages.spk1;
  if (!page) throw new Error('no spk1');
  const from = (await mainState(app)).inputs.length;
  await page.keyboard.press('x');
  await page.keyboard.press('Meta+K');
  await page.keyboard.down('Meta');
  await page.keyboard.up('Meta');
  await new Promise((r) => setTimeout(r, 500));
  const s = await mainState(app);
  const seen = s.inputs.slice(from).filter((i) => i.view === 'spk1').map((i) => `${i.type}:${i.key}${i.meta ? '+meta' : ''}`);
  console.log('before-input-event:', seen, 'menu:', s.menu, 'page keydowns:', (await state(page)).keydowns.slice(-4));
  expect((await state(page)).keydowns).toContain('x');
});

test('a hidden view is still connected after 10 minutes', async () => {
  test.skip(process.env.SPIKE_LONG !== '1', 'SPIKE_LONG=1 runs this one');
  test.setTimeout(13 * 60_000);
  const page = pages.spk2;
  if (!page) throw new Error('no spk2');
  const start = await state(page);
  await new Promise((r) => setTimeout(r, 10 * 60_000));
  const s = await state(page);
  const vis = await page.evaluate(() => document.visibilityState);
  console.log('hidden view:', { visibility: vis, messagesBefore: start.wsMessages, messagesAfter: s.wsMessages, closed: s.wsClosed, lastMessageAgoMs: Date.now() - s.lastMessageAt });
  expect(s.wsClosed).toBe(start.wsClosed);
  expect(Date.now() - s.lastMessageAt).toBeLessThan(20_000);
});
