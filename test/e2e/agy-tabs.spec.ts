// agy tabs in the real app, on This Mac in the test profile, with the fake ACP agent as `agy`
// (test/support/fake-acp.mjs) put first on the test HOME's PATH: never a real agy, never a
// model, nothing in ~/.gemini. A tab made; a prompt answered; a permission approved once;
// prompts queued while a turn runs, one edited, one sent now (the turn stopped first); a turn
// stopped; the app quit and started again with the session loaded.

import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Store } from '../../src/app/store';
import { nameForDisplayPath } from '../../src/core/session-name';
import type { ConversationView } from '../../src/main/conversation-view';
import { launchApp, printLogsOnFailure, type TestApp } from './app';
import { until } from './throwaway-zellij';

const MAC = randomUUID().toUpperCase();
const fake = join(import.meta.dirname, '../support/fake-acp.mjs');
interface TesseraTest { store: Store; conversation: ConversationView }
let t: TestApp | undefined;
printLogsOnFailure(() => t);
const a = (): TestApp => { if (t === undefined) throw new Error('not launched'); return t; };
const proj = nameForDisplayPath('~/proj');
const ref = { host: MAC, name: proj };

/** The fake as `agy`, first on the PATH the app's shell finds, keeping its sessions in the test HOME. */
function withFakeAgy(home: string): void {
  mkdirSync(join(home, 'fakebin'));
  mkdirSync(join(home, 'proj'));
  writeFileSync(join(home, 'fakebin/agy'), [
    '#!/bin/sh',
    'export FAKE_ACP_STATE="$HOME/agy-sessions.json" FAKE_ACP_LOG="$HOME/agy.log"',
    `exec ${JSON.stringify(process.execPath)} ${JSON.stringify(fake)} "$@"`,
    '',
  ].join('\n'));
  chmodSync(join(home, 'fakebin/agy'), 0o755);
  writeFileSync(join(home, '.zshrc'), 'export PATH="$HOME/fakebin:$PATH"\n');
  writeFileSync(join(home, '.bashrc'), 'export PATH="$HOME/fakebin:$PATH"\n');
}

const ready = () => until('This Mac ready', () => a().app.evaluate(() =>
  (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.hosts[0]?.state.kind === 'ready'), 60_000);

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  test.setTimeout(120_000);
  t = await launchApp({
    state: JSON.stringify({ hosts: [{ id: MAC, name: 'This Mac', kind: 'local' }], folders: { [MAC]: [{ path: '~/proj', lastOpened: null }] } }),
    prepareHome: withFakeAgy,
  });
  await ready();
});
test.afterAll(async () => { await t?.close(); });

const dispatch = (i: unknown) => a().app.evaluate(async (_e, x) => {
  await (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.dispatch(x as Parameters<Store['dispatch']>[0]);
}, i);
const row = () => a().app.evaluate((_e, r) => {
  const s = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.snapshot();
  const found = s.hosts.find((h) => h.id === r.host)?.sessions.find((x) => x.ref.name === r.name);
  return { tabs: found?.agentTabs ?? [], shownTab: found?.shownTab ?? null, alert: s.alert, selection: s.selection };
}, ref);
const viewShown = () => a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.conversation.view.getVisible());
const log = (): string => (existsSync(join(a().home, 'agy.log')) ? readFileSync(join(a().home, 'agy.log'), 'utf8') : '');

async function conversationPage(): Promise<Page> {
  let p: Page | undefined;
  await until('the conversation page', () => { p = a().app.windows().find((w) => w.url().endsWith('/conversation.html')); return p !== undefined; }, 20_000);
  if (p === undefined) throw new Error('no conversation page');
  return p;
}

