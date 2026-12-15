// Attention in the real app, on This Mac in the test profile: an agent that needs you is posted
// (the test profile records notifications and the badge instead of using Notification Center and
// the Dock), shows in Waiting on you, and ⌘J goes to it; a click on its notification shows the
// window and goes to it too. Waking the Mac and the network coming back reach the store.

import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Store } from '../../src/app/store';
import { localEnvironment } from '../../src/core/environment';
import { agentFree } from '../support/agent-free';
import { testProfile } from '../../src/core/profile';
import type { Menus } from '../../src/main/menu';
import type { MainPlatform, Recorded } from '../../src/main/platform';
import type { AppWindow } from '../../src/main/window';
import { launchApp, printLogsOnFailure, type TestApp } from './app';
import { until } from './throwaway-zellij';

const MAC = randomUUID().toUpperCase();
interface TesseraTest { store: Store; window: AppWindow; menus: Menus; recorded: Recorded; platform: MainPlatform }
let t: TestApp | undefined;
printLogsOnFailure(() => t);
const a = (): TestApp => { if (t === undefined) throw new Error('not launched'); return t; };
/**
 * Sessions no window shows, as an agent's usually is when it needs you: in a session on screen,
 * zellij counts a new pane as seen, and its notification never comes.
 */
const name = 'zm-attention';
let config = '';

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  test.setTimeout(120_000);
  t = await launchApp({ state: JSON.stringify({ hosts: [{ id: MAC, name: 'This Mac', kind: 'local' }], folders: {} }) });
  // A session takes web_sharing from the config it starts with; without it, it refuses the client.
  config = join(t.root, 'attention.kdl');
  writeFileSync(config, `web_server_port ${String(t.port)}\nweb_sharing "on"\nshow_startup_tips false\nshow_release_notes false\n`);
  await until('This Mac ready', () => a().app.evaluate(() =>
    (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.hosts[0]?.state.kind === 'ready'), 60_000);
});
// Closing the app kills the test profile's sessions.
test.afterAll(async () => { await t?.close(); });

const snap = () => a().app.evaluate(() => {
  const s = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.snapshot();
  return { selection: s.selection, waiting: s.waiting, badge: s.badge, alert: s.alert };
});
/**
 * Whether the app's terminal is in the session and on the agent's pane, as zellij lists its
 * clients: a session that turned the web client away has none.
 */
const onAgent = (session: string, paneID: number) => sh(`zellij --session '${session}' action list-clients`)
  .split('\n').slice(1).some((l) => l.trim().split(/\s+/)[1] === `terminal_${String(paneID)}`);
const win = () => a().app.evaluate(() => {
  const w = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.window.win;
  return { visible: w.isVisible(), minimized: w.isMinimized() };
});
/** A session no window shows, shared with the web client. */
const background = (session: string) => sh(`zellij --config '${config}' attach --create-background '${session}'`);
const recorded = () => a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.recorded);
const dispatch = (i: Parameters<Store['dispatch']>[0]) =>
  a().app.evaluate((_e, i) => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.dispatch(i), i);
const click = (id: string) => a().app.evaluate((_e, id) => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.menus.click(id), id);

