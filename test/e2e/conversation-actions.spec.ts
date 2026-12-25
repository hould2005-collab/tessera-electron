// Copy, ⌘F, Jump to the End, Edit (and an edit left open as a turn starts) and Branch in a
// Codex tab of the real app, on This Mac in the test profile, with the fake app-server as
// `codex` (test/support/fake-codex.mjs): never a real Codex. What Copy copies is read from the
// recorded clipboard, never the Mac's; what Edit and Branch did to Codex's record, from the
// fake's own file. Each comes from a click or Return, as main asks.

import { randomUUID } from 'node:crypto';
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Recorded } from '../../src/main/platform';
import type { Store } from '../../src/app/store';
import { nameForDisplayPath } from '../../src/core/session-name';
import { launchApp, printLogsOnFailure, type TestApp } from './app';
import { until } from './throwaway-zellij';

const MAC = randomUUID().toUpperCase();
const fake = join(import.meta.dirname, '../support/fake-codex.mjs');
interface TesseraTest { store: Store; recorded: Recorded }
let t: TestApp | undefined;
printLogsOnFailure(() => t);
const a = (): TestApp => { if (t === undefined) throw new Error('not launched'); return t; };
const ref = { host: MAC, name: nameForDisplayPath('~/proj') };

/** The fake as `codex`, first on the PATH the app's shell finds, keeping its threads in the test HOME. */
function withFakeCodex(home: string): void {
  mkdirSync(join(home, 'fakebin'));
  mkdirSync(join(home, 'proj'));
  writeFileSync(join(home, 'fakebin/codex'), [
    '#!/bin/sh',
    'export FAKE_CODEX_STATE="$HOME/codex-threads.json" FAKE_CODEX_LOG="$HOME/codex.log" FAKE_CODEX_VERSION=0.0.0-fake',
    `exec ${JSON.stringify(process.execPath)} ${JSON.stringify(fake)} "$@"`,
    '',
  ].join('\n'));
  chmodSync(join(home, 'fakebin/codex'), 0o755);
  writeFileSync(join(home, '.zshrc'), 'export PATH="$HOME/fakebin:$PATH"\n');
  writeFileSync(join(home, '.bashrc'), 'export PATH="$HOME/fakebin:$PATH"\n');
}

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  test.setTimeout(120_000);
  t = await launchApp({
    state: JSON.stringify({ hosts: [{ id: MAC, name: 'This Mac', kind: 'local' }], folders: { [MAC]: [{ path: '~/proj', lastOpened: null }] } }),
    prepareHome: withFakeCodex,
  });
  await until('This Mac ready', () => a().app.evaluate(() =>
    (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.hosts[0]?.state.kind === 'ready'), 60_000);
});
test.afterAll(async () => { await t?.close(); });

