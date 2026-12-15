// The viewer's chrome on its own, with the demo's three tabs: the tabs (the preview one in
// italics), the bar and its buttons, the file's name and its menu, the divider, and filling
// the window. `npm run e2e` builds first.

import { expect, test } from '@playwright/test';
import { launchDemo, type DemoApp } from './demo';

let d: DemoApp;
test.beforeAll(async () => { d = await launchDemo(); });
test.afterAll(async () => { await d.close(); });
test.beforeEach(async () => { await d.open({ viewer: '1' }); });

const tab = (name: string) => d.page.getByRole('tab', { name });
const viewerIntents = async () => (await d.sent()).filter((i) => i.kind === 'viewer' || i.kind === 'viewerTab' || i.kind === 'viewerWidth');
const size = () => d.page.evaluate(() => ({ width: window.innerWidth, height: window.innerHeight }));
const box = async (label: string) => {
  const b = await d.page.getByLabel(label, { exact: true }).boundingBox();
  if (b === null) throw new Error(`no ${label}`);
  return b;
};
// As src/core/layout.ts has them (it can't be loaded here: it brings in the host scripts). The
// sidebar and its line take 261, the divider 5; the terminal keeps 320 and the viewer 300, so on
// a small screen (a CI runner's) the viewer is narrower than its 560.
const widest = (width: number) => Math.max(300, width - 261 - 5 - 320);
const viewerAt = (width: number) => Math.min(560, widest(width));

test('the tabs: the one on screen marked, the preview tab in italics, and where the file is', async () => {
  await expect(d.page.getByRole('tab')).toHaveText(['README.md', 'test', 'routes.ts']);
  await expect(tab('routes.ts')).toHaveAttribute('aria-selected', 'true');
  await expect(tab('README.md')).toHaveAttribute('aria-selected', 'false');
  const style = (name: string) => tab(name).locator('.viewer-tab-name').evaluate((e) => getComputedStyle(e).fontStyle);
  expect(await style('routes.ts')).toBe('italic');
  expect(await style('README.md')).toBe('normal');
  await expect(d.page.getByText('~/code/api/src/routes.ts:42')).toBeVisible();
  await expect(d.page.locator('.viewer-host')).toHaveText('server');
});

test('the chrome sits where the layout puts the viewer, above its content', async () => {
  const { width, height } = await size();
  const v = viewerAt(width);
  expect(await box('Viewer')).toEqual({ x: width - v, y: 0, width: v, height });
  const bar = await d.page.locator('.viewer-bar').boundingBox();
  expect((bar?.y ?? 0) + (bar?.height ?? 0)).toBe(36 + 40 + 1);
  expect(await box('Viewer divider')).toEqual({ x: width - v - 5, y: 0, width: 5, height });
  expect(await d.page.locator('main').boundingBox()).toEqual({ x: 261, y: 0, width: width - v - 5 - 261, height });
});

test('a click shows a tab, a double-click keeps the preview tab, and × closes one', async () => {
  await tab('README.md').click();
  await expect(tab('README.md')).toHaveAttribute('aria-selected', 'true');
  await expect(d.page.getByText('~/code/api/README.md')).toBeVisible();
  await tab('routes.ts').dblclick();
  expect(await tab('routes.ts').locator('.viewer-tab-name').evaluate((e) => getComputedStyle(e).fontStyle)).toBe('normal');
  await tab('test').hover();
  await d.page.getByRole('button', { name: 'Close test' }).click();
  await expect(d.page.getByRole('tab')).toHaveText(['README.md', 'routes.ts']);
  expect(await viewerIntents()).toEqual([
    { kind: 'viewerTab', id: 't1', action: 'select' },
    { kind: 'viewerTab', id: 't3', action: 'select' },
    { kind: 'viewerTab', id: 't3', action: 'keep' },
    { kind: 'viewerTab', id: 't2', action: 'close' },
  ]);
  // A kept tab's double-click asks for nothing more.
  await tab('README.md').dblclick();
  expect((await viewerIntents()).filter((i) => i.kind === 'viewerTab' && i.action === 'keep')).toHaveLength(1);
});

