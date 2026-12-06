// The overlay view's palette, sheets and questions, and the corner's transfer rows, with 0.2's
// demo data: what they show, and the intents and queries they send (`window.__zmDemo`). The
// store's answers are in test/app/store-queries.test.ts; main's view, its focus and its size are
// in test/e2e/overlays.spec.ts.

import { expect, test } from '@playwright/test';
import type { Snapshot } from '../../src/core/api';
import type { TransferItem } from '../../src/core/transfer-list';
import { nameForDisplayPath } from '../../src/core/session-name';
import { GPU, SERVER } from '../../src/renderer/demo/fixtures';
import { launchDemo, type DemoApp } from './demo';

let d: DemoApp;
test.beforeAll(async () => { d = await launchDemo(); });
test.afterAll(async () => { await d.close(); });

/** The overlay's page, with the demo's api session selected and this over it. */
async function show(o: Partial<Snapshot>): Promise<void> {
  await d.open({ page: 'overlay', select: '~/code/api' });
  await d.set({ ...(await d.snapshot()), ...o });
}
const palette = () => d.page.getByRole('textbox', { name: 'Go to or run' });
const ghost = () => d.page.locator('.ghost');
/** The rows of the palette's or a sheet's list (not a picker's). */
const rows = () => d.page.getByRole('listbox').getByRole('option');
const close = { kind: 'closeOverlay' };

