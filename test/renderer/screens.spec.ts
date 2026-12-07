// The main screens with 0.2's demo data, compared with pictures made on a Mac
// (screens.spec.ts-snapshots): the window, the palette, New Session, a question, the viewer,
// the transfers and Favourites, in Night; the window, the palette and the viewer in Day. A change meant to show makes them again with
// `npx playwright test test/renderer/screens.spec.ts --update-snapshots`; look at them before
// committing.
//
// What the page draws depends on the Mac: its macOS, its display's scale and its fonts (the
// mono font is a Nerd Font when installed). `made-on.txt` says how the pictures' Mac draws, and
// on any other Mac (CI's too) the tests are skipped, saying why, rather than failing on fonts.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { release } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Snapshot } from '../../src/core/api';
import { nameForDisplayPath } from '../../src/core/session-name';
import { MAC, SERVER } from '../../src/renderer/demo/fixtures';
import { launchDemo, type DemoApp } from './demo';

const madeOn = join(import.meta.dirname, 'screens.spec.ts-snapshots', 'made-on.txt');
let d: DemoApp;
let otherMac: string | null = null;

/** How this Mac draws: macOS's major version, the scale, and the width of a line in each font. */
async function drawing(): Promise<string> {
  const page = await d.page.evaluate(() => {
    const c = document.createElement('canvas').getContext('2d');
    const width = (font: string) => {
      if (c === null) return 0;
      c.font = font;
      return Math.round(c.measureText('mmmmmmmmmmlli0Oag~/').width * 100) / 100;
    };
    const mono = getComputedStyle(document.documentElement).getPropertyValue('--mono');
    return { scale: devicePixelRatio, mono: width(`100px ${mono}`), sans: width(`100px ${getComputedStyle(document.body).fontFamily}`) };
  });
  return `darwin ${release().split('.')[0] ?? ''}, ${String(page.scale)}x, mono ${String(page.mono)}, sans ${String(page.sans)}`;
}

test.beforeAll(async () => {
  d = await launchDemo();
  await d.open();
  const here = await drawing();
  if (['all', 'changed'].includes(test.info().config.updateSnapshots)) { writeFileSync(madeOn, `${here}\n`); return; }
  const there = existsSync(madeOn) ? readFileSync(madeOn, 'utf8').trim() : '(none)';
  if (there !== here) otherMac = `the pictures were made on a Mac that draws otherwise (${there}; this one: ${here})`;
});
test.afterAll(async () => { await d.close(); });
test.beforeEach(() => { test.skip(otherMac !== null, otherMac ?? ''); });

/**
 * Scroll bars hidden for the picture: with a mouse, macOS shows them always (and they take
 * room), so a Mac with a mouse would differ from one with a trackpad, where they show only
 * while scrolling.
 */
const same = { maxDiffPixelRatio: 0.002, style: '* { scrollbar-width: none !important; }' };
/** The demo's snapshot with this over it, on the overlay's page. */
async function over(o: Partial<Snapshot>, on: DemoApp = d): Promise<void> {
  await on.open({ page: 'overlay', select: '~/code/api' });
  await on.set({ ...(await on.snapshot()), ...o });
}

test('the window: Waiting on you, the hosts, a session selected, its detail', async () => {
  await d.open();
  await expect(d.page).toHaveScreenshot('window.png', same);
});

test('the palette', async () => {
  await over({ overlay: { kind: 'palette', seed: '', nonce: 1 } });
  await expect(d.page.getByRole('listbox').getByRole('option').first()).toBeVisible();
  await expect(d.page).toHaveScreenshot('palette.png', same);
});

test('New Session', async () => {
  await over({ overlay: { kind: 'newSession', host: SERVER } });
  await expect(d.page.getByRole('listbox').getByRole('option').first()).toBeVisible();
  await expect(d.page).toHaveScreenshot('new-session.png', same);
});

test('a question', async () => {
  await over({ confirm: { kind: 'removeHost', host: MAC } });
  await expect(d.page.getByRole('alertdialog')).toBeVisible();
  await expect(d.page).toHaveScreenshot('question.png', same);
});

test('the viewer', async () => {
  await d.open({ viewer: '1' });
  await expect(d.page.getByRole('region', { name: 'Viewer' })).toBeVisible();
  await expect(d.page).toHaveScreenshot('viewer.png', same);
});

test('the transfers in the corner', async () => {
  await d.open({ page: 'corner' });
  await d.set({ ...(await d.snapshot()), transfers: [
    { id: 'a', title: 'Pasting “a.bin” into server', detail: '', total: 120_000_000, done: 30_000_000, state: 'running', reveal: null },
    { id: 'b', title: 'Downloaded “report.pdf”', detail: 'In Downloads as “report.pdf”', total: 100, done: 100, state: 'finished', reveal: '/Users/me/Downloads/report.pdf' },
  ] });
  await expect(d.page.locator('.transfer')).toHaveCount(2);
  await expect(d.page).toHaveScreenshot('transfers.png', same);
});

test('Favourites, across hosts', async () => {
  await d.open();
  const s = await d.snapshot();
  const favs = [{ host: SERVER, name: nameForDisplayPath('~/code/zellij-manager') }, { host: MAC, name: nameForDisplayPath('~/papers/thesis') }];
  await d.set({
    ...s, favourites: favs,
    hosts: s.hosts.map((h) => ({ ...h, sessions: h.sessions.map((r) => ({ ...r, favourite: favs.some((f) => f.host === h.id && f.name === r.ref.name) })) })),
  });
  await expect(d.page.getByRole('region', { name: 'Favourites' })).toBeVisible();
  await expect(d.page).toHaveScreenshot('favourites.png', same);
});

test.describe('Day', () => {
  let day: DemoApp;
  test.beforeAll(async () => { day = await launchDemo({ day: true }); });
  test.afterAll(async () => { await day.close(); });

  test('the window', async () => {
    await day.open();
    await expect(day.page).toHaveScreenshot('window-day.png', same);
  });

  test('the palette', async () => {
    await over({ overlay: { kind: 'palette', seed: '', nonce: 1 } }, day);
    await expect(day.page.getByRole('listbox').getByRole('option').first()).toBeVisible();
    await expect(day.page).toHaveScreenshot('palette-day.png', same);
  });

  test('the viewer', async () => {
    await day.open({ viewer: '1' });
    await expect(day.page.getByRole('region', { name: 'Viewer' })).toBeVisible();
    await expect(day.page).toHaveScreenshot('viewer-day.png', same);
  });
});
