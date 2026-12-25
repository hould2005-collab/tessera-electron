// The overlay and the corner in the real app, in the test profile with no hosts at first: Add
// Host checks This Mac and adds it, New Session lists its folders and starts one, the palette
// goes to a session and runs a command, a question and an alert are answered, and a transfer
// shows in the corner. Each view shows only while it has something to show; the overlay has the
// keys while it is up, and gives them back when it goes.

import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Store } from '../../src/app/store';
import { nameForDisplayPath } from '../../src/core/session-name';
import type { Menus } from '../../src/main/menu';
import type { Recorded } from '../../src/main/platform';
import type { AppWindow } from '../../src/main/window';
import { launchApp, printLogsOnFailure, type TestApp } from './app';
import { until } from './throwaway-zellij';

interface TesseraTest { store: Store; window: AppWindow; menus: Menus; recorded: Recorded }
let t: TestApp | undefined;
printLogsOnFailure(() => t);
let overlay: Page;
let corner: Page;
let mac = '';

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  test.setTimeout(60_000);
  t = await launchApp({ state: JSON.stringify({ hosts: [], folders: {} }) });
  overlay = await a().appPage('overlay');
  corner = await a().appPage('corner');
});
test.afterAll(async () => { await t?.close(); });

const a = (): TestApp => { if (t === undefined) throw new Error('not launched'); return t; };

/** What the tests look at in the snapshot. */
const snap = () => a().app.evaluate(() => {
  const s = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.snapshot();
  return {
    overlay: s.overlay, alert: s.alert, confirm: s.confirm, selection: s.selection, sidebarHidden: s.settings.sidebarHidden,
    hosts: s.hosts.map((h) => ({ id: h.id, name: h.name, kind: h.kind, ready: h.state.kind === 'ready', sessions: h.sessions.map((r) => ({ name: r.ref.name, status: r.item.status })) })),
  };
});
const click = (id: string) => a().app.evaluate((_e, id) => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.menus.click(id), id);
const dispatch = (i: Parameters<Store['dispatch']>[0]) =>
  a().app.evaluate((_e, i) => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.dispatch(i), i);
const recorded = () => a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.recorded);

/** The overlay's and the corner's views (shown, where, focused), the layout, and whether the window has the keys at all. */
const views = () => a().app.evaluate(() => {
  const tt = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest;
  const list = tt.window.win.contentView.children.flatMap((c) => ('webContents' in c ? [c as Electron.WebContentsView] : []));
  const of = (kind: string) => {
    const v = list.find((x) => x.webContents.getURL().endsWith(`#${kind}`));
    return v === undefined ? null : { visible: v.getVisible(), bounds: v.getBounds(), focused: v.webContents.isFocused() };
  };
  return {
    overlay: of('overlay'), corner: of('corner'), layout: tt.window.layout(), windowFocused: tt.window.win.isFocused(),
    // Who has the keys when the overlay hasn't: the window's page, or whichever main thinks.
    pageFocused: tt.window.win.webContents.isFocused(), owner: tt.window.focused.getURL().split('#')[1] ?? '',
  };
});
const overlayShown = async () => (await views()).overlay?.visible === true;

