// Dragging in the sidebar, with 0.2's demo data: the line where a drop would land, and the
// intents a drop sends (what each does is `dropIntents`'s, in test/core/sidebar.test.ts, and the
// store's, in test/app/store.test.ts).

import { expect, test, type Locator } from '@playwright/test';
import type { Snapshot } from '../../src/core/api';
import { nameForDisplayPath } from '../../src/core/session-name';
import { MAC, SERVER } from '../../src/renderer/demo/fixtures';
import { launchDemo, type DemoApp } from './demo';

let d: DemoApp;
test.beforeAll(async () => { d = await launchDemo(); });
test.afterAll(async () => { await d.close(); });

const ref = (host: string, path: string) => ({ host, name: nameForDisplayPath(path) });
const api = ref(SERVER, '~/code/api');
const row = (name: string, within?: Locator) => (within ?? d.page.locator('body')).getByRole('button', { name, exact: true });
const favourites = () => d.page.getByRole('region', { name: 'Favourites' });
const host = (name: string) => d.page.getByRole('region', { name, exact: true });

/** Picks `from` up and holds it over the top or bottom edge of `to`; `drop` lets go. */
async function hold(from: Locator, to: () => Locator, edge: 'top' | 'bottom'): Promise<{ drop: () => Promise<void> }> {
  const a = await from.boundingBox();
  if (a === null) throw new Error('nothing to drag');
  await d.page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await d.page.mouse.down();
  await d.page.mouse.move(a.x + a.width / 2, a.y + a.height / 2 + 4, { steps: 2 });
  // Favourites may have come up above it meanwhile.
  const b = await to().boundingBox();
  if (b === null) throw new Error('nowhere to drop');
  const x = b.x + b.width / 2, y = edge === 'top' ? b.y + 3 : b.y + b.height - 3;
  await d.page.mouse.move(x, y, { steps: 4 });
  // Not every step of Playwright's drag reaches the page as a dragover: a pause and a move
  // more land one where the pointer stays.
  for (const dy of [1, 0]) { await d.page.waitForTimeout(60); await d.page.mouse.move(x, y + dy); }
  return { drop: () => d.page.mouse.up() };
}

const withFavourites = (s: Snapshot, refs: { host: string; name: string }[]): Snapshot => ({
  ...s,
  favourites: refs,
  hosts: s.hosts.map((h) => ({ ...h, sessions: h.sessions.map((r) => ({ ...r, favourite: refs.some((f) => f.host === h.id && f.name === r.ref.name) })) })),
});

test("a session dragged within its host: a line where it would land, then moved there", async () => {
  await d.open();
  const h = await hold(row('dev'), () => row('api'), 'top');
  await expect(row('api')).toHaveClass(/drop-before/);
  await h.drop();
  expect(await d.sent()).toEqual([{ kind: 'moveSession', host: SERVER, from: 3, to: 0 }]);
  await expect(d.page.locator('.drop-before, .drop-after, .drop-into')).toHaveCount(0);
  // Below the last row.
  await (await hold(row('api'), () => row('www'), 'bottom')).drop();
  expect((await d.sent()).at(-1)).toEqual({ kind: 'moveSession', host: SERVER, from: 0, to: 5 });
});

test('onto another host, or where it already is: no line, nothing sent', async () => {
  await d.open();
  const h = await hold(row('dev'), () => row('thesis'), 'top');
  await expect(d.page.locator('.drop-before, .drop-after')).toHaveCount(0);
  await h.drop();
  await (await hold(row('dev'), () => row('2026-11'), 'top')).drop();
  expect(await d.sent()).toEqual([]);
});

test('Favourites comes up while a session is dragged, and takes it', async () => {
  await d.open();
  await expect(favourites()).toHaveCount(0);
  const h = await hold(row('api'), () => favourites(), 'bottom');
  await expect(favourites()).toContainText('Drop a session here');
  await expect(favourites()).toHaveClass(/drop-into/);
  await h.drop();
  expect(await d.sent()).toEqual([{ kind: 'favourite', ref: api, on: true, at: 0 }]);
  await expect(favourites()).toHaveCount(0);
});

test('let go outside the lists: nothing sent, and Favourites, with none in it, goes again', async () => {
  await d.open();
  const h = await hold(row('api'), () => d.page.locator('main.detail'), 'top');
  await expect(favourites()).toHaveCount(1);
  await h.drop();
  await expect(favourites()).toHaveCount(0);
  expect(await d.sent()).toEqual([]);
});

test("while a row is dragged, a drag that isn't a row's (a file) is refused and shows no line", async () => {
  await d.open();
  const h = await hold(row('dev'), () => row('www'), 'bottom');
  const taken = await row('api').evaluate((el) => {
    const t = new DataTransfer();
    t.items.add(new File(['x'], 'x.txt'));
    const b = el.getBoundingClientRect();
    const over = new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: t, clientX: b.left + 5, clientY: b.top + 2 });
    el.dispatchEvent(over);
    return over.defaultPrevented;
  });
  expect(taken).toBe(false);
  await expect(row('api')).not.toHaveClass(/drop-before/);
  await h.drop();
  expect(await d.sent()).toEqual([{ kind: 'moveSession', host: SERVER, from: 3, to: 5 }]);
});

test("favourites are ordered among themselves, and one dropped in its host's list leaves them", async () => {
  await d.open();
  await d.set(withFavourites(await d.snapshot(), [api, ref(MAC, '~/papers/thesis')]));
  await (await hold(row('thesis', favourites()), () => row('api', favourites()), 'top')).drop();
  expect(await d.sent()).toEqual([{ kind: 'moveFavourite', from: 1, to: 0 }]);
  // Out of Favourites, before This Mac's ~ (thesis comes after it once it leaves).
  await (await hold(row('thesis', favourites()), () => row('~', host('This Mac')), 'top')).drop();
  expect((await d.sent()).slice(1)).toEqual([
    { kind: 'favourite', ref: ref(MAC, '~/papers/thesis'), on: false },
    { kind: 'moveSession', host: MAC, from: 1, to: 0 },
  ]);
});

test('a host by its header, among the hosts only', async () => {
  await d.open();
  const head = (name: string) => host(name).locator('.host-head');
  const h = await hold(head('gpu-box'), () => host('server'), 'top');
  await expect(host('server')).toHaveClass(/drop-before/);
  await h.drop();
  expect(await d.sent()).toEqual([{ kind: 'moveHost', from: 2, to: 0 }]);
  await (await hold(head('server'), () => host('gpu-box'), 'bottom')).drop();
  expect((await d.sent()).at(-1)).toEqual({ kind: 'moveHost', from: 0, to: 2 });
});
