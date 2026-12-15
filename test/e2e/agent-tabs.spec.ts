// Agent tabs in the real app, on This Mac in the test profile, with the fake app-server as
// `codex` (test/support/fake-codex.mjs) put first on the test HOME's PATH: never a real Codex,
// never a model. A tab made, shown in place of the terminal; a prompt sent and answered; an
// approval clicked; prompts queued, one sent now into the turn; a turn interrupted; the
// terminal back. Pictures of the window with the approval bar up, with the queue, and after the
// turn stopped go in test-results/pictures, for a person to look at.

import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Store } from '../../src/app/store';
import { nameForDisplayPath } from '../../src/core/session-name';
import type { ConversationView } from '../../src/main/conversation-view';
import { launchApp, printLogsOnFailure, type TestApp } from './app';
import { picture } from './pictures';
import { until } from './throwaway-zellij';

const MAC = randomUUID().toUpperCase();
const fake = join(import.meta.dirname, '../support/fake-codex.mjs');
interface TesseraTest { store: Store; conversation: ConversationView }
let t: TestApp | undefined;
printLogsOnFailure(() => t);
const a = (): TestApp => { if (t === undefined) throw new Error('not launched'); return t; };
const proj = nameForDisplayPath('~/proj');
const ref = { host: MAC, name: proj };

/** The fake as `codex`, first on the PATH the app's shell finds, keeping its threads in the test HOME. */
function withFakeCodex(home: string): void {
  mkdirSync(join(home, 'fakebin'));
  mkdirSync(join(home, 'proj'));
  writeFileSync(join(home, 'proj/notes.md'), '# Notes\n');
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
  return { tabs: found?.agentTabs ?? [], shownTab: found?.shownTab ?? null, alert: s.alert, selection: s.selection };
}, ref);
const viewShown = () => a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.conversation.view.getVisible());

/**
 * The window in front, so its views draw, then its picture (pictures.ts). One that can't be
 * taken (a screen covered or locked) is noted, not this test's failure: pictures.spec.ts has those.
 */
async function shoot(name: string): Promise<void> {
  await a().app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith('#window'));
    w?.show(); w?.moveTop();
  });
  await new Promise((r) => setTimeout(r, 600));
  await picture(a().app, join(import.meta.dirname, `../../test-results/pictures/${name}.png`))
    .catch((e: unknown) => { test.info().annotations.push({ type: 'no picture', description: `${name}: ${String(e)}` }); });
}

async function conversationPage(): Promise<Page> {
  let p: Page | undefined;
  await until('the conversation page', () => { p = a().app.windows().find((w) => w.url().endsWith('/conversation.html')); return p !== undefined; }, 20_000);
  if (p === undefined) throw new Error('no conversation page');
  return p;
}

test('a Codex tab: made in the session, shown in place of its terminal, the fake answering', async () => {
  test.setTimeout(90_000);
  await dispatch({ kind: 'newConversation', ref, agent: 'codex' });
  expect((await row()).alert).toBeNull();
  expect(await row()).toMatchObject({ tabs: [{ number: 1, kind: 'codex', title: '' }], shownTab: 1, selection: ref });
  expect(await viewShown()).toBe(true);
  const page = await conversationPage();
  await expect(page.locator('.c-title')).toHaveText('New Codex conversation');
  await expect(page.locator('.c-where')).toHaveText('Codex · ~/proj · This Mac');
  // The fake, not a real Codex: its log has the app's messages.
  expect(existsSync(join(a().home, 'codex.log')) && readFileSync(join(a().home, 'codex.log'), 'utf8').includes('"method":"thread/start"')).toBe(true);

  const box = page.locator('.c-input');
  await box.pressSequentially('hello');
  await box.press('Enter');
  await expect(page.locator('.c-md').last()).toHaveText('Hello from the fake.');
  await expect(page.locator('.c-title')).toHaveText('hello');
  expect((await row()).tabs[0]?.title).toBe('hello');
});