const dispatch = (i: unknown) => a().app.evaluate(async (_e, x) => {
  await (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.dispatch(x as Parameters<Store['dispatch']>[0]);
}, i);
const row = () => a().app.evaluate((_e, r) => {
  const s = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.snapshot();
  const found = s.hosts.find((h) => h.id === r.host)?.sessions.find((x) => x.ref.name === r.name);
  return { tabs: found?.agentTabs ?? [], shownTab: found?.shownTab ?? null, alert: s.alert };
}, ref);
const clipboard = () => a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.recorded.clipboard);
/** usage.json's counts of what this page did, and how. */
const counted = () => a().app.evaluate(() => Object.fromEntries(Object.entries((globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.usage.counts)
  .filter(([id]) => id.startsWith('conversation.'))));
/** The fake's record of its threads: each one's prompts, turn by turn, and what it was copied from. */
const record = () => {
  const threads = JSON.parse(readFileSync(join(a().home, 'codex-threads.json'), 'utf8')) as Record<string, { forkedFrom?: string; turns: { items: { type: string; text?: string }[] }[] }>;
  return Object.fromEntries(Object.entries(threads).map(([id, x]) => [id, {
    forkedFrom: x.forkedFrom ?? null, prompts: x.turns.map((u) => u.items.filter((i) => i.type === 'userMessage').map((i) => i.text).join(' ')),
  }]));
};
const asked = (method: string): number => readFileSync(join(a().home, 'codex.log'), 'utf8').split('\n').filter((x) => x.startsWith('in ') && x.includes(`"method":"${method}"`)).length;

async function conversationPage(): Promise<Page> {
  let p: Page | undefined;
  await until('the conversation page', () => { p = a().app.windows().find((w) => w.url().endsWith('/conversation.html')); return p !== undefined; }, 20_000);
  if (p === undefined) throw new Error('no conversation page');
  return p;
}

/** A prompt from the composer, and its turn over. */
async function prompt(page: Page, text: string, turns: number): Promise<void> {
  const box = page.locator('.c-composer .c-input');
  await box.pressSequentially(text);
  await box.press('Enter');
  await expect(page.locator('.c-turn')).toHaveCount(turns);
  await expect(page.locator('.c-working')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('.c-turn').last().locator('.c-agent')).toHaveCount(1);
}

test("Copy: an agent's message as its Markdown, and a block of code in it, onto the clipboard", async () => {
  test.setTimeout(90_000);
  await dispatch({ kind: 'newConversation', ref, agent: 'codex' });
  expect((await row()).alert).toBeNull();
  const page = await conversationPage();
  await prompt(page, 'code', 1);
  const agent = page.locator('.c-agent').last();
  await agent.hover();
  await agent.locator('.c-copy').click();
  await expect(agent.locator('.c-copy')).toHaveText('Copied');
  await agent.locator('.c-copy-block').click();
  await expect.poll(clipboard).toEqual(['Here it is:\n\n```sh\necho hi\n```\n\nRun it in the folder.', 'echo hi']);
  // The page asking for itself, each click taken already: neither a copy nor a branch.
  const tab = { host: MAC, session: ref.name, number: 1 };
  const [turn, item] = await a().app.evaluate((_e, t) => {
    const c = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.conversationOf(t);
    const first = c?.turns[0];
    return [first?.id ?? '', first?.items.find((i) => i.kind === 'agent')?.id ?? ''];
  }, tab);
  const askTwice = () => page.evaluate(([key, tu, it]) => {
    const bridge = (window as unknown as { conversation: { ask(m: unknown): void } }).conversation;
    bridge.ask({ kind: 'copy', tab: key, turn: tu, item: it, block: null });
    bridge.ask({ kind: 'branch', tab: key, turn: tu });
  }, [`${tab.host}\n${tab.session}\n1`, turn, item] as const);
  await askTwice();
  await new Promise((r) => setTimeout(r, 500));
  expect([(await clipboard()).length, (await row()).tabs.length, asked('thread/fork')]).toEqual([2, 1, 0]);
  // One click anywhere in the page is a gesture for one of them: the copy, not the branch too.
  await page.locator('.c-title').click();
  await askTwice();
  await expect.poll(async () => (await clipboard()).length).toBe(3);
  await new Promise((r) => setTimeout(r, 500));
  expect([(await row()).tabs.length, asked('thread/fork')]).toEqual([1, 0]);
  // Counted once each, as done; what was refused, not at all.
  expect(await counted()).toEqual({ 'conversation.copy': { mouse: 2 }, 'conversation.copyCode': { mouse: 1 } });
});

test('⌘F finds in the turns; Jump to the End, away from it', async () => {
  test.setTimeout(90_000);
  const page = await conversationPage();
  await prompt(page, 'long', 2);
  await page.keyboard.press('Meta+f');
  const field = page.getByRole('textbox', { name: 'Find in the conversation' });
  await expect(field).toBeFocused();
  await field.pressSequentially('paragraph 7');
  // "Paragraph 7." and 70 to 79.
  await expect(page.locator('.c-find-count')).toHaveText(/^\d+ of 11$/);
  await field.press('Enter');
  await field.press('Escape');
  await expect(field).toHaveCount(0);
  const jump = page.getByRole('button', { name: 'Jump to the end' });
  // Finding may have scrolled up to a match: how the text wraps, which differs between Macs, decides.
  await page.evaluate(() => { const el = document.querySelector('.c-scroll'); el?.scrollTo({ top: el.scrollHeight }); });
  await expect(jump).toHaveCount(0);
  await page.evaluate(() => { document.querySelector('.c-scroll')?.scrollTo({ top: 0 }); });
  await expect(jump).toBeVisible();
  await jump.click();
  await expect(jump).toHaveCount(0);
  expect(await page.evaluate(() => { const el = document.querySelector('.c-scroll'); return el !== null && el.scrollHeight - el.scrollTop - el.clientHeight < 2; })).toBe(true);
  await page.keyboard.press('Alt+Meta+ArrowUp');
  await expect.poll(counted).toMatchObject({
    'conversation.find': { key: 1 }, 'conversation.findMatch.next': { key: 1 }, 'conversation.jumpToEnd': { mouse: 1 }, 'conversation.turn.previous': { key: 1 },
  });
});

test("Edit: the last prompt sent again in its place, its turn dropped from Codex's record first", async () => {
  test.setTimeout(90_000);
  const page = await conversationPage();
  await prompt(page, 'hello', 3);
  const last = page.locator('.c-turn').last();
  await last.hover();
  await last.locator('.c-edit-prompt').click();
  const text = last.getByRole('textbox', { name: 'The prompt' });
  await expect(text).toHaveValue('hello');
  await text.fill('hello again');
  // Return as the keyboard sends it: main sees no key down from Playwright's (a key event, not
  // a raw one), so the click on Edit would be the gesture.
  await a().app.evaluate(({ webContents }) => {
    const w = webContents.getAllWebContents().find((x) => x.getURL().endsWith('/conversation.html'));
    w?.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
    w?.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
  });
  await expect(page.locator('.c-turn').last().locator('.c-user')).toHaveText('hello again');
  await expect(page.locator('.c-working')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('.c-turn')).toHaveCount(3);
  await expect(page.locator('.c-turn').last().locator('.c-md')).toHaveText('Hello from the fake.');
  expect(asked('thread/rollback')).toBe(1);
  const [thread] = Object.values(record());
  expect(thread?.prompts).toEqual(['code', 'long', 'hello again']);
  // Not the thread's only prompt: the tab keeps its name.
  expect((await row()).tabs[0]?.title).toBe('code');
  expect((await counted())['conversation.edit']).toEqual({ key: 1 });
});

test('an edit left open as `tessera send` starts a turn: what was written goes to the composer', async () => {
  test.setTimeout(90_000);
  const page = await conversationPage();
  const last = page.locator('.c-turn').last();
  await last.hover();
  await last.locator('.c-edit-prompt').click();
  await last.getByRole('textbox', { name: 'The prompt' }).fill('half an edit');
  await dispatch({ kind: 'agentSend', tab: { host: MAC, session: ref.name, number: 1 }, text: 'hello' });
  await expect(page.locator('.c-turn')).toHaveCount(4);
  await expect(page.getByRole('group', { name: 'Edit the prompt' })).toHaveCount(0);
  const composer = page.locator('.c-composer .c-input');
  await expect(composer).toHaveValue('half an edit');
  await composer.fill('');
  await expect(page.locator('.c-working')).toHaveCount(0, { timeout: 15_000 });
  expect(asked('thread/rollback')).toBe(1);
});

test('Branch: a new tab from the first turn, its conversation that turn, going on from there', async () => {
  test.setTimeout(90_000);
  const page = await conversationPage();
  const first = page.locator('.c-turn').first();
  await first.hover();
  await first.locator('.c-branch').click();
  const ask = first.getByRole('group', { name: 'Branch' });
  await expect(ask).toContainText('Only the conversation goes back: files stay as they are now.');
  await ask.getByRole('button', { name: 'Branch' }).click();
  await until('the branch shown', async () => (await row()).shownTab === 2, 20_000);
  expect((await counted())['conversation.branch']).toEqual({ mouse: 1 });
  expect((await row()).tabs.map((x) => [x.number, x.title])).toEqual([[1, 'code'], [2, 'Branch · code']]);
  await expect(page.locator('.c-title')).toHaveText('Branch · code');
  await expect(page.locator('.c-turn')).toHaveCount(1);
  await expect(page.locator('.c-md')).toContainText('Run it in the folder.');
  const threads = Object.entries(record());
  const from = threads.find(([, x]) => x.forkedFrom === null)?.[0];
  expect(threads.map(([, x]) => x)).toEqual([
    { forkedFrom: null, prompts: ['code', 'long', 'hello again', 'hello'] },
    { forkedFrom: from, prompts: ['code'] },
  ]);
  await prompt(page, 'hello', 2);
  expect(Object.values(record())[1]?.prompts).toEqual(['code', 'hello']);
  // The conversation it came from is as it was.
  await dispatch({ kind: 'showAgentTab', ref, number: 1 });
  await expect(page.locator('.c-title')).toHaveText('code');
  await expect(page.locator('.c-turn')).toHaveCount(4);
});
