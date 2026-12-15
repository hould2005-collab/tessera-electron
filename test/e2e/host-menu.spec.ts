// The Host menu in the real app, on This Mac in the test profile. Its items are clicked as macOS
// clicks them: Electron's own menu items, which tick a checkbox themselves. Full Access asks
// before it turns on and is saved; an agent's install asks first, and Cancel runs nothing (the
// installs themselves are test/hosts/installs.test.ts'); the setup prompt is opened as a file to
// edit and copied with the edit (both recorded); Reconnect connects again; Remove Host, from
// the host's ⋯ menu, asks, then removes it from the hosts and state.json.

import { randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Store } from '../../src/app/store';
import type { MenuEntry } from '../../src/core/menus';
import type { Menus } from '../../src/main/menu';
import type { Recorded } from '../../src/main/platform';
import { launchApp, printLogsOnFailure, type TestApp } from './app';
import { until } from './throwaway-zellij';

const MAC = randomUUID().toUpperCase();
interface TesseraTest { store: Store; menus: Menus; recorded: Recorded }
let t: TestApp | undefined;
let overlay: Page;
printLogsOnFailure(() => t);
const a = (): TestApp => { if (t === undefined) throw new Error('not launched'); return t; };

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  test.setTimeout(120_000);
  t = await launchApp({ state: JSON.stringify({ hosts: [{ id: MAC, name: 'This Mac', kind: 'local' }], folders: { [MAC]: [{ path: '~/zm-remembered' }] } }) });
  overlay = await a().appPage('overlay');
  await until('This Mac ready', async () => (await host())?.state === 'ready', 60_000);
});
test.afterAll(async () => { await t?.close(); });

const host = () => a().app.evaluate(() => {
  const h = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.snapshot().hosts[0];
  return h === undefined ? undefined : { state: h.state.kind, fullAccess: h.fullAccess, installing: h.installing, tools: h.tools };
});
const snap = () => a().app.evaluate(() => {
  const s = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.snapshot();
  return { confirm: s.confirm, confirmInstall: s.confirmInstall, alert: s.alert, hosts: s.hosts.length };
});
const recorded = () => a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.recorded);
const dispatch = (i: Parameters<Store['dispatch']>[0]) =>
  a().app.evaluate((_e, i) => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.dispatch(i), i);