test('an approval asked, approved once in the bar, with a prompt queued meanwhile that goes when the turn is done', async () => {
  test.setTimeout(90_000);
  const page = await conversationPage();
  const box = page.locator('.c-input');
  await box.pressSequentially('run: touch made-by-test');
  await box.press('Enter');
  const bar = page.locator('.c-ask');
  await expect(bar.locator('.c-ask-title')).toHaveText('Run touch made-by-test?');
  await expect(bar.locator('dl')).toContainText('HostThis Mac');
  expect((await row()).tabs[0]).toMatchObject({ waiting: true, state: 'needsYou' });
  await expect(box).toHaveAttribute('placeholder', 'Queue a prompt for Codex');
  await box.pressSequentially('hello again');
  await box.press('Enter');
  await expect(box).toHaveValue('');
  await expect(page.locator('.c-queued-text')).toHaveText(['hello again']);
  await shoot('conversation-approval');
  await bar.getByRole('button', { name: 'Approve Once' }).click();
  await expect(bar).toHaveCount(0);
  // The turn done, the queued prompt went: its own turn, answered.
  await expect(page.locator('.c-turn')).toHaveCount(3);
  await expect(page.locator('.c-turn').nth(1).locator('.c-md')).toHaveText('Ran it.');
  await expect(page.locator('.c-turn').last().locator('.c-md')).toHaveText('Hello from the fake.');
  await expect(page.locator('.c-queue')).toHaveCount(0);
  expect((await row()).alert).toBeNull();
});

test('prompts queued while a turn runs: Send Now takes one into the turn; stopped with Esc, the rest hold until removed', async () => {
  test.setTimeout(90_000);
  const page = await conversationPage();
  const box = page.locator('.c-input');
  await box.pressSequentially('slow');
  await box.press('Enter');
  await expect(page.locator('.c-md').last()).toContainText('Tick 1.');
  for (const p of ['and faster', 'then tidy up']) { await box.pressSequentially(p); await box.press('Enter'); }
  const rows = page.locator('.c-queued');
  await expect(rows.locator('.c-queued-text')).toHaveText(['and faster', 'then tidy up']);
  await shoot('conversation-queue');
  await rows.first().getByRole('button', { name: 'Send Now' }).click();
  // A steer: the prompt joins the running turn, as Codex says it back.
  await expect(page.locator('.c-turn').last().locator('.c-user')).toHaveText(['slow', 'and faster']);
  await expect(rows.locator('.c-queued-text')).toHaveText(['then tidy up']);
  await box.press('Escape');
  await expect(page.locator('.c-end').last()).toHaveText('Stopped.');
  await expect(page.locator('.c-queue-note')).toHaveText('Held, as the last turn was stopped.');
  await rows.first().getByRole('button', { name: 'Remove' }).click();
  await expect(page.locator('.c-queue')).toHaveCount(0);
  await shoot('conversation');
  expect(readFileSync(join(a().home, 'codex.log'), 'utf8')).toContain('"method":"turn/steer"');
});

test('the terminal back in front: the conversation view hides; the tab stays under its session', async () => {
  await dispatch({ kind: 'showAgentTab', ref, number: null });
  expect(await viewShown()).toBe(false);
  expect(await row()).toMatchObject({ tabs: [{ number: 1 }], shownTab: null });
  await dispatch({ kind: 'showAgentTab', ref, number: 1 });
  expect(await viewShown()).toBe(true);
  const page = await conversationPage();
  // Shown again, it is sent whole: the turns are all there.
  await expect(page.locator('.c-turn')).toHaveCount(4);
});