test('an agy tab: made in the session over ACP, shown in place of its terminal, the fake answering', async () => {
  test.setTimeout(90_000);
  await dispatch({ kind: 'newConversation', ref, agent: 'agy' });
  expect((await row()).alert).toBeNull();
  expect(await row()).toMatchObject({ tabs: [{ number: 1, kind: 'agy', title: '' }], shownTab: 1, selection: ref });
  expect(await viewShown()).toBe(true);
  const page = await conversationPage();
  await expect(page.locator('.c-title')).toHaveText('New Antigravity conversation');
  await expect(page.locator('.c-where')).toHaveText('Antigravity · ~/proj · This Mac');
  // The fake, not a real agy: its log has the app's hello, and the session made in the folder.
  expect(log()).toContain('"method":"initialize","params":{"protocolVersion":1,"clientCapabilities":{"fs":{"readTextFile":false,"writeTextFile":false},"terminal":false}');
  expect(log()).toContain(`"method":"session/new","params":{"cwd":${JSON.stringify(join(a().home, 'proj'))},"mcpServers":[]}`);

  const box = page.locator('.c-input');
  await expect(box).toHaveAttribute('placeholder', 'Ask Antigravity');
  await box.pressSequentially('hello');
  await box.press('Enter');
  await expect(page.locator('.c-md').last()).toHaveText('Hello from the fake.');
  await expect(page.locator('.c-title')).toHaveText('hello');
  expect((await row()).tabs[0]?.title).toBe('hello');
  await expect(a().page.getByRole('button', { name: 'Antigravity · hello, conversation' })).toBeVisible();
});

test('a permission asked, approved once with ⌘Return: the agent’s allow_once option, not its “always”', async () => {
  test.setTimeout(90_000);
  const page = await conversationPage();
  const box = page.locator('.c-input');
  await box.pressSequentially('run: touch made-by-test');
  await box.press('Enter');
  const bar = page.locator('.c-ask');
  await expect(bar.locator('.c-ask-title')).toHaveText('Run touch made-by-test?');
  await expect(bar.locator('dl')).toContainText('HostThis Mac');
  expect((await row()).tabs[0]).toMatchObject({ waiting: true, state: 'needsYou' });
  // ⌘Return from the empty composer, once the buttons are armed (the Codex test clicks).
  await expect(bar.getByRole('button', { name: 'Approve Once' })).toBeEnabled();
  await box.press('Meta+Enter');
  await expect(page.locator('.c-md').last()).toHaveText('Ran it.');
  await expect(bar).toHaveCount(0);
  expect(log()).toContain('"result":{"outcome":{"outcome":"selected","optionId":"allow_once-id"}}');
});

test('while a turn runs a prompt is queued; Edit takes one back; Send Now stops the turn and sends it once agy has stopped', async () => {
  test.setTimeout(90_000);
  const page = await conversationPage();
  const box = page.locator('.c-input');
  await box.pressSequentially('slow');
  await box.press('Enter');
  await expect(page.locator('.c-md').last()).toContainText('Tick 1.');
  await expect(box).toHaveAttribute('placeholder', 'Queue a prompt for Antigravity');
  for (const p of ['hello', 'and then this']) { await box.pressSequentially(p); await box.press('Enter'); }
  const rows = page.locator('.c-queued');
  await expect(rows.locator('.c-queued-text')).toHaveText(['hello', 'and then this']);
  expect((await row()).alert).toBeNull();
  await rows.nth(1).getByRole('button', { name: 'Edit' }).click();
  await expect(box).toHaveValue('and then this');
  await expect(rows.locator('.c-queued-text')).toHaveText(['hello']);
  await box.fill('');
  await rows.first().getByRole('button', { name: 'Send Now' }).click();
  // Stopped, then sent: its own turn, answered.
  await expect(page.locator('.c-turn').nth(2).locator('.c-end')).toHaveText('Stopped.');
  await expect(page.locator('.c-turn')).toHaveCount(4);
  await expect(page.locator('.c-turn').last().locator('.c-md')).toHaveText('Hello from the fake.');
  await expect(page.locator('.c-queue')).toHaveCount(0);
  expect((await row()).alert).toBeNull();
  expect(log()).toContain('"method":"session/cancel"');
  expect(log().split('\n').filter((l) => l.startsWith('in ') && l.includes('"method":"session/prompt"'))).toHaveLength(4);
});