test.describe('the palette', () => {
  test('goes to a session as it is typed, by Return or a click', async () => {
    await show({ overlay: { kind: 'palette', seed: '', nonce: 1 } });
    await expect(palette()).toBeFocused();
    await expect(d.page.locator('.mode-chip')).toHaveText('Go to');
    // Nothing typed: the agents waiting first.
    await expect(rows().first()).toContainText('needs you');
    await d.page.keyboard.type('notes');
    await expect(rows().first()).toContainText('notes');
    await expect(rows().first()).toHaveAttribute('aria-selected', 'true');
    await d.page.keyboard.press('Enter');
    expect(await d.sent()).toEqual([{ kind: 'select', ref: { host: SERVER, name: nameForDisplayPath('~/notes') } }, close]);

    await show({ overlay: { kind: 'palette', seed: '', nonce: 2 } });
    await d.page.getByRole('option', { name: /agy/ }).click();
    expect(await d.sent()).toEqual([{ kind: 'focusAgent', host: SERVER, session: nameForDisplayPath('~/code/zellij-manager'), paneID: 1 }, close]);
  });

  test('a key that reaches the page while its focus is nowhere goes to the field', async () => {
    // As main shows the view and gives it the keys, the field can lose its focus for a moment.
    await show({ overlay: { kind: 'palette', seed: ':', nonce: 1 } });
    await expect(palette()).toBeFocused();
    await d.page.evaluate(() => { (document.activeElement as HTMLElement | null)?.blur(); });
    await expect(palette()).not.toBeFocused();
    await d.page.keyboard.type('zzz');
    await expect(palette()).toHaveValue(':zzz');
    await d.page.keyboard.press('Enter');
    await expect(d.page.locator('.palette-problem')).toHaveText('No command “:zzz”.');
  });

  test('↑↓ and ⌃N ⌃P move the highlight; Tab moves on when there is nothing to complete', async () => {
    await show({ overlay: { kind: 'palette', seed: '', nonce: 1 } });
    await expect(palette()).toBeFocused();
    const selected = () => rows().and(d.page.getByRole('option', { selected: true }));
    const first = await rows().nth(0).textContent();
    const second = await rows().nth(1).textContent();
    await d.page.keyboard.press('ArrowDown');
    await expect(selected()).toHaveText(second ?? '');
    await d.page.keyboard.press('Control+p');
    await expect(selected()).toHaveText(first ?? '');
    await d.page.keyboard.press('Control+n');
    await expect(selected()).toHaveText(second ?? '');
    await d.page.keyboard.press('Shift+Tab');
    await expect(selected()).toHaveText(first ?? '');
    await d.page.keyboard.press('Tab');
    await expect(selected()).toHaveText(second ?? '');
    await expect(palette()).toHaveValue('');
  });

  test('a command: its folders listed, completed with Tab or →, and run by the store', async () => {
    await show({ overlay: { kind: 'palette', seed: '', nonce: 1 } });
    await expect(palette()).toBeFocused();
    await d.page.keyboard.type(':');
    await expect(d.page.locator('.mode-chip')).toHaveText('Command');
    await d.page.keyboard.type('new ~/co');
    await expect(ghost()).toHaveText('de/');
    expect(await d.queries()).toContainEqual({ kind: 'folders', host: SERVER, parent: '~/' });
    await d.page.keyboard.press('ArrowRight');
    await expect(palette()).toHaveValue(':new ~/code/');
    await expect(rows()).toHaveText(['~/code/api/', '~/code/tessera/', '~/code/zellij-manager/']);
    expect(await d.queries()).toContainEqual({ kind: 'folders', host: SERVER, parent: '~/code/' });
    await d.page.keyboard.type('ap');
    await d.page.keyboard.press('Tab');
    await expect(palette()).toHaveValue(':new ~/code/api/');
    await d.page.keyboard.press('Enter');
    // As typed: the store makes the folder of it.
    expect((await d.queries()).at(-1)).toEqual({ kind: 'run', command: 'new', argument: '~/code/api/' });
    // Done: the store took the palette away.
    await expect(palette()).toHaveCount(0);
    expect(await d.sent()).toEqual([]);
  });

  test("a problem: the palette's own, or the store's, stays to be read until the line changes", async () => {
    await show({ overlay: { kind: 'palette', seed: ':zzz', nonce: 1 } });
    await expect(palette()).toBeFocused();
    await d.page.keyboard.press('Enter');
    await expect(d.page.locator('.palette-problem')).toHaveText('No command “:zzz”.');
    await d.page.keyboard.press('Backspace');
    await expect(d.page.locator('.palette-problem')).toHaveCount(0);

    await d.answer({ run: 'No host to start it on.' });
    await palette().fill(':new ~/notes');
    await d.page.keyboard.press('Enter');
    await expect(d.page.locator('.palette-problem')).toHaveText('No host to start it on.');
    expect((await d.queries()).at(-1)).toEqual({ kind: 'run', command: 'new', argument: '~/notes' });
    await expect(palette()).toBeVisible();
  });

  test('a seed and the shortcuts; Return closes them, as Esc and a click beside it close the palette', async () => {
    await show({ overlay: { kind: 'palette', seed: '?', nonce: 1 } });
    await expect(palette()).toHaveValue('?');
    await expect(d.page.locator('.mode-chip')).toHaveText('Keys');
    await expect(rows().first()).toContainText('⌘K');
    // By group, each named over its first row.
    await expect(d.page.locator('.palette-group').first()).toHaveText('Sessions');
    await expect(d.page.locator('.palette-group')).toHaveCount(8);
    await d.page.keyboard.press('Enter');
    expect(await d.sent()).toEqual([close]);

    await show({ overlay: { kind: 'palette', seed: '', nonce: 1 } });
    await expect(palette()).toBeFocused();
    await d.page.keyboard.press('Escape');
    expect(await d.sent()).toEqual([close]);

    await show({ overlay: { kind: 'palette', seed: '', nonce: 1 } });
    // Up before the click, or the click lands on a page without it.
    await expect(palette()).toBeFocused();
    await d.page.mouse.click(40, 600);
    await expect.poll(() => d.sent()).toEqual([close]);
  });

  test('a new nonce starts it again with its seed', async () => {
    await show({ overlay: { kind: 'palette', seed: '', nonce: 1 } });
    await expect(palette()).toBeFocused();
    await d.page.keyboard.type('xyz');
    await d.set({ ...(await d.snapshot()), overlay: { kind: 'palette', seed: ':agent ', nonce: 2 } });
    await expect(palette()).toHaveValue(':agent ');
    await expect(rows()).toHaveText(['claude', 'codex', 'agy']);
  });
});