test("what a turn changed, at its end; a file's name opens it in the viewer, which filling the window covers the conversation; ⌥⌘→ out of the box steps it", async () => {
  test.setTimeout(60_000);
  await dispatch({ kind: 'showAgentTab', ref, number: 1 });
  const page = await conversationPage();
  const box = page.locator('.c-input');
  await box.pressSequentially('edit: notes.md');
  await box.press('Enter');
  await expect(page.locator('.c-md').last()).toHaveText('Edited it.');
  const changes = page.locator('.c-turn').last().locator('.c-changes');
  await expect(changes.locator('> summary')).toContainText('1 file changed');
  await expect(changes.locator('> summary .c-counts')).toHaveText('+1 \u22120');
  await changes.locator('> summary .c-counts').click();
  // Codex's turn diff names it from the folder; the turn's file change, whole.
  const name = changes.locator('.c-changed-name');
  await expect(name).toHaveText('notes.md');
  await expect(name).toHaveAttribute('title', join(a().home, 'proj/notes.md'));
  await shoot('conversation-changes-app');
  await name.click();
  await until('the viewer open', () => a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.snapshot().viewer.shown));
  expect(await a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.snapshot().viewer.tabs.map((x) => x.path)))
    .toEqual([join(a().home, 'proj/notes.md')]);
  expect(readFileSync(join(a().home, 'proj/notes.md'), 'utf8')).toBe('# Notes\nEdited.\n');
  // Reads and searches in a row: one row, the thinking between them in it.
  await box.pressSequentially('look');
  await box.press('Enter');
  await expect(page.locator('.c-md').last()).toHaveText('Looked.');
  const looks = page.locator('.c-turn').last().locator('.c-looks');
  await expect(looks.locator('> summary')).toHaveText('Read notes.md, 1 search, 1 listing1 failed');
  await looks.locator('> summary').click();
  await expect(looks.locator('.c-command .c-code')).toHaveText(['cat notes.md', 'rg -n TODO', 'ls']);
  await expect(looks.locator('.c-reasoning')).toHaveCount(1);
  await shoot('conversation-looks-app');
  expect(await viewShown()).toBe(true);
  await dispatch({ kind: 'viewer', action: 'fill' });
  await until('the conversation hidden', async () => !(await viewShown()));
  expect((await row()).shownTab).toBe(1);
  await dispatch({ kind: 'viewer', action: 'unfill' });
  await until('the conversation back', () => viewShown());
  // ⌥⌘→ in the conversation's page, out of its box: main leaves the key to the page, which asks for the viewer's next file.
  writeFileSync(join(a().home, 'proj/other.md'), '# Other\n');
  await box.evaluate((el) => { el.blur(); });
  await a().app.evaluate(() => {
    const wc = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.conversation.view.webContents;
    wc.focus();
    wc.sendInputEvent({ type: 'keyDown', keyCode: 'Right', modifiers: ['alt', 'meta'] });
    wc.sendInputEvent({ type: 'keyUp', keyCode: 'Right', modifiers: ['alt', 'meta'] });
  });
  await until('the next file', async () => (await a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.snapshot().viewer.tabs.map((x) => x.path)))
    .join() === join(a().home, 'proj/other.md'));
  expect(await a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.usage.counts['viewerStep.next'])).toEqual({ key: 1 });
  await dispatch({ kind: 'viewer', action: 'closeAll' });
});

test("the sidebar: the tab a line under its session; the session's row brings the terminal back, the line the conversation", async () => {
  const sidebar = a().page;
  const line = sidebar.getByRole('button', { name: 'Codex · hello, conversation' });
  await expect(line).toBeVisible();
  // It shows its agent alone after a chat mark, so its title has the room; the full words are its tooltip's.
  await expect(line).toHaveText(/^Codex · hello/);
  await expect(line.locator('.chat-mark')).toHaveCount(1);
  await expect(line).toHaveAttribute('title', /^Codex conversation · hello/);
  await dispatch({ kind: 'showAgentTab', ref, number: 1 });
  await expect(line).toHaveClass(/shown/);
  await shoot('conversation-sidebar');
  await sidebar.locator('.session.selected .session-name').click();
  await until('the terminal back', async () => (await row()).shownTab === null && !(await viewShown()));
  await expect(line).not.toHaveClass(/shown/);
  await line.click();
  await until('the conversation back', async () => (await row()).shownTab === 1 && await viewShown());
});

test('the app quit and started again: the tab is back under its session, with its conversation', async () => {
  test.setTimeout(150_000);
  const was = a();
  await was.quit();
  t = undefined;
  // The fake ended with the app. Its ids carry its pid ("msg-<pid>-3").
  const pids = new Set([...readFileSync(join(was.home, 'codex.log'), 'utf8').matchAll(/"(?:msg|user|call|thread)-(\d+)-\d+"/g)].map((m) => Number(m[1])));
  expect(pids.size).toBeGreaterThan(0);
  for (const pid of pids) expect(() => process.kill(pid, 0), `fake codex ${String(pid)} still running`).toThrow();
  t = await launchApp({ again: was });
  await until('This Mac ready', () => a().app.evaluate(() =>
    (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.hosts[0]?.state.kind === 'ready'), 60_000);
  expect((await row()).tabs).toMatchObject([{ number: 1, kind: 'codex', title: 'hello' }]);
  // A session lists its agents' lines when it is selected.
  await dispatch({ kind: 'select', ref });
  await a().page.getByRole('button', { name: 'Codex · hello, conversation' }).click();
  await until('the conversation shown', async () => (await row()).shownTab === 1 && await viewShown());
  const page = await conversationPage();
  // Codex's record of the thread: its messages, the commands it ran and the files it changed not among them.
  await expect(page.locator('.c-turn')).toHaveCount(6);
  await expect(page.locator('.c-changes')).toHaveCount(0);
  await expect(page.locator('.c-looks')).toHaveCount(0);
  await expect(page.locator('.c-md').first()).toHaveText('Hello from the fake.');
  await expect(page.locator('.c-title')).toHaveText('hello');
});
