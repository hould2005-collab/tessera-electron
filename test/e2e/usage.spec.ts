// The counts of what the person does, in the real app (src/core/usage.ts): a menu item, a
// context menu's, a key main takes, a click in the window's page, a palette command and a
// notification each count by how they were done, in usage.json in the profile's support
// folder: a little after, and at quit.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { expect, test, type Page } from '@playwright/test';
import type { Store } from '../../src/app/store';
import type { Menus } from '../../src/main/menu';
import type { MainPlatform } from '../../src/main/platform';
import type { AppWindow } from '../../src/main/window';
import { launchApp, printLogsOnFailure, type TestApp } from './app';
import { until } from './throwaway-zellij';

interface TesseraTest { store: Store; window: AppWindow; menus: Menus; platform: MainPlatform }
let t: TestApp | undefined;
printLogsOnFailure(() => t);

const a = (): TestApp => { if (t === undefined) throw new Error('not launched'); return t; };
const snap = () => a().app.evaluate(() => {
  const s = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.snapshot();
  return { sidebarHidden: s.settings.sidebarHidden, fontDelta: s.settings.fontDelta, overlay: s.overlay };
});
const click = (id: string) => a().app.evaluate((_e, id) => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.menus.click(id), id);
const usageFile = () => join(a().root, 'support/data-v1/usage.json');
const written = (): unknown => { try { return JSON.parse(readFileSync(usageFile(), 'utf8')); } catch { return null; } };

test.afterAll(async () => { await t?.close(); });

test('each way of doing something counts as itself, and the counts are written', async () => {
  test.setTimeout(120_000);
  t = await launchApp({ state: JSON.stringify({ hosts: [], folders: {} }) });
  const page: Page = a().page;
  const overlay = await a().appPage('overlay');

  // The strip's + asks for its menu (kept, in the test profile), and an item of it is clicked.
  await page.getByRole('button', { name: 'New', exact: true }).click();
  await until('the + menu', () => a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.menus.lastContext !== null));
  expect(await click('ctx.add.addHost')).toBe(true);
  await until('the sheet', async () => (await snap()).overlay?.kind === 'addHost');
  // Put away by the store itself: not counted.
  await a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.dispatch({ kind: 'closeOverlay' }));

  await page.getByTitle('Hide the sidebar (⌃⌘S)').click();
  await until('hidden by a click', async () => (await snap()).sidebarHidden);
  expect(await click('view.sidebar')).toBe(true);
  await until('shown from the menu', async () => !(await snap()).sidebarHidden);

  // ⌘=, which main takes before the menu (`appKey`).
  await a().app.evaluate(() => {
    (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.window.win.webContents.sendInputEvent({ type: 'keyDown', keyCode: '=', modifiers: ['meta'] });
  });
  await until('bigger by a key', async () => (await snap()).fontDelta === 1);

  expect(await click('session.runCommand')).toBe(true);
  const line = overlay.getByRole('textbox', { name: 'Go to or run' });
  await expect(line).toBeFocused();
  await overlay.keyboard.type('sidebar');
  await overlay.keyboard.press('Enter');
  await until('hidden from the palette', async () => (await snap()).sidebarHidden);

  await a().app.evaluate(() => {
    (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.platform.notificationClicked({
      key: 'k', host: 'nowhere', session: 's', paneID: 1, title: 'Claude Code', subtitle: '', body: '', sound: false,
    });
  });

  const counts = {
    'fontStep.+1': { key: 1 },
    focusAgent: { notification: 1 },
    'palette.commands': { menu: 1 },
    addHost: { context: 1 },
    'sidebar.hide': { mouse: 1, palette: 1 },
    'sidebar.show': { menu: 1 },
  };
  // A little after the last change.
  await until('usage.json', () => isDeepStrictEqual(written(), { version: 1, counts }), 15_000);

  // One more, and the app quits before it would be written: quitting writes it.
  expect(await click('view.fontReset')).toBe(true);
  let atQuit: unknown = null;
  await a().close(() => { atQuit = written(); });
  t = undefined;
  expect(atQuit).toEqual({ version: 1, counts: { ...counts, fontReset: { menu: 1 } } });
});