test('Add Host checks This Mac and adds it; the overlay covers the window while its sheet is up', async () => {
  test.setTimeout(120_000);
  expect(await overlayShown()).toBe(false);
  expect(await click('file.addHost')).toBe(true);
  await until('the overlay', overlayShown);
  const v = await views();
  expect(v.overlay?.bounds).toEqual(v.layout.overlay);
  // Only where macOS gives the window the keys can the overlay be seen to have them, and macOS
  // may take them away while it is waited for (CI's runner has).
  let keys = v.windowFocused ? await views() : null;
  if (keys !== null) {
    await until('the overlay has the keys', async () => { keys = await views(); return keys.overlay?.focused === true || !keys.windowFocused; })
      .catch((e: unknown) => { throw new Error(`${String(e)}: ${JSON.stringify(keys)}`); });
  }
  if (keys?.overlay?.focused === true) {
    // The window's page takes them, as it can when the window becomes key: the overlay gets them back.
    await a().app.evaluate(() => { (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.window.win.webContents.focus(); });
    await until('the overlay has the keys back', async () => { keys = await views(); return keys.overlay?.focused === true || !keys.windowFocused; })
      .catch((e: unknown) => { throw new Error(`${String(e)}: ${JSON.stringify(keys)}`); });
  }
  if (keys?.overlay?.focused !== true) test.info().annotations.push({ type: 'not checked', description: "the window didn't have the keys" });

  await overlay.getByRole('radio', { name: 'This Mac' }).click();
  await expect(overlay.getByLabel('Name')).toHaveAttribute('placeholder', 'This Mac');
  await overlay.getByRole('button', { name: 'Add Host' }).click();
  await expect(overlay.getByText('This Mac is ready')).toBeVisible({ timeout: 45_000 });
  await expect(overlay.getByText(/^Found zellij \d+\.\d+\.\d+ at /)).toBeVisible();
  await until('added', async () => (await snap()).hosts.length === 1, 10_000);
  await until('the sheet gone', async () => !(await overlayShown()), 10_000);
  const h = (await snap()).hosts[0];
  expect([h?.name, h?.kind]).toEqual(['This Mac', 'local']);
  mac = h?.id ?? '';
  await until('connected', async () => (await snap()).hosts[0]?.ready === true, 60_000);
});

test('New Session lists the folders there, completes with Tab, and starts the session', async () => {
  test.setTimeout(90_000);
  mkdirSync(join(a().home, 'zm-overlay-test'));
  expect(await click('file.newSession')).toBe(true);
  await until('the overlay', overlayShown);
  const field = overlay.getByRole('textbox', { name: 'Folder' });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('~/');
  await expect(overlay.getByRole('listbox', { name: 'Folders' }).getByRole('option', { name: '~/zm-overlay-test' })).toBeVisible({ timeout: 20_000 });
  await overlay.keyboard.type('zm-ov');
  await expect(overlay.locator('.ghost')).toHaveText('erlay-test/');
  await overlay.keyboard.press('Tab');
  await expect(field).toHaveValue('~/zm-overlay-test/');
  await overlay.keyboard.press('Enter');
  const name = nameForDisplayPath('~/zm-overlay-test');
  await until('started', async () => (await snap()).hosts[0]?.sessions.some((r) => r.name === name && r.status === 'running') === true, 45_000);
  await until('the sheet gone', async () => !(await overlayShown()), 10_000);
  expect((await snap()).selection).toEqual({ host: mac, name });
});

test('the palette goes to a session, and runs a command through the store', async () => {
  await a().app.evaluate((_e, mac) => { (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.remember('~/zm-palette-row', mac, false); }, mac);
  expect(await click('session.goTo')).toBe(true);
  const line = overlay.getByRole('textbox', { name: 'Go to or run' });
  await expect(line).toBeFocused();
  await overlay.keyboard.type('zm-palette');
  await expect(overlay.getByRole('option').first()).toContainText('zm-palette-row');
  await overlay.keyboard.press('Enter');
  await until('selected', async () => (await snap()).selection?.name === nameForDisplayPath('~/zm-palette-row'));
  await until('the palette gone', async () => !(await overlayShown()));

  expect(await click('session.runCommand')).toBe(true);
  await expect(line).toBeFocused();
  await expect(line).toHaveValue(':');
  await overlay.keyboard.type('sidebar');
  await overlay.keyboard.press('Enter');
  await until('the sidebar hidden', async () => (await snap()).sidebarHidden);
  await until('the palette gone', async () => !(await overlayShown()));
  await dispatch({ kind: 'sidebar', hidden: false });
  // A problem stays in the palette.
  expect(await click('session.runCommand')).toBe(true);
  // Keys before the field has the focus go nowhere (BACKLOG).
  await expect(line).toBeFocused();
  await expect(line).toHaveValue(':');
  await overlay.keyboard.type('zzz');
  await overlay.keyboard.press('Enter');
  await expect(overlay.locator('.palette-problem')).toHaveText('No command “:zzz”.');
  await overlay.keyboard.press('Escape');
  await until('the palette gone', async () => !(await overlayShown()));
});

test('Remove Host asks first, and Esc keeps it; an alert takes Return', async () => {
  await dispatch({ kind: 'askRemoveHost', host: mac });
  await until('the overlay', overlayShown);
  await expect(overlay.getByRole('alertdialog')).toContainText('Remove This Mac?');
  await expect(overlay.getByRole('button', { name: 'Remove Host' })).toBeFocused();
  await overlay.keyboard.press('Escape');
  await until('answered', async () => (await snap()).confirm === null);
  expect((await snap()).hosts.length).toBe(1);
  await until('the overlay gone', async () => !(await overlayShown()));

  await dispatch({ kind: 'copySessionPath', ref: { host: mac, name: 'scratch' } });
  await until('the overlay', overlayShown);
  await expect(overlay.getByRole('alertdialog')).toContainText('This session has no folder.');
  await overlay.keyboard.press('Enter');
  await until('dismissed', async () => (await snap()).alert === null);
  await until('the overlay gone', async () => !(await overlayShown()));
});

test('a transfer shows in the corner at the size of its row; Show in Finder, then Dismiss', async () => {
  expect((await views()).corner?.visible).toBe(false);
  const id = await a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.beginTransfer('Sending “x” to This Mac', 1000, null));
  // Shown once it has taken a moment.
  await until('the corner', async () => (await views()).corner?.visible === true, 5000);
  await expect(corner.getByText('Sending “x” to This Mac')).toBeVisible();
  await until('sized to its row', async () => { const v = await views(); return v.corner !== null && v.corner.bounds.width === 300 && v.corner.bounds.height > 40 && v.corner.bounds.height < 120; });
  const v = await views();
  expect(v.corner?.bounds).toEqual(v.layout.corner);
  // The corner doesn't take the keys from the terminal.
  expect(v.corner?.focused).toBe(false);

  await a().app.evaluate((_e, id) => { (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.finishTransfer(id, 'Downloaded “x”', 'In Downloads as “x”', { reveal: '/tmp/zm-x' }); }, id);
  await corner.getByRole('button', { name: 'Show in Finder' }).click();
  await until('shown in Finder', async () => (await recorded()).revealed.includes('/tmp/zm-x'));
  await corner.getByRole('button', { name: 'Dismiss' }).click();
  await until('the corner gone', async () => (await views()).corner?.visible === false);
  expect(await overlayShown()).toBe(false);
});