/** The menu bar's item, as Electron holds it: what macOS shows. */
const shown = (id: string) => a().app.evaluate(({ Menu }, id) => {
  const m = Menu.getApplicationMenu()?.getMenuItemById(id);
  return m === null || m === undefined ? null : { label: m.label, enabled: m.enabled, checked: m.checked };
}, id);
/** Clicks the menu bar's item as macOS does: Electron's own click, which ticks a checkbox before the app hears of it. */
const press = async (id: string) => (await pressed(id)) !== null;
/** …and the item's tick straight after, before the app has answered (null: not clicked). */
const pressed = (id: string) => a().app.evaluate(({ Menu }, id) => {
  const m = Menu.getApplicationMenu()?.getMenuItemById(id);
  if (m?.enabled !== true) return null;
  (m.click as () => void)();
  return { checked: Menu.getApplicationMenu()?.getMenuItemById(id)?.checked ?? null };
}, id);
/** The last context menu's items, kept by main instead of being shown (test profile). */
const contextItems = () => a().app.evaluate(() => {
  const all = (es: readonly MenuEntry[]): { id: string; enabled: boolean }[] =>
    es.flatMap((e) => (e === 'separator' ? [] : [{ id: e.id, enabled: e.enabled }, ...all(e.submenu ?? [])]));
  return all((globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.menus.lastContext ?? []);
});
const clickContext = (id: string) => a().app.evaluate((_e, id) => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.menus.click(id), id);
const saved = () => JSON.parse(readFileSync(join(a().root, 'support/data-v1/state.json'), 'utf8')) as { hosts: { id: string; fullAccess?: boolean }[]; folders: Record<string, unknown> };
const savedHosts = () => saved().hosts;
const answered = () => until('answered', async () => { const s = await snap(); return s.confirm === null && s.confirmInstall === null; });

test('Full Access asks before it turns on, is saved, and turns off without asking', async () => {
  expect(await shown('host.fullAccess')).toEqual({ label: 'Full Access for tessera', enabled: true, checked: false });
  // It asks first, so it isn't ticked yet.
  expect(await pressed('host.fullAccess')).toEqual({ checked: false });
  await expect(overlay.getByRole('alertdialog')).toContainText('Give This Mac full access?');
  // Esc keeps it off, and the menu says so, though macOS ticked it when it was clicked.
  await overlay.keyboard.press('Escape');
  await answered();
  expect((await host())?.fullAccess).toBe(false);
  await until('unticked', async () => (await shown('host.fullAccess'))?.checked === false, 3000);

  expect(await press('host.fullAccess')).toBe(true);
  await overlay.getByRole('button', { name: 'Give Full Access' }).click();
  await until('on', async () => (await host())?.fullAccess === true);
  await until('saved', () => savedHosts()[0]?.fullAccess === true);
  await until('ticked', async () => (await shown('host.fullAccess'))?.checked === true, 3000);

  // Turning it off asks nothing.
  expect(await press('host.fullAccess')).toBe(true);
  await until('off', async () => (await host())?.fullAccess === false);
  expect((await snap()).confirm).toBeNull();
  await until('saved off', () => savedHosts()[0]?.fullAccess !== true);
  await until('unticked', async () => (await shown('host.fullAccess'))?.checked === false, 3000);
});

test("an agent's install asks first; Cancel runs nothing", async () => {
  // This Mac's own agents may be installed; one that is can't be installed again.
  const tools = (await host())?.tools ?? {};
  const command = ['claude', 'codex', 'agy'].find((c) => tools[c] === undefined || tools[c].kind === 'missing');
  test.skip(command === undefined, 'every agent is installed on this Mac');
  expect((await shown('host.installAgent'))?.enabled).toBe(true);
  const id = `host.installAgent.${command ?? ''}`;
  expect(await press(id)).toBe(true);
  await expect(overlay.getByRole('alertdialog')).toContainText(/Install .+ on This Mac\?/);
  await expect(overlay.getByRole('alertdialog')).toContainText('without sudo');
  await overlay.getByRole('button', { name: 'Cancel' }).click();
  await answered();
  await new Promise((r) => setTimeout(r, 500));
  expect((await host())?.installing).toBeNull();
  expect((await snap()).alert).toBeNull();
});

test('Edit Shell Setup Prompt opens it as a file; Copy puts the edited prompt on the clipboard', async () => {
  expect(await press('host.editSetupPrompt')).toBe(true);
  await until('opened', async () => (await recorded()).opened.some((f) => f.endsWith('/Setup Prompt.md')));
  const file = (await recorded()).opened.find((f) => f.endsWith('/Setup Prompt.md')) ?? '';
  expect(file).toBe(join(a().root, 'support/data-v1/Setup Prompt.md'));
  const made = readFileSync(file, 'utf8');
  expect(made.startsWith('<!--')).toBe(true);
  // As the person would edit it.
  writeFileSync(file, `${made}\n\nZM-EDITED: also set up my aliases.\n`);

  expect(await press('host.copySetupPrompt')).toBe(true);
  await until('copied', async () => (await recorded()).clipboard.length > 0);
  const prompt = (await recorded()).clipboard.at(-1) ?? '';
  expect(prompt).toContain('ZM-EDITED: also set up my aliases.');
  // Filled in for This Mac.
  expect(prompt).not.toContain('{{');
  expect(prompt).toContain('This Mac is this Mac, where you run');
  // The file's note to the person isn't part of it.
  expect(prompt.startsWith('<!--')).toBe(false);
  await expect(overlay.getByRole('alertdialog')).toContainText('The shell setup prompt for this Mac is on the clipboard.');
  await overlay.keyboard.press('Enter');
  await until('dismissed', async () => (await snap()).alert === null);

  // Opened again, the edit is kept.
  expect(await press('host.editSetupPrompt')).toBe(true);
  await until('opened again', async () => (await recorded()).opened.filter((f) => f === file).length === 2);
  expect(readFileSync(file, 'utf8')).toContain('ZM-EDITED');
});

test('Reconnect connects again', async () => {
  test.setTimeout(90_000);
  expect((await shown('host.reconnect'))?.label).toBe('Reconnect This Mac');
  // Connecting starts at once, so it is read in the same turn as the click.
  const state = await a().app.evaluate(async ({ Menu }) => {
    const m = Menu.getApplicationMenu()?.getMenuItemById('host.reconnect');
    if (m !== null && m !== undefined) (m.click as () => void)();
    await new Promise((r) => setTimeout(r, 0));
    return (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.hosts[0]?.state.kind;
  });
  expect(state).toBe('connecting');
  await until('ready again', async () => (await host())?.state === 'ready', 60_000);
  expect((await snap()).alert).toBeNull();
});

test("Remove Host, from the host's ⋯ menu, asks, then removes it from the hosts and state.json", async () => {
  await a().page.getByRole('button', { name: 'This Mac actions' }).click();
  await until('the menu', async () => (await contextItems()).length > 0);
  expect((await contextItems()).map((i) => i.id)).toEqual(expect.arrayContaining([
    'ctx.host.newSession', 'ctx.host.reconnect', 'ctx.host.installAgent', 'ctx.host.fullAccess', 'ctx.host.copySetupPrompt', 'ctx.host.editSetupPrompt', 'ctx.host.remove',
  ]));
  expect(await clickContext('ctx.host.remove')).toBe(true);
  const dialog = overlay.getByRole('alertdialog');
  await expect(dialog).toContainText('Remove This Mac?');
  await expect(dialog).toContainText('Its sessions keep running on the host. The folders remembered for it are forgotten.');
  await overlay.getByRole('button', { name: 'Cancel' }).click();
  await answered();
  expect((await snap()).hosts).toBe(1);

  await dispatch({ kind: 'askRemoveHost', host: MAC });
  await overlay.getByRole('button', { name: 'Remove Host' }).click();
  await until('removed', async () => (await snap()).hosts === 0, 20_000);
  await until('saved', () => savedHosts().length === 0);
  expect(saved().folders).toEqual({});
  expect(await shown('host.none')).toEqual({ label: 'Select a session to choose its host', enabled: false, checked: false });
  expect(await shown('host.addHost')).not.toBeNull();
});
