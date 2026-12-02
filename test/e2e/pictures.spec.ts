// Pictures of the real window in its main states, on This Mac in the test profile, for a
// person to look at: the sidebar with a session's terminal, the palette, New Session, a
// question, a transfer in the corner, the viewer beside the terminal, and Favourites. Each is
// the window's page with every shown view drawn at its bounds (pictures.ts). They go in
// test-results/pictures (CI keeps them as window-pictures); nothing compares them.

import { randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Store } from '../../src/app/store';
import type { Menus } from '../../src/main/menu';
import type { AppWindow } from '../../src/main/window';
import { nameForDisplayPath } from '../../src/core/session-name';
import { launchApp, printLogsOnFailure, type TestApp } from './app';
import { picture } from './pictures';
import { until } from './throwaway-zellij';

const MAC = randomUUID().toUpperCase();
const out = join(import.meta.dirname, '../../test-results/pictures');
interface TesseraTest { store: Store; window: AppWindow; menus: Menus }
let t: TestApp | undefined;
let overlay: Page;
printLogsOnFailure(() => t);
const a = (): TestApp => { if (t === undefined) throw new Error('not launched'); return t; };
const dispatch = (i: Parameters<Store['dispatch']>[0]) =>
  a().app.evaluate((_e, i) => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.dispatch(i), i);
const click = (id: string) => a().app.evaluate((_e, id) => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.menus.click(id), id);
/** Whether a terminal view is on screen and has loaded. */
const terminalShown = () => a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.window.win.contentView.children
  .some((c) => 'webContents' in c && (c as Electron.WebContentsView).getVisible() && (c as Electron.WebContentsView).webContents.getURL().startsWith('http://127.0.0.1')));
const shoot = async (name: string) => {
  // Shown in front, so its views draw.
  await a().app.evaluate(() => { const w = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.window.win; w.show(); w.moveTop(); });
  await new Promise((r) => setTimeout(r, 600));
  await picture(a().app, join(out, `${name}.png`));
};

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  test.setTimeout(120_000);
  t = await launchApp({ state: JSON.stringify({ hosts: [{ id: MAC, name: 'This Mac', kind: 'local' }], folders: {} }) });
  overlay = await a().appPage('overlay');
  await until('This Mac ready', () => a().app.evaluate(() =>
    (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.hosts[0]?.state.kind === 'ready'), 60_000);
});
test.afterAll(async () => { await t?.close(); });

test('a session in its terminal, beside the sidebar', async () => {
  test.setTimeout(90_000);
  mkdirSync(join(a().home, 'zm-pictures'));
  await dispatch({ kind: 'newSession', host: MAC, folder: '~/zm-pictures' });
  await until('its terminal', terminalShown, 45_000);
  // zellij draws its first screen a moment after the page loads.
  await new Promise((r) => setTimeout(r, 2000));
  await expect(a().page.getByRole('button', { name: 'zm-pictures', exact: true })).toBeVisible();
  await shoot('1-terminal');
});

test('the palette over it', async () => {
  expect(await click('session.goTo')).toBe(true);
  await expect(overlay.getByRole('textbox', { name: 'Go to or run' })).toBeFocused();
  await shoot('2-palette');
  await overlay.keyboard.press('Escape');
  // Gone before the next test opens another overlay, which a late close would take away.
  await expect(overlay.getByRole('textbox', { name: 'Go to or run' })).toBeHidden();
});

test('New Session', async () => {
  expect(await click('file.newSession')).toBe(true);
  await expect(overlay.getByRole('textbox', { name: 'Folder' })).toBeFocused();
  await expect(overlay.getByRole('listbox', { name: 'Folders' }).getByRole('option').first()).toBeVisible({ timeout: 20_000 });
  await shoot('3-new-session');
  await overlay.keyboard.press('Escape');
  await expect(overlay.getByRole('textbox', { name: 'Folder' })).toBeHidden();
});

test('a question', async () => {
  await dispatch({ kind: 'askRemoveHost', host: MAC });
  await expect(overlay.getByRole('alertdialog')).toBeVisible();
  await shoot('4-question');
  await overlay.keyboard.press('Escape');
  await expect(overlay.getByRole('alertdialog')).toBeHidden();
});

test('a transfer in the corner', async () => {
  const id = await a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.beginTransfer('Sending “report.pdf” to This Mac', 4_000_000, null));
  const corner = await a().appPage('corner');
  await expect(corner.getByText('Sending “report.pdf” to This Mac')).toBeVisible({ timeout: 5000 });
  await shoot('5-transfer');
  // Gone at once, not after a finished row's 6 s, so the next pictures don't have it.
  await dispatch({ kind: 'dismissTransfer', id });
  await expect(corner.getByText('Sending “report.pdf” to This Mac')).toBeHidden();
});

test('a file in the viewer, beside the terminal', async () => {
  const notes = join(a().home, 'zm-pictures/notes.md');
  writeFileSync(notes, '# Notes\n\nThe viewer shows a file of the session\'s host beside its terminal.\n\n- a preview tab, in italics\n- Reload, Fill Window, Edit\n');
  await dispatch({ kind: 'file', action: 'view', file: { host: MAC, path: notes, line: null, isDirectory: false, session: null } });
  await expect(a().page.getByRole('region', { name: 'Viewer' })).toBeVisible({ timeout: 10_000 });
  await new Promise((r) => setTimeout(r, 1000));
  await shoot('6-viewer');
  await dispatch({ kind: 'viewer', action: 'hide' });
});

test('Favourites, above the host', async () => {
  mkdirSync(join(a().home, 'zm-other'));
  await dispatch({ kind: 'newSession', host: MAC, folder: '~/zm-other' });
  await dispatch({ kind: 'favourite', ref: { host: MAC, name: nameForDisplayPath('~/zm-pictures') }, on: true });
  await expect(a().page.getByRole('region', { name: 'Favourites' })).toBeVisible();
  await new Promise((r) => setTimeout(r, 1500));
  await shoot('7-favourites');
});
