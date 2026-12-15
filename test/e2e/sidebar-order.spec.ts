// Favourites and the dragged order in the real app: dragged in the window's sidebar, kept in
// the settings (FavoriteSessions, SessionOrder), and the same after a restart; ⌘1–9 and the
// neighbours (⌘↑↓), through the menu bar's items and the keys, follow it; a favourite dragged
// home counts once. The rows are This Mac's remembered folders; no session runs.

import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { Store } from '../../src/app/store';
import { nameForDisplayPath } from '../../src/core/session-name';
import { launchApp, printLogsOnFailure, type TestApp } from './app';
import { until } from './throwaway-zellij';

const MAC = randomUUID().toUpperCase();
const state = JSON.stringify({
  hosts: [{ id: MAC, name: 'This Mac', kind: 'local' }],
  folders: { [MAC]: ['~/a', '~/b', '~/c'].map((path) => ({ path })) },
});
let t: TestApp | undefined;
printLogsOnFailure(() => t);
test.afterAll(async () => { await t?.close(); });
const a = (): TestApp => { if (t === undefined) throw new Error('not launched'); return t; };

const favourites = (p: Page) => p.getByRole('region', { name: 'Favourites' });
const host = (p: Page) => p.getByRole('region', { name: 'This Mac', exact: true });
const rows = (l: Locator) => l.locator('.session').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
/** Clicks the menu bar's item as macOS does on its shortcut. */
const press = (id: string) => a().app.evaluate(({ Menu }, id) => {
  const m = Menu.getApplicationMenu()?.getMenuItemById(id);
  if (m?.enabled !== true) return false;
  (m.click as () => void)();
  return true;
}, id);
const selected = () => a().app.evaluate(() => (globalThis as unknown as { tesseraTest: { store: Store } }).tesseraTest.store.snapshot().selection?.name ?? null);
const settings = () => JSON.parse(readFileSync(join(a().root, 'support/data-v1/settings.json'), 'utf8')) as Record<string, unknown>;

/** A drag in the window, from the middle of `from` to the top edge of `to`. */
async function drag(p: Page, from: Locator, to: () => Locator): Promise<void> {
  const f = await from.boundingBox();
  if (f === null) throw new Error('nothing to drag');
  await p.mouse.move(f.x + f.width / 2, f.y + f.height / 2);
  await p.mouse.down();
  await p.mouse.move(f.x + f.width / 2, f.y + f.height / 2 + 4, { steps: 2 });
  const b = await to().boundingBox();
  if (b === null) throw new Error('nowhere to drop');
  await p.mouse.move(b.x + b.width / 2, b.y + 3, { steps: 4 });
  // Chromium's dragover comes at most every so often: one lands where the pointer stays.
  for (const dy of [1, 0]) { await p.waitForTimeout(60); await p.mouse.move(b.x + b.width / 2, b.y + 3 + dy); }
  await p.mouse.up();
}

test('a dragged order and a favourite are kept in the settings, and are the same after a restart', async () => {
  test.setTimeout(120_000);
  t = await launchApp({ state });
  const p = a().page;
  await expect(host(p).locator('.session')).toHaveCount(3);
  expect(await rows(host(p))).toEqual(['a', 'b', 'c']);
  await drag(p, host(p).getByRole('button', { name: 'c', exact: true }), () => host(p).getByRole('button', { name: 'a', exact: true }));
  await expect.poll(() => rows(host(p))).toEqual(['c', 'a', 'b']);
  // Favourites comes up as the row is picked up, with none in it yet.
  await drag(p, host(p).getByRole('button', { name: 'b', exact: true }), () => favourites(p));
  await expect.poll(() => rows(favourites(p))).toEqual(['b']);
  expect(await rows(host(p))).toEqual(['c', 'a']);
  const ref = (x: string) => `${MAC}\t${nameForDisplayPath(`~/${x}`)}`;
  await until('the settings written', () => {
    try { return JSON.stringify(settings().FavoriteSessions) === JSON.stringify([ref('b')]); } catch { return false; }
  }, 10_000);
  const kept = settings();
  expect(kept.SessionOrder).toEqual([ref('c'), ref('a'), ref('b')]);
  await t.close();
  t = undefined;

  t = await launchApp({ state, settings: kept });
  const q = a().page;
  await expect(host(q).locator('.session')).toHaveCount(2);
  expect(await rows(favourites(q))).toEqual(['b']);
  expect(await rows(host(q))).toEqual(['c', 'a']);
  // ⌘1–9 and ⌘↑↓ go by the sidebar's order: Favourites first.
  const at = async (id: string, path: string) => { expect(await press(id)).toBe(true); await expect.poll(selected).toBe(nameForDisplayPath(path)); };
  await at('session.place.1', '~/b');
  await at('session.place.3', '~/a');
  await at('session.previous', '~/c');
  await at('session.next', '~/a');
  await at('session.place.2', '~/c');
  // The keys themselves, from the window's page, where main takes them (`appKey`); ⌥⌘[ ⌥⌘]
  // by the keys' place, back and forward through the sessions looked at.
  const key = (keyCode: string, modifiers: ('meta' | 'alt')[]) => a().app.evaluate((_e, k) => {
    (globalThis as unknown as { tesseraTest: { window: { win: Electron.BrowserWindow } } }).tesseraTest.window.win.webContents
      .sendInputEvent({ type: 'keyDown', keyCode: k.keyCode, modifiers: k.modifiers });
  }, { keyCode, modifiers });
  await key('Down', ['meta']);
  await expect.poll(selected).toBe(nameForDisplayPath('~/a'));
  await key('Up', ['meta']);
  await expect.poll(selected).toBe(nameForDisplayPath('~/c'));
  await key('[', ['meta', 'alt']);
  await expect.poll(selected).toBe(nameForDisplayPath('~/a'));
  await key(']', ['meta', 'alt']);
  await expect.poll(selected).toBe(nameForDisplayPath('~/c'));

  // b dragged home, above c: two intents (off, then moved), and one act counted.
  const counts = () => a().app.evaluate(() => (globalThis as unknown as { tesseraTest: { store: Store } }).tesseraTest.store.usage.counts);
  const was = await counts();
  await drag(q, favourites(q).getByRole('button', { name: 'b', exact: true }), () => host(q).getByRole('button', { name: 'c', exact: true }));
  await expect.poll(() => rows(host(q))).toEqual(['b', 'c', 'a']);
  const now = await counts();
  expect(now['favourite.remove']?.mouse).toBe((was['favourite.remove']?.mouse ?? 0) + 1);
  expect(now.moveSession).toEqual(was.moveSession);
});
