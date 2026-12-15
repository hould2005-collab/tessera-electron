// The sidebar, the refused panel and the menus in the real app, on This Mac in the test profile.
// A session started outside the app with web sharing off is turned away by zellij: its panel's
// Copy and Open in Terminal are recorded (the test profile's clipboard and opened files), and
// Turn On Sharing shows it in its terminal. Context menus aren't shown in the test profile;
// they're kept, and clicked by id as a person would.

import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Store } from '../../src/app/store';
import { refusedTexts } from '../../src/core/detail';
import { localEnvironment } from '../../src/core/environment';
import { agentFree } from '../support/agent-free';
import type { MenuEntry } from '../../src/core/menus';
import { testProfile } from '../../src/core/profile';
import type { Menus } from '../../src/main/menu';
import type { Recorded } from '../../src/main/platform';
import type { AppWindow } from '../../src/main/window';
import { launchApp, printLogsOnFailure, type TestApp } from './app';
import { until } from './throwaway-zellij';

const MAC = randomUUID().toUpperCase();
const NAME = 'zm-unshared';
interface TesseraTest { store: Store; window: AppWindow; menus: Menus; recorded: Recorded }
let t: TestApp | undefined;
printLogsOnFailure(() => t);

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  test.setTimeout(120_000);
  t = await launchApp({ state: JSON.stringify({ hosts: [{ id: MAC, name: 'This Mac', kind: 'local' }], folders: {} }) });
  await until('This Mac ready', () => a().app.evaluate(() =>
    (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.hosts[0]?.state.kind === 'ready'), 60_000);
  // Started as a terminal elsewhere would: the app's zellij and web server, sharing off.
  const config = join(a().root, 'unshared.kdl');
  writeFileSync(config, `web_server_port ${String(a().port)}\nweb_sharing "off"\nshow_startup_tips false\nshow_release_notes false\n`);
  const env = agentFree({ ...localEnvironment(process.env, a().home, testProfile(a().root, a().port).zellijSocketDir ?? undefined), HOME: a().home, TERM: 'xterm-256color' }, a().root);
  const r = spawnSync('zellij', ['--config', config, 'attach', '--create-background', NAME], { env, encoding: 'utf8', timeout: 20_000, stdio: ['ignore', 'pipe', 'pipe'] });
  if (r.status !== 0) throw new Error(`couldn't start ${NAME}: ${r.stderr}`);
  await until('the session listed', async () => {
    await a().app.evaluate((_e, mac) => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.host(mac)?.refreshSessions(), MAC);
    return (await row())?.status === 'running';
  }, 30_000);
});
test.afterAll(async () => { await t?.close(); });

/** The app, launched. */
const a = (): TestApp => { if (t === undefined) throw new Error('not launched'); return t; };
const sidebarRow = () => a().page.getByRole('button', { name: NAME, exact: true });

/** The session's row in the snapshot. */
const row = () => a().app.evaluate((_e, name) => {
  const r = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.snapshot().hosts[0]?.sessions.find((x) => x.ref.name === name);
  return r === undefined ? undefined : { status: r.item.status, refused: r.refused, favourite: r.favourite };
}, NAME);
const recorded = () => a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.recorded);
const alert = () => a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.snapshot().alert);
/** The last context menu's item ids, kept by main instead of being shown. */
const contextIds = () => a().app.evaluate(() => {
  const m: MenuEntry[] = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.menus.lastContext ?? [];
  return m.flatMap((e) => (e === 'separator' ? [] : [e.id]));
});
const click = (id: string) => a().app.evaluate((_e, id) => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.menus.click(id), id);
/** What is going on when a quit hangs (CI keeps nothing else): the row, the views, and the zellij commands still running. */
const stuck = async (): Promise<string> => {
  const app = await a().app.evaluate((_e, name) => {
    const tt = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest;
    const r = tt.store.snapshot().hosts[0]?.sessions.find((x) => x.ref.name === name);
    const views = tt.window.win.contentView.children.flatMap((c) => ('webContents' in c ? [c as Electron.WebContentsView] : []))
      .map((v) => `${v.getVisible() ? 'shown' : 'hidden'} ${v.webContents.getURL().slice(0, 120)}`);
    return JSON.stringify({ row: r === undefined ? null : { status: r.item.status, ending: r.ending, attached: r.attached, refused: r.refused }, views }, null, 1);
  }, NAME);
  // Command lines only (the environment would go into a public log); the socket folder is under the root.
  const ps = spawnSync('ps', ['-axww', '-o', 'pid=,etime=,command='], { encoding: 'utf8' }).stdout.split('\n')
    .filter((l) => l.includes(a().root) && !l.includes('ps -axww'))
    .map((l) => l.trim().slice(0, 400));
  return `${app}\nzellij processes:\n${ps.join('\n')}`;
};
/** Whether a terminal view is on screen. */
const viewShown = () => a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.window.win.contentView.children
  .some((c) => 'webContents' in c && (c as Electron.WebContentsView).getVisible() && !(c as Electron.WebContentsView).webContents.getURL().includes('index.html#')));

