// The sidebar's clicks and menus, and the detail's panels for a host without zellij and for a
// session started with web sharing off, with 0.2's demo data. Main's side of each (the menu
// shown, the install, the attach) is in test/e2e/sidebar-menus.spec.ts and test/app.

import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import type { AgentRow, HostRow, SessionRow, Snapshot } from '../../src/core/api';
import { hostPanelTexts, refusedTexts, zellijInstallNote } from '../../src/core/detail';
import { nameForDisplayPath } from '../../src/core/session-name';
import { GPU, SERVER } from '../../src/renderer/demo/fixtures';
import { launchDemo, type DemoApp } from './demo';

let d: DemoApp;
test.beforeAll(async () => { d = await launchDemo(); });
test.afterAll(async () => { await d.close(); });

const api = { host: SERVER, name: nameForDisplayPath('~/code/api') };
const zm = { host: SERVER, name: nameForDisplayPath('~/code/zellij-manager') };
const dev = { host: SERVER, name: 'dev' };
// host-setup.ts, which has the version, loads its scripts the way only Vite can.
const install = /^Install zellij \d/;

/** The snapshot with one host changed. */
const withHost = (s: Snapshot, id: string, f: (h: HostRow) => HostRow): Snapshot =>
  ({ ...s, hosts: s.hosts.map((h) => (h.id === id ? f(h) : h)) });
/** The snapshot with one session row changed. */
const withRow = (s: Snapshot, ref: { host: string; name: string }, f: (r: SessionRow) => SessionRow): Snapshot =>
  withHost(s, ref.host, (h) => ({ ...h, sessions: h.sessions.map((r) => (r.ref.name === ref.name ? f(r) : r)) }));

test('a click on a session selects it and gives focus back; a right-click asks for its menu', async () => {
  await d.open();
  await d.page.getByRole('button', { name: 'api', exact: true }).click();
  expect(await d.sent()).toEqual([{ kind: 'select', ref: api }]);
  expect(await d.requests()).toEqual([{ kind: 'restoreFocus' }]);
  await d.page.getByRole('button', { name: 'zellij-manager', exact: true }).click({ button: 'right' });
  expect((await d.requests()).at(-1)).toEqual({ kind: 'menu', menu: { kind: 'session', ref: zm } });
  // The selected session lists its agents; each has its own menu.
  await d.page.getByRole('button', { name: 'Codex', exact: true }).click({ button: 'right' });
  expect((await d.requests()).at(-1)).toEqual({ kind: 'menu', menu: { kind: 'agent', host: SERVER, session: api.name, paneID: 4, where: 'line' } });
  expect((await d.sent()).length).toBe(1);
});

test("a host's ⋯ opens its menu below the button; its right-click at the pointer", async () => {
  await d.open();
  const button = d.page.getByRole('button', { name: 'server actions' });
  await d.page.getByRole('region', { name: 'server' }).locator('.host-head').hover();
  await button.click();
  const box = await button.boundingBox();
  const r = (await d.requests()).at(-1);
  expect(r).toMatchObject({ kind: 'menu', menu: { kind: 'host', host: SERVER } });
  expect(r?.kind === 'menu' ? r.at : null).toEqual({ x: box?.x, y: (box?.y ?? 0) + (box?.height ?? 0) + 2 });
  await d.page.getByRole('region', { name: 'gpu-box' }).locator('.host-head').click({ button: 'right' });
  expect((await d.requests()).at(-1)).toEqual({ kind: 'menu', menu: { kind: 'host', host: GPU } });
});

test('Waiting on you: a click goes to the agent; a finished one can be dismissed', async () => {
  await d.open();
  await d.page.getByRole('button', { name: 'Claude needs you' }).click();
  expect((await d.sent()).at(-1)).toEqual({ kind: 'focusAgent', host: SERVER, session: api.name, paneID: 2 });
  // One waiting on you has no Dismiss: it goes when it is answered.
  await expect(d.page.getByRole('button', { name: 'Claude needs you' }).getByTitle('Dismiss')).toHaveCount(0);
  // It shows on hover, in place of the time.
  const done = d.page.getByRole('button', { name: 'agy finished' });
  await done.hover();
  await done.getByTitle('Dismiss').click();
  expect((await d.sent()).at(-1)).toEqual({ kind: 'markSeen', host: SERVER, session: zm.name, paneID: 1 });
  expect((await d.sent()).filter((i) => i.kind === 'focusAgent')).toHaveLength(1);
});

test('a host without zellij: Install, its progress, and a system with no build', async () => {
  await d.open();
  const train = { host: GPU, name: nameForDisplayPath('~/train') };
  const missing = (h: HostRow): HostRow => ({
    ...h, state: { kind: 'failed', message: 'zellij isn’t installed on gpu-box.' }, zellijProblem: 'missing', canInstallZellij: true,
  });
  await d.set(withHost({ ...await d.snapshot(), selection: train }, GPU, missing));
  await expect(d.page.getByText(hostPanelTexts.needsZellij('gpu-box'))).toBeVisible();
  await expect(d.page.getByText(zellijInstallNote(false))).toBeVisible();
  await d.page.getByRole('button', { name: install }).click();
  expect(await d.sent()).toEqual([{ kind: 'install', host: GPU, agent: null }]);

  await d.set(withHost(await d.snapshot(), GPU, (h) => ({ ...h, installing: 'zellij' })));
  await expect(d.page.locator('main').getByText('Installing zellij…')).toBeVisible();
  await expect(d.page.getByRole('button', { name: install })).toHaveCount(0);

  await d.set(withHost(await d.snapshot(), GPU, (h) => ({ ...h, installing: null, canInstallZellij: false, system: 'FreeBSD amd64' })));
  await expect(d.page.getByText(hostPanelTexts.noBuild('FreeBSD amd64'))).toBeVisible();
  await d.page.getByRole('button', { name: 'Retry Now' }).click();
  expect((await d.sent()).at(-1)).toEqual({ kind: 'reconnect', host: GPU });
});

