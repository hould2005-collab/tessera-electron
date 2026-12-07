// The window with no hosts: its page, the sidebar's toggle and the settings it keeps, ⌘W, and
// quitting. `npm run e2e` builds first.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchApp, printLogsOnFailure, type TestApp } from './app';
import { until } from './throwaway-zellij';

let t: TestApp;
printLogsOnFailure(() => t);
test.beforeAll(async () => { t = await launchApp({ settings: { SidebarWidth: 300 } }); });
test.afterAll(async () => { await t.close(); });

const settings = () => JSON.parse(readFileSync(join(t.root, 'support/data-v1/settings.json'), 'utf8')) as Record<string, unknown>;

test('the window opens on the placeholder, with the sidebar as it was', async () => {
  await expect(t.page.getByText('Add a host to begin')).toBeVisible();
  expect(await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getTitle())).toBe('Tessera');
  const box = await t.page.getByRole('complementary', { name: 'Sidebar' }).boundingBox();
  expect(box?.width).toBe(300);
});

test('the sidebar hides and comes back; the setting is kept', async () => {
  await t.page.getByTitle('Hide the sidebar (⌃⌘S)').click();
  await expect(t.page.getByRole('complementary', { name: 'Sidebar' })).toHaveCount(0);
  await until('the setting', () => settings().SidebarHidden === true);
  await t.page.getByTitle('Show the sidebar (⌃⌘S)').click();
  await expect(t.page.getByRole('complementary', { name: 'Sidebar' })).toBeVisible();
  await until('the setting', () => settings().SidebarHidden === false);
  // The data folder's stamp: this run saved in it, counted once however many saves (data-folders.ts).
  expect(JSON.parse(readFileSync(join(t.root, 'support/data-v1/stamp.json'), 'utf8'))).toEqual({ count: 1 });
});

test('dragging the divider sets the width', async () => {
  const grip = t.page.locator('.handle-grip');
  const b = await grip.boundingBox();
  if (b === null) throw new Error('no divider');
  await t.page.mouse.move(b.x + b.width / 2, b.y + 100);
  await t.page.mouse.down();
  await t.page.mouse.move(b.x + b.width / 2 - 60, b.y + 100, { steps: 5 });
  await t.page.mouse.up();
  await until('the setting', () => settings().SidebarWidth === 240);
});

test('⌘W hides the window; the Dock brings it back', async () => {
  const shown = () => t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isVisible());
  await t.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]?.close(); });
  await until('hidden', async () => (await shown()) === false);
  expect(await t.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
  await t.app.evaluate(({ app }) => { app.emit('activate'); });
  await until('shown', async () => (await shown()) === true);
  await expect(t.page.getByText('Add a host to begin')).toBeVisible();
});

test('the frame is kept', async () => {
  await t.app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows()[0]?.setBounds({ x: 60, y: 80, width: 1000, height: 640 }); });
  await until('the frame', () => {
    const f = settings().WindowFrame as { width?: number } | undefined;
    return f?.width === 1000;
  });
});