test('a session started with web sharing off is turned away: the panel, Copy, Open in Terminal', async () => {
  await sidebarRow().click();
  await expect(a().page.getByText(refusedTexts.why)).toBeVisible({ timeout: 30_000 });
  expect((await row())?.refused).toBe(true);
  // Nothing is attached to it: the count comes from the host.
  await expect(a().page.getByText(refusedTexts.how(0))).toBeVisible({ timeout: 15_000 });
  await expect(sidebarRow().getByTitle(/Web sharing is off/)).toBeVisible();
  expect(await viewShown()).toBe(false);

  await a().page.getByRole('button', { name: 'Do it by hand' }).click();
  const command = (await a().page.locator('.command').textContent()) ?? '';
  expect(command).toContain(NAME);
  await a().page.getByRole('button', { name: 'Copy', exact: true }).click();
  await expect(a().page.getByRole('button', { name: 'Copied' })).toBeVisible();
  await until('copied', async () => (await recorded()).clipboard.at(-1) === command);

  await a().page.getByRole('button', { name: 'Open in Terminal' }).click();
  await until('opened', async () => (await recorded()).opened.length === 1);
  const file = (await recorded()).opened[0] ?? '';
  expect(file.startsWith(join(a().root, 'temp'))).toBe(true);
  expect(file).toMatch(/\.command$/);
  expect(readFileSync(file, 'utf8')).toContain(command);
  expect(await alert()).toBeNull();
});

test('Turn On Sharing shows it in its terminal', async () => {
  test.setTimeout(90_000);
  await a().page.getByRole('button', { name: 'Turn On Sharing' }).click();
  await until('shared', async () => (await row())?.refused === false, 30_000);
  await until('its terminal', viewShown, 30_000);
  await expect(a().page.getByText(refusedTexts.why)).toHaveCount(0);
  await expect(sidebarRow().getByTitle(/Web sharing is off/)).toHaveCount(0);
  expect(await alert()).toBeNull();
});

test("a session's menu, clicked by id; the menu bar's item undoes it; a disabled item does nothing", async () => {
  await sidebarRow().click({ button: 'right' });
  await until('the menu', async () => (await contextIds()).length > 0);
  const ids = await contextIds();
  expect(ids).toEqual(expect.arrayContaining(['ctx.session.open', 'ctx.session.favourite', 'ctx.session.quit', 'ctx.session.delete']));
  // A session not named for a folder has no path to copy.
  expect(ids).not.toContain('ctx.session.copyPath');
  expect(await click('ctx.session.favourite')).toBe(true);
  await until('a favourite', async () => (await row())?.favourite === true);
  await expect(a().page.getByRole('region', { name: 'Favourites' }).getByRole('button', { name: NAME, exact: true })).toBeVisible();
  // The menu is gone once clicked: the same id now means the menu bar's, which has none.
  expect(await contextIds()).toEqual([]);

  // The Session menu acts on the selected session, which this is.
  expect(await click('session.favourite')).toBe(true);
  await until('not a favourite', async () => (await row())?.favourite === false);
  await expect(a().page.getByRole('region', { name: 'Favourites' })).toHaveCount(0);
  // No viewer tabs: Show Viewer is disabled, and Electron's own items aren't the app's to click.
  expect(await click('view.viewer')).toBe(false);
  expect(await click('app.quit')).toBe(false);
});

test('Quit Session from its menu ends it, and its terminal goes', async () => {
  test.setTimeout(60_000);
  await sidebarRow().click({ button: 'right' });
  await until('the menu', async () => (await contextIds()).includes('ctx.session.quit'));
  expect(await click('ctx.session.quit')).toBe(true);
  // Past killSession's own time limit, so a failed quit says why in its alert.
  try {
    await until('ended, or an alert', async () => (await row())?.status !== 'running' || (await alert()) !== null, 40_000);
  } catch (e) {
    process.stderr.write(`--- Quit Session didn't end it ---\n${await stuck()}\n`);
    throw e;
  }
  expect(await alert()).toBeNull();
  await until('no terminal', async () => !(await viewShown()), 15_000);
});