test('a session with web sharing off: Turn On Sharing, and doing it by hand', async () => {
  await d.open();
  const refused = (r: SessionRow): SessionRow => ({ ...r, refused: true, attach: { command: 'zellij attach dev', clients: 0 } });
  await d.set(withRow({ ...await d.snapshot(), selection: dev }, dev, refused));
  await expect(d.page.getByText(refusedTexts.why)).toBeVisible();
  await expect(d.page.getByText(refusedTexts.how(0))).toBeVisible();
  await expect(d.page.getByRole('button', { name: 'dev', exact: true }).getByTitle(/Web sharing is off/)).toBeVisible();
  await d.page.getByRole('button', { name: 'Turn On Sharing' }).click();
  expect((await d.requests()).at(-1)).toEqual({ kind: 'turnOnSharing', ref: dev });

  // By hand: the command, to open in a terminal or copy.
  await expect(d.page.getByText('zellij attach dev')).toHaveCount(0);
  await d.page.getByRole('button', { name: 'Do it by hand' }).click();
  await expect(d.page.getByRole('button', { name: 'Do it by hand' })).toHaveAttribute('aria-expanded', 'true');
  await expect(d.page.getByText(refusedTexts.openIt(0))).toBeVisible();
  await expect(d.page.locator('.command')).toHaveText('zellij attach dev');
  await d.page.getByRole('button', { name: 'Open in Terminal' }).click();
  await d.page.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(d.page.getByRole('button', { name: 'Copied' })).toBeVisible();
  await expect(d.page.getByRole('button', { name: 'Copy', exact: true })).toBeVisible({ timeout: 3000 });
  await d.page.getByRole('button', { name: 'Try Again' }).click();
  expect(await d.sent()).toEqual([
    { kind: 'openInTerminal', ref: dev }, { kind: 'copyAttachCommand', ref: dev }, { kind: 'tryAgain', ref: dev },
  ]);

  // While it is turned on, and after a try that left it off with a terminal attached.
  await d.set(withRow(await d.snapshot(), dev, (r) => ({ ...r, sharing: true, shareTried: true })));
  await expect(d.page.getByRole('button', { name: 'Turning On Sharing…' })).toBeDisabled();
  await expect(d.page.getByText(refusedTexts.stillOff)).toHaveCount(0);
  await d.set(withRow(await d.snapshot(), dev, (r) => ({ ...r, sharing: false, attach: { command: 'zellij attach dev', clients: 1 } })));
  await expect(d.page.getByText(refusedTexts.stillOff)).toBeVisible();
  await expect(d.page.getByText(refusedTexts.how(1))).toBeVisible();
  await expect(d.page.getByText('In the terminal attached to it, press')).toBeVisible();
  await expect(d.page.getByRole('button', { name: 'Open in Terminal' })).toHaveCount(0);
});

test('a conversation’s line: a chat mark and its agent alone, so a long title keeps room at the narrowest, waiting on you; the summary line too', async () => {
  await d.open();
  const tab: AgentRow = {
    paneID: -1, tabID: -1, agent: 'agy', title: 'Antigravity conversation', label: 'Fix the sidebar rows so long titles fit', topic: null,
    tabName: '', shown: false, state: 'needsYou', message: 'Allow Bash: npm test?', since: Date.now() - 2 * 60_000, waiting: true,
  };
  const narrow = (x: Snapshot): Snapshot => ({ ...x, settings: { ...x.settings, sidebarWidth: 200 } });
  // Not selected: its session's summary line.
  await d.set(narrow(withRow(await d.snapshot(), dev, (r) => ({ ...r, agents: [tab] }))));
  const summary = d.page.locator('.session').filter({ has: d.page.getByText('dev', { exact: true }) }).locator('.summary');
  await expect(summary.locator('.chat-mark')).toHaveCount(1);
  await expect(summary).toHaveText('Antigravity · Fix the sidebar rows so long titles fit');
  // Selected: its own line, the state word giving way before the title.
  await d.set(narrow({ ...await d.snapshot(), selection: dev }));
  const line = d.page.getByRole('button', { name: 'Antigravity · Fix the sidebar rows so long titles fit, conversation' });
  await expect(line.locator('.agent-title')).toHaveText('Antigravity');
  await expect(line.locator('.chat-mark')).toHaveCount(1);
  await expect(line).toHaveAttribute('title', 'Antigravity conversation · Fix the sidebar rows so long titles fit\nAllow Bash: npm test?');
  const width = async (sel: string) => (await line.locator(sel).boundingBox())?.width ?? 0;
  expect(await width('.agent-label')).toBeGreaterThan(40);
  expect(await width('.agent-state')).toBeLessThan(await width('.agent-label'));
  await d.page.locator('.sidebar').screenshot({ path: join(import.meta.dirname, '../../test-results/pictures/sidebar-conversation-narrow.png') });
});