test('Esc stops a turn; what is queued holds, and goes with Send Now', async () => {
  test.setTimeout(90_000);
  const page = await conversationPage();
  const box = page.locator('.c-input');
  await box.pressSequentially('slow');
  await box.press('Enter');
  await expect(page.locator('.c-md').last()).toContainText('Tick 1.');
  await box.pressSequentially('hello');
  await box.press('Enter');
  await box.press('Escape');
  await expect(page.locator('.c-end').last()).toHaveText('Stopped.');
  await expect(page.locator('.c-queue-note')).toHaveText('Held, as the last turn was stopped.');
  await page.locator('.c-queued').first().getByRole('button', { name: 'Send Now' }).click();
  await expect(page.locator('.c-turn')).toHaveCount(6);
  await expect(page.locator('.c-turn').last().locator('.c-md')).toHaveText('Hello from the fake.');
  await expect(page.locator('.c-queue')).toHaveCount(0);
});

test('the app quit and started again: the tab is back, its session loaded, and it takes a prompt', async () => {
  test.setTimeout(150_000);
  const was = a();
  await was.quit();
  t = undefined;
  // The fake ended with the app. Its ids carry its pid ("sess-<pid>-1").
  const before = readFileSync(join(was.home, 'agy.log'), 'utf8');
  const pids = new Set([...before.matchAll(/"(?:sess|call)-(\d+)-\d+"/g)].map((m) => Number(m[1])));
  expect(pids.size).toBeGreaterThan(0);
  for (const pid of pids) expect(() => process.kill(pid, 0), `fake agy ${String(pid)} still running`).toThrow();
  t = await launchApp({ again: was });
  await ready();
  expect((await row()).tabs).toMatchObject([{ number: 1, kind: 'agy', title: 'hello' }]);
  // A session lists its agents' lines when it is selected.
  await dispatch({ kind: 'select', ref });
  await a().page.getByRole('button', { name: 'Antigravity · hello, conversation' }).click();
  await until('the conversation shown', async () => (await row()).shownTab === 1 && await viewShown());
  const page = await conversationPage();
  // agy's replay of the session: every turn, with the command it ran.
  await expect(page.locator('.c-turn')).toHaveCount(6);
  await expect(page.locator('.c-md').first()).toHaveText('Hello from the fake.');
  await expect(page.locator('.c-command')).toHaveCount(1);
  expect(log().slice(before.length)).toContain('"method":"session/load"');
  const box = page.locator('.c-input');
  await box.pressSequentially('again');
  await box.press('Enter');
  await expect(page.locator('.c-turn')).toHaveCount(7);
  await expect(page.locator('.c-md').last()).toHaveText('Hello from the fake.');
});

test('agy gone when the app starts: the tab says so and offers Start Again, which finds it once it is back', async () => {
  test.setTimeout(150_000);
  const was = a();
  await was.quit();
  t = undefined;
  const agy = join(was.home, 'fakebin/agy');
  renameSync(agy, `${agy}.off`);
  t = await launchApp({ again: was });
  await ready();
  await dispatch({ kind: 'select', ref });
  await a().page.getByRole('button', { name: 'Antigravity · hello, conversation' }).click();
  await until('the conversation shown', async () => (await row()).shownTab === 1 && await viewShown());
  const page = await conversationPage();
  const note = page.locator('.c-link');
  await expect(note).toContainText('isn\'t installed on This Mac');
  const launches = () => a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.hosts[0]?.launches.agy);
  expect(await launches()).toBe(false);
  renameSync(`${agy}.off`, agy);
  // Its only tab: nothing else to ask about.
  await note.getByRole('button', { name: 'Start Again' }).click();
  await expect(note).toHaveCount(0);
  await expect(page.locator('.c-turn')).toHaveCount(7);
  expect(await launches()).toBe(true);
  const box = page.locator('.c-input');
  await box.pressSequentially('hello');
  await box.press('Enter');
  await expect(page.locator('.c-turn')).toHaveCount(8);
  await expect(page.locator('.c-md').last()).toHaveText('Hello from the fake.');
});