test.describe('New Session', () => {
  const field = () => d.page.getByRole('textbox', { name: 'Folder' });

  test('lists the folders, completes with Tab, picks with ↓, and asks the store to start it', async () => {
    await show({ overlay: { kind: 'newSession', host: SERVER } });
    await expect(field()).toBeFocused();
    await expect(field()).toHaveValue('~/');
    // Hidden folders wait for a dot.
    await expect(rows()).toHaveText(['~/code', '~/data', '~/notes', '~/papers', '~/zm-viewer-test']);
    await d.page.keyboard.type('co');
    await expect(ghost()).toHaveText('de/');
    await d.page.keyboard.press('Tab');
    await expect(field()).toHaveValue('~/code/');
    await expect(rows()).toHaveText(['~/code/api', '~/code/tessera', '~/code/zellij-manager']);
    await d.page.keyboard.press('ArrowDown');
    await d.page.keyboard.press('ArrowDown');
    await expect(rows().and(d.page.getByRole('option', { selected: true }))).toHaveText('~/code/tessera');
    await d.page.keyboard.press('Enter');
    expect((await d.queries()).at(-1)).toEqual({ kind: 'newSession', host: SERVER, folder: '~/code/tessera' });
    await expect(field()).toHaveCount(0);
  });

  test("a folder that isn't there says so; a click takes a row; the store's problem shows", async () => {
    await show({ overlay: { kind: 'newSession', host: SERVER } });
    await field().fill('~/zz');
    await expect(d.page.locator('.folder-empty')).toHaveText('No folder in ~/ fits.');
    await field().fill('~/');
    await rows().filter({ hasText: '~/data' }).click();
    await expect(field()).toHaveValue('~/data/');
    await expect(field()).toBeFocused();
    await d.answer({ newSession: "Couldn't start it: no such folder." });
    await d.page.getByRole('button', { name: 'Open' }).click();
    await expect(d.page.locator('.sheet-problem')).toHaveText("Couldn't start it: no such folder.");
    await d.page.getByRole('button', { name: 'Cancel' }).click();
    expect(await d.sent()).toEqual([close]);
  });

  test('a host that is not connected lists nothing and opens nothing', async () => {
    await show({ overlay: { kind: 'newSession', host: SERVER } });
    await d.page.getByLabel('Host').selectOption({ label: 'gpu-box' });
    await expect(rows()).toHaveCount(0);
    await expect(d.page.getByRole('button', { name: 'Open' })).toBeDisabled();
    expect((await d.queries()).filter((q) => q.kind === 'folders' && q.host === GPU)).toEqual([]);
  });
});