/** sh in the test's HOME, with zellij in the test profile's socket folder. */
const sh = (script: string) => {
  const env = agentFree({ ...localEnvironment(process.env, a().home, testProfile(a().root, a().port).zellijSocketDir ?? undefined), HOME: a().home, TERM: 'xterm-256color' }, a().root);
  const r = spawnSync('sh', ['-c', script], { env, encoding: 'utf8', timeout: 20_000, stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.status !== 0) throw new Error(`sh failed: ${script}\n${r.stderr}`);
  return `${r.stdout}${r.stderr}`;
};

/**
 * A stand-in for Claude Code (zellij knows an agent by its command's name) that needs you once
 * `go` exists: an agent first seen already needing you is no news, so it is seen idle first.
 */
const fakeAgent = (go: string, tag: string): string => {
  // One script each: sh reads a script as it runs, so the first agent's mustn't be rewritten.
  const bin = join(a().home, 'bin', tag);
  mkdirSync(bin, { recursive: true });
  const f = join(bin, 'claude');
  writeFileSync(f, `#!/bin/sh\nwhile [ ! -e '${go}' ]; do sleep 0.2; done\nprintf '\\033]9;%s\\007' 'Allow Bash?'\nsleep 600\n`);
  chmodSync(f, 0o755);
  return f;
};

/** Starts an agent in a session, away from the screen, and waits until it needs you. */
const agentNeedsYou = async (tag: string, session = name): Promise<void> => {
  const go = join(a().home, `go-${tag}`);
  const agent = fakeAgent(go, tag);
  const agents = () => a().app.evaluate((_e, name) => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.snapshot()
    .hosts[0]?.sessions.find((r) => r.ref.name === name)?.agents.length ?? 0, session);
  const before = await agents();
  // A session just made has only its plugins for a moment, and zellij drops a pane asked for then.
  await until('the session\'s shell', () => sh(`zellij --session '${session}' action list-panes --json --all`).includes('"is_plugin": false'), 20_000);
  sh(`zellij --session '${session}' action new-pane --name '${tag}' -- '${agent}'`);
  // Seen idle first: an agent first seen already needing you is no news (0.2's rule).
  await until('the agent', async () => (await agents()) > before, 30_000);
  sh(`touch '${go}'`);
  await until('the agent to need you', async () => (await snap()).waiting.length === 1, 30_000);
};

test('an agent that needs you is posted, badged and waiting; ⌘J goes to it', async () => {
  test.setTimeout(120_000);
  background(name);
  // Nobody is waiting: ⌘J is disabled, and a click does nothing.
  expect(await click('session.nextWaiting')).toBe(false);

  await agentNeedsYou('one');
  const s = await snap();
  expect(s.badge).toBe(1);
  const r = await recorded();
  expect(r.posted.map((n) => [n.title, n.body, n.sound, n.session])).toEqual([['Claude needs you', 'Allow Bash?', true, name]]);
  expect(r.posted[0]?.subtitle).toMatch(/ — This Mac$/);
  expect(r.badges.at(-1)).toBe(1);
  await expect(a().page.getByRole('region', { name: 'Waiting on you' })).toBeVisible();

  expect(await click('session.nextWaiting')).toBe(true);
  await until('selected', async () => (await snap()).selection?.name === name);
  expect((await recorded()).withdrawn).toContain(r.posted[0]?.key);
  const paneID = r.posted[0]?.paneID ?? -1;
  await until("the app's terminal on the agent", () => onAgent(name, paneID), 20_000);
  await until('seen', async () => (await snap()).waiting.length === 0, 20_000);
  expect((await recorded()).badges.at(-1)).toBe(0);
  await expect(a().page.getByRole('region', { name: 'Waiting on you' })).toHaveCount(0);
});

test('a click on a notification shows the window and goes to its agent', async () => {
  test.setTimeout(120_000);
  const other = 'zm-notify';
  background(other);
  await dispatch({ kind: 'select', ref: null });
  await a().app.evaluate(() => { (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.window.win.hide(); });
  const before = (await recorded()).posted.length;
  await agentNeedsYou('two', other);
  const n = (await recorded()).posted[before];
  if (n === undefined) throw new Error('nothing posted');
  expect([n.body, n.session]).toEqual(['Allow Bash?', other]);
  const clickIt = () => a().app.evaluate((_e, n) => { (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.platform.notificationClicked(n); }, n);
  expect((await win()).visible).toBe(false);
  await clickIt();
  expect((await win()).visible).toBe(true);
  await until('selected', async () => (await snap()).selection?.name === other);
  await until("the app's terminal on the agent", () => onAgent(other, n.paneID), 20_000);
  await until('seen', async () => (await snap()).waiting.length === 0, 20_000);

  // In the Dock, it comes out of it.
  await a().app.evaluate(() => { (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.window.win.minimize(); });
  await until('minimised', async () => (await win()).minimized, 5000);
  await clickIt();
  await until('out of the Dock', async () => { const w = await win(); return w.visible && !w.minimized; }, 5000);
});

test('waking the Mac and the network coming back check the hosts, which stay ready', async () => {
  // Each host's wake counted, as the store calls it.
  await a().app.evaluate(() => {
    const h = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.hosts[0];
    if (h === undefined) return;
    const g = globalThis as unknown as { wakes: number };
    g.wakes = 0;
    const wake = h.wake.bind(h);
    h.wake = () => { g.wakes += 1; wake(); };
  });
  const wakes = () => a().app.evaluate(() => (globalThis as unknown as { wakes: number }).wakes);
  // Electron's own event, as macOS sends it; the store waits 2 s for the Mac to settle.
  await a().app.evaluate(({ powerMonitor }) => { powerMonitor.emit('resume'); });
  expect(await wakes()).toBe(0);
  await until('the host checked after waking', async () => (await wakes()) === 1, 5000);
  // Main calls this when `net.isOnline` comes back, which a test can't fake.
  await a().app.evaluate(() => { (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.networkChanged(); });
  expect(await wakes()).toBe(1);
  await until('the host checked after the network', async () => (await wakes()) === 2, 5000);
  // Once each, and the host is still ready.
  await new Promise((r) => setTimeout(r, 3000));
  expect(await wakes()).toBe(2);
  expect(await a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.hosts[0]?.state.kind)).toBe('ready');
  expect((await snap()).alert).toBeNull();
});