test('the bar: Reload, the ⋯ menu at its button, a tab\'s own menu, and Hide', async () => {
  await d.page.getByRole('button', { name: 'Reload' }).click();
  const more = await box('More');
  await d.page.getByRole('button', { name: 'More' }).click();
  await tab('README.md').click({ button: 'right' });
  await d.page.getByRole('button', { name: 'Hide Viewer' }).click();
  await expect(d.page.getByLabel('Viewer', { exact: true })).toHaveCount(0);
  expect(await viewerIntents()).toEqual([{ kind: 'viewerTab', id: 't3', action: 'reload' }, { kind: 'viewer', action: 'hide' }]);
  expect((await d.requests()).filter((r) => r.kind === 'menu')).toEqual([
    { kind: 'menu', menu: { kind: 'viewer', tab: 't3' }, at: { x: more.x, y: more.y + more.height + 2 } },
    { kind: 'menu', menu: { kind: 'viewerTab', tab: 't1' } },
  ]);
  // The strip's button brings it back.
  await d.page.getByTitle('Show the viewer (⌘\\)').click();
  await expect(d.page.getByLabel('Viewer', { exact: true })).toBeVisible();
});

test("a click on the file's name asks main for its folder's files, under the name; a folder's name is only text", async () => {
  const name = d.page.getByRole('button', { name: 'routes.ts', exact: true });
  await expect(name).toHaveAttribute('aria-haspopup', 'menu');
  const at = await name.boundingBox();
  if (at === null) throw new Error('no name');
  await name.click();
  expect((await d.requests()).filter((r) => r.kind === 'folderMenu')).toEqual([{ kind: 'folderMenu', tab: 't3', at: { x: at.x, y: at.y + at.height + 2 } }]);
  await tab('test').click();
  await expect(d.page.getByText('~/code/api/test')).toBeVisible();
  await expect(d.page.getByRole('button', { name: 'test', exact: true })).toHaveCount(0);
});

test('Fill Window covers the sidebar and the terminal\'s place, leaving room for the window\'s buttons; the same again leaves it', async () => {
  const { width, height } = await size();
  await d.page.getByRole('button', { name: 'Fill Window' }).click();
  expect(await box('Viewer')).toEqual({ x: 0, y: 0, width, height });
  await expect(d.page.getByLabel('Viewer divider')).toHaveCount(0);
  expect((await tab('README.md').boundingBox())?.x).toBeGreaterThanOrEqual(78);
  // Nothing of the sidebar is reachable under it.
  expect(await d.page.evaluate(() => document.elementFromPoint(40, 300)?.closest('.viewer') !== null)).toBe(true);
  await expect(d.page.getByRole('button', { name: 'Fill Window' })).toHaveAttribute('aria-pressed', 'true');
  await d.page.getByRole('button', { name: 'Fill Window' }).click();
  expect((await box('Viewer')).width).toBe(viewerAt(width));
  // A double-click on the tab bar, beside the tabs, does the same.
  const tabs = await d.page.locator('.viewer-tabs').boundingBox();
  await d.page.mouse.dblclick((tabs?.x ?? 0) + (tabs?.width ?? 0) - 20, (tabs?.y ?? 0) + 18);
  expect((await box('Viewer')).width).toBe(width);
  expect((await viewerIntents()).map((i) => (i.kind === 'viewer' ? i.action : i.kind))).toEqual(['fill', 'fill', 'fill']);
});

test('the divider drags the viewer wider and narrower, within what the terminal and the viewer need', async () => {
  const { width } = await size();
  const y = (await box('Viewer divider')).y + 200;
  const drag = async (to: (x: number) => number) => {
    const h = await box('Viewer divider');
    await d.page.mouse.move(h.x + 2, y);
    await d.page.mouse.down();
    await d.page.mouse.move(to(h.x + 2), y, { steps: 4 });
    await d.page.mouse.up();
  };
  // From the narrowest first, so a small screen still has room to drag it wider.
  // All the way right: the viewer keeps 300.
  await drag(() => width - 5);
  await expect.poll(async () => (await box('Viewer')).width).toBe(300);
  expect((await d.requests()).filter((r) => r.kind === 'holdResizes')).toEqual([{ kind: 'holdResizes', on: true }, { kind: 'holdResizes', on: false }]);
  expect((await viewerIntents()).at(-1)).toEqual({ kind: 'viewerWidth', width: 300 });
  // 100 to the left: 100 wider.
  const wider = Math.min(400, widest(width));
  await drag((x) => x - 100);
  await expect.poll(async () => (await box('Viewer')).width).toBe(wider);
  expect((await viewerIntents()).at(-1)).toEqual({ kind: 'viewerWidth', width: wider });
  // All the way left: the terminal keeps 320.
  await drag(() => 10);
  await expect.poll(async () => (await box('Viewer')).width).toBe(widest(width));
});

test('with no tabs there is no viewer, and no button for it', async () => {
  await d.open();
  await expect(d.page.getByLabel('Viewer', { exact: true })).toHaveCount(0);
  await expect(d.page.getByTitle('Show the viewer (⌘\\)')).toHaveCount(0);
});