test.describe('Add Host', () => {
  const destination = () => d.page.getByLabel('Destination');

  test('checks the host, shows what passed, and goes once it is added', async () => {
    await show({ overlay: { kind: 'addHost' } });
    await expect(destination()).toBeFocused();
    await expect(d.page.getByRole('button', { name: 'Add Host' })).toBeDisabled();
    await d.page.keyboard.type('box');
    await expect(d.page.getByLabel('Name')).toHaveAttribute('placeholder', 'box');
    await d.page.keyboard.press('Enter');
    expect((await d.queries()).at(-1)).toEqual({ kind: 'checkHost', kindOf: 'ssh', target: 'box', name: '', install: false, anyway: false });
    await expect(d.page.getByText('Connected to box (Linux x86_64)')).toBeVisible();
    await expect.poll(() => d.sent()).toEqual([close]);
  });

  test('offers to install zellij, and to add a second entry for the same machine anyway', async () => {
    await show({ overlay: { kind: 'addHost' } });
    await d.answer({ checkHost: { passed: ['Connected to box (Linux x86_64)'], problem: 'zellij isn’t installed on box.', warning: null, canInstall: true, added: false } });
    await destination().fill('box');
    await d.page.getByRole('button', { name: 'Add Host' }).click();
    await expect(d.page.getByText('zellij isn’t installed on box.')).toBeVisible();
    await d.answer({ checkHost: { passed: [], problem: null, warning: 'box is the same machine as server.', canInstall: false, added: false } });
    await d.page.getByRole('button', { name: 'Install zellij and Add' }).click();
    expect((await d.queries()).at(-1)).toMatchObject({ kind: 'checkHost', install: true, anyway: false });
    await expect(d.page.getByText('box is the same machine as server.')).toBeVisible();
    await d.page.getByRole('button', { name: 'Add Anyway' }).click();
    expect((await d.queries()).at(-1)).toMatchObject({ kind: 'checkHost', install: false, anyway: true });
    // Typing again starts over.
    await destination().fill('box2');
    await expect(d.page.getByRole('button', { name: 'Add Host' })).toBeEnabled();
  });

  test('This Mac needs no destination; its name is This Mac unless typed', async () => {
    await show({ overlay: { kind: 'addHost' } });
    await expect(destination()).toBeFocused();
    await d.page.getByRole('radio', { name: 'This Mac' }).click();
    await expect(destination()).toHaveCount(0);
    await expect(d.page.getByLabel('Name')).toHaveAttribute('placeholder', 'This Mac');
    await expect(d.page.getByLabel('Name')).toBeFocused();
    await d.page.keyboard.type('Laptop');
    await d.page.keyboard.press('Enter');
    expect((await d.queries()).at(-1)).toEqual({ kind: 'checkHost', kindOf: 'local', target: '', name: 'Laptop', install: false, anyway: false });
  });
});

test.describe('Open File', () => {
  const field = () => d.page.getByRole('textbox', { name: 'Path' });

  test('lists what the terminal shows; ↑↓ and Return open one, else what is typed', async () => {
    await show({ overlay: { kind: 'openFile' } });
    await expect(field()).toBeFocused();
    await expect(d.page.getByText('A file or folder on server, relative to ~/code/api.')).toBeVisible();
    await expect(rows()).toHaveText(['src/routes.ts:42↩', 'README.md', 'test/']);
    expect(await d.queries()).toContainEqual({ kind: 'screenPaths' });
    // Round the list: up from the first is the last.
    await d.page.keyboard.press('ArrowUp');
    await expect(rows().and(d.page.getByRole('option', { selected: true }))).toContainText('test/');
    await d.page.keyboard.press('ArrowDown');
    await d.page.keyboard.press('Enter');
    expect((await d.queries()).at(-1)).toEqual({ kind: 'openFile', input: '/home/me/code/api/src/routes.ts:42' });
    await expect(field()).toHaveCount(0);

    await show({ overlay: { kind: 'openFile' } });
    await field().fill('read');
    await expect(rows()).toHaveText(['README.md↩']);
    await field().fill('notes/todo.md');
    await expect(rows()).toHaveCount(0);
    await d.answer({ openFile: 'notes/todo.md isn’t on server.' });
    await d.page.keyboard.press('Enter');
    expect((await d.queries()).at(-1)).toEqual({ kind: 'openFile', input: 'notes/todo.md' });
    await expect(d.page.locator('.problem')).toHaveText('notes/todo.md isn’t on server.');
  });
});

