// The window's page on its own: the detail's states and the sidebar's frame, with 0.2's demo
// data. `npm run e2e` builds first.

import { expect, test } from '@playwright/test';
import { nameForDisplayPath } from '../../src/core/session-name';
import { GPU, MAC, SERVER } from '../../src/renderer/demo/fixtures';
import { launchDemo, type DemoApp } from './demo';

let d: DemoApp;
test.beforeAll(async () => { d = await launchDemo(); });
test.afterAll(async () => { await d.close(); });

test('a folder with no session: Start Session', async () => {
  await d.open();
  await expect(d.page.getByText('~/data/runs/2026-11')).toBeVisible();
  await expect(d.page.getByText('No session is running in this folder on server.')).toBeVisible();
  await d.page.getByRole('button', { name: 'Start Session' }).click();
  expect(await d.sent()).toEqual([{ kind: 'start', ref: { host: SERVER, name: nameForDisplayPath('~/data/runs/2026-11') } }]);
});

test('an ended session: Resume', async () => {
  await d.open({ select: '~/notes' });
  await expect(d.page.getByRole('button', { name: 'Resume Session' })).toBeVisible();
  await expect(d.page.getByText('This session ended. Resuming brings back its tabs and panes.')).toBeVisible();
});

test('no hosts, or nothing chosen: the placeholder', async () => {
  await d.open({ state: 'empty' });
  await expect(d.page.getByText('Add a host to begin')).toBeVisible();
  await d.open();
  await d.set({ ...await d.snapshot(), selection: null });
  await expect(d.page.getByText('Choose a session')).toBeVisible();
});

test("a host that can't be reached", async () => {
  await d.open();
  await d.set({ ...await d.snapshot(), selection: { host: GPU, name: nameForDisplayPath('~/train') } });
  await expect(d.page.getByText('Cannot reach gpu-box: Operation timed out')).toBeVisible();
});

test('a running session leaves its place to the terminal', async () => {
  await d.open();
  await d.set({ ...await d.snapshot(), selection: { host: MAC, name: nameForDisplayPath('~') } });
  await expect(d.page.locator('main')).toBeEmpty();
});

test('the sidebar hides; the strip then has the title and the button to show it', async () => {
  await d.open();
  await d.page.getByTitle('Hide the sidebar (⌃⌘S)').click();
  await expect(d.page.getByRole('complementary', { name: 'Sidebar' })).toHaveCount(0);
  await expect(d.page.getByText('~/data/runs/2026-11 — server')).toBeVisible();
  const main = await d.page.locator('main').boundingBox();
  expect(main?.x).toBe(0);
  expect(main?.y).toBe(32);
  await d.page.getByTitle('Show the sidebar (⌃⌘S)').click();
  expect((await d.sent()).filter((i) => i.kind === 'sidebar')).toEqual([{ kind: 'sidebar', hidden: true }, { kind: 'sidebar', hidden: false }]);
});