test.describe('the question on top', () => {
  test('an alert: OK takes Return', async () => {
    await show({ alert: 'Couldn’t start it.' });
    await expect(d.page.getByRole('alertdialog')).toContainText('Couldn’t start it.');
    await expect(d.page.getByRole('button', { name: 'OK' })).toBeFocused();
    await d.page.keyboard.press('Enter');
    expect(await d.sent()).toEqual([{ kind: 'dismissAlert' }]);
  });

  test('Remove Host: Esc says no, its red button yes', async () => {
    await show({ confirm: { kind: 'removeHost', host: GPU } });
    await expect(d.page.getByRole('alertdialog')).toContainText('Remove gpu-box?');
    await d.page.keyboard.press('Escape');
    expect(await d.sent()).toEqual([{ kind: 'confirm', yes: false }]);
    await show({ confirm: { kind: 'removeHost', host: GPU } });
    await expect(d.page.getByRole('button', { name: 'Remove Host' })).toHaveClass(/destructive/);
    await d.page.getByRole('button', { name: 'Remove Host' }).click();
    expect(await d.sent()).toEqual([{ kind: 'confirm', yes: true }]);
  });

  test("an install's OK", async () => {
    await show({ confirmInstall: { host: GPU, agent: 'codex' } });
    await expect(d.page.getByRole('alertdialog')).toContainText('Install Codex on gpu-box?');
    await d.page.getByRole('button', { name: 'Cancel' }).click();
    expect(await d.sent()).toEqual([{ kind: 'confirmInstall', yes: false }]);
  });

  test('over a sheet: the sheet waits, and has the keys again once it is answered', async () => {
    await show({ overlay: { kind: 'openFile' }, confirm: { kind: 'paste', id: 'p', title: 'Paste “a.bin” (120 MB) into server?', message: 'It is copied into ~/code/api.' } });
    await expect(d.page.getByRole('button', { name: 'Paste' })).toBeFocused();
    await expect(d.page.locator('.sheet-place')).toHaveAttribute('inert', '');
    await d.page.keyboard.press('Enter');
    expect(await d.sent()).toEqual([{ kind: 'confirm', yes: true }]);
    await expect(d.page.getByRole('alertdialog')).toHaveCount(0);
    await expect(d.page.getByRole('textbox', { name: 'Path' })).toBeFocused();
  });
});

test.describe('the transfers in the corner', () => {
  const item = (o: Partial<TransferItem> & { id: string }): TransferItem =>
    ({ title: 'Pasting “a.bin” into server', detail: '', total: 100, done: 25, state: 'running', reveal: null, ...o });

  test('a row each, with its bar and bytes; ✕ cancels or dismisses; Show in Finder; the page says its size', async () => {
    await d.open({ page: 'corner' });
    await d.set({ ...(await d.snapshot()), transfers: [
      item({ id: 'a', total: 120_000_000, done: 30_000_000 }),
      item({ id: 'b', title: 'Downloaded “report.pdf”', detail: 'In Downloads as “report.pdf”', state: 'finished', reveal: '/Users/me/Downloads/report.pdf' }),
      item({ id: 'c', title: 'Copying “runs” from gpu-box', detail: 'Couldn’t fetch it: connection reset', state: 'failed', total: null }),
    ] });
    const region = d.page.getByRole('region', { name: 'Transfers' });
    await expect(region.locator('.transfer')).toHaveCount(3);
    await expect(region.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '25');
    await expect(region.getByText('30 MB of 120 MB')).toBeVisible();
    await expect(region.locator('.transfer-detail.failed')).toHaveText('Couldn’t fetch it: connection reset');
    await region.getByRole('button', { name: 'Cancel' }).click();
    await region.getByRole('button', { name: 'Dismiss' }).first().click();
    await region.getByRole('button', { name: 'Show in Finder' }).click();
    expect(await d.sent()).toEqual([{ kind: 'cancelTransfer', id: 'a' }, { kind: 'dismissTransfer', id: 'b' }, { kind: 'revealTransfer', id: 'b' }]);
    // Each click gives the keys back to the terminal.
    expect((await d.requests()).filter((r) => r.kind === 'restoreFocus')).toHaveLength(3);
    const size = (await d.requests()).filter((r) => r.kind === 'cornerSize').at(-1);
    expect(size).toMatchObject({ kind: 'cornerSize', width: 300 });
    expect(size?.kind === 'cornerSize' ? size.height : 0).toBeGreaterThan(150);
  });
});
