// Previews and pictures in a Codex tab of the real app, on This Mac in the test profile, with the
// fake app-server as `codex` (test/support/fake-codex.mjs): never a real Codex. A page previewed
// runs, cut off: a server and a UDP socket of the test's own (FAKE_CODEX_PROBE, the address the
// page tries) hear nothing from it, in its frame or in the viewer. Pictures come from the
// thread's folder through This Mac's host, and open in the viewer. Pictures of both, Night and Day.

import { randomUUID } from 'node:crypto';
import { createSocket, type Socket } from 'node:dgram';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Recorded } from '../../src/main/platform';
import type { Store } from '../../src/app/store';
import { nameForDisplayPath } from '../../src/core/session-name';
import { launchApp, printLogsOnFailure, type TestApp } from './app';
import { picture } from './pictures';
import { until } from './throwaway-zellij';

const MAC = randomUUID().toUpperCase();
const fake = join(import.meta.dirname, '../support/fake-codex.mjs');
interface TesseraTest { store: Store; recorded: Recorded }
let t: TestApp | undefined;
printLogsOnFailure(() => t);
const a = (): TestApp => { if (t === undefined) throw new Error('not launched'); return t; };
const ref = { host: MAC, name: nameForDisplayPath('~/proj') };

/** What reached the probe: TCP connections (HTTP, sockets, preconnect) and UDP packets (STUN). */
const heard: string[] = [];
let tcp: Server | undefined;
let udp: Socket | undefined;
let probe = '';

/** The fake as `codex`, first on the PATH the app's shell finds, its pages trying `probe`. */
function withFakeCodex(home: string): void {
  mkdirSync(join(home, 'fakebin'));
  mkdirSync(join(home, 'proj'));
  writeFileSync(join(home, 'fakebin/codex'), [
    '#!/bin/sh',
    `export FAKE_CODEX_STATE="$HOME/codex-threads.json" FAKE_CODEX_LOG="$HOME/codex.log" FAKE_CODEX_VERSION=0.0.0-fake FAKE_CODEX_PROBE=${probe}`,
    `exec ${JSON.stringify(process.execPath)} ${JSON.stringify(fake)} "$@"`,
    '',
  ].join('\n'));
  chmodSync(join(home, 'fakebin/codex'), 0o755);
  writeFileSync(join(home, '.zshrc'), 'export PATH="$HOME/fakebin:$PATH"\n');
  writeFileSync(join(home, '.bashrc'), 'export PATH="$HOME/fakebin:$PATH"\n');
}

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  test.setTimeout(120_000);
  // What a connection began with says what it was: "GET " a request, 0003 TURN's Allocate.
  tcp = createServer((s) => {
    let said = false;
    s.on('data', (d) => { if (!said) heard.push(`tcp ${d.subarray(0, 4).toString('hex')}`); said = true; s.destroy(); });
    s.on('error', () => undefined);
    setTimeout(() => { if (!said) heard.push('tcp, silent'); s.destroy(); }, 700);
  });
  await new Promise<void>((resolve) => { tcp?.listen(0, '127.0.0.1', resolve); });
  const port = (tcp.address() as { port: number }).port;
  udp = createSocket('udp4');
  udp.on('message', () => { heard.push('udp'); });
  await new Promise<void>((resolve) => { udp?.bind(port, '127.0.0.1', resolve); });
  probe = `http://127.0.0.1:${String(port)}`;
  t = await launchApp({
    state: JSON.stringify({ hosts: [{ id: MAC, name: 'This Mac', kind: 'local' }], folders: { [MAC]: [{ path: '~/proj', lastOpened: null }] } }),
    prepareHome: withFakeCodex,
  });
  await until('This Mac ready', () => a().app.evaluate(() =>
    (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.hosts[0]?.state.kind === 'ready'), 60_000);
});
test.afterAll(async () => {
  await t?.close();
  tcp?.close();
  udp?.close();
});

const dispatch = (i: unknown) => a().app.evaluate(async (_e, x) => {
  await (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.dispatch(x as Parameters<Store['dispatch']>[0]);
}, i);
const counted = () => a().app.evaluate(() => Object.fromEntries(Object.entries((globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.usage.counts)
  .filter(([id]) => id.startsWith('conversation.'))));
/** The viewer's file, on which host, and what its page is served with. */
const viewing = () => a().app.evaluate(async () => {
  const v = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.viewer;
  const d = v.current();
  if (d === null) return null;
  const served = await v.serve(`zmfile://${d.id}${d.path}?v=${String(d.version)}`, 'n');
  return { host: d.host, path: d.path, policy: served?.policy ?? null };
});

async function conversationPage(): Promise<Page> {
  let p: Page | undefined;
  await until('the conversation page', () => { p = a().app.windows().find((w) => w.url().endsWith('/conversation.html')); return p !== undefined; }, 20_000);
  if (p === undefined) throw new Error('no conversation page');
  return p;
}

async function prompt(page: Page, text: string, turns: number): Promise<void> {
  const box = page.locator('.c-composer .c-input');
  await box.pressSequentially(text);
  await box.press('Enter');
  await expect(page.locator('.c-turn')).toHaveCount(turns);
  await expect(page.locator('.c-working')).toHaveCount(0, { timeout: 15_000 });
  await expect(page.locator('.c-turn').last().locator('.c-agent')).toHaveCount(1);
}

/** The window in front, so its views draw, then its picture (pictures.ts). */
async function shoot(name: string): Promise<void> {
  await a().app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.webContents.getURL().endsWith('#window'));
    w?.show(); w?.moveTop();
  });
  await new Promise((r) => setTimeout(r, 600));
  await picture(a().app, join(import.meta.dirname, `../../test-results/pictures/${name}.png`))
    .catch((e: unknown) => { test.info().annotations.push({ type: 'no picture', description: `${name}: ${String(e)}` }); });
}

const refused: string[] = [];

test('a page previewed runs in its frame, cut off: no network, no page, no storage; in the viewer too', async () => {
  test.setTimeout(90_000);
  // The app follows macOS's appearance until told: these pictures are Night's.
  await dispatch({ kind: 'appearance', value: 'night' });
  await dispatch({ kind: 'newConversation', ref, agent: 'codex' });
  const page = await conversationPage();
  // The preview's own tries (http: and ws:) are refused by its policy, as they should be: anything
  // else the page's is not.
  const tries = probe.replace(/^http:\/\//, '');
  page.on('console', (m) => { if (m.text().includes('Content Security Policy') && !m.text().includes(tries)) refused.push(m.text()); });
  await prompt(page, 'preview', 1);
  const blocks = page.locator('.c-agent').last().locator('.c-previewable');
  await expect(blocks).toHaveCount(2);
  await blocks.first().locator('.c-switch-preview').click();
  const frame = page.frameLocator('.c-preview iframe');
  await expect(frame.locator('#out')).toHaveText('Count: 0');
  await frame.locator('#add').click();
  await expect(frame.locator('#out')).toHaveText('Count: 1');
  await expect(frame.locator('#tries')).toHaveText('Origin: null. Reached: nothing.');
  // The page's bridge to main is the page's alone: the preload runs in no frame.
  expect(await frame.locator('body').evaluate(() => typeof (window as unknown as { conversation?: unknown }).conversation)).toBe('undefined');
  // Long enough for a socket, a beacon, ICE's STUN and a preconnect to have gone, if they could.
  await new Promise((r) => setTimeout(r, 3000));
  expect(heard).toEqual([]);
  await expect(frame.locator('#tries')).toHaveText('Origin: null. Reached: nothing.');
  expect(page.url()).toMatch(/\/conversation\.html$/);
  // The SVG, as an image.
  await blocks.nth(1).locator('.c-switch-preview').click();
  await expect.poll(() => blocks.nth(1).locator('.c-preview-svg img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(200);

  // Open in Viewer: the block as a file in the profile's caches, served with the preview's policy.
  await blocks.first().locator('.c-open-preview').click();
  await until('the viewer', async () => (await viewing())?.path.endsWith('/preview.html') === true, 20_000);
  const v = await viewing();
  expect(v?.host).toBe(MAC);
  expect(v?.path).toMatch(new RegExp(`^${a().root}/.*/previews/[0-9a-f-]{36}/preview\\.html$`));
  expect(v?.policy).toMatch(/^sandbox allow-scripts; default-src 'none'/);
  let viewer: Page | undefined;
  await until('the viewer page', () => { viewer = a().app.windows().find((w) => w.url().startsWith('zmfile://') && w.url().includes('/preview.html')); return viewer !== undefined; }, 20_000);
  await expect(viewer?.locator('#out') ?? page.locator('nothing')).toHaveText('Count: 0');
  await expect(viewer?.locator('#tries') ?? page.locator('nothing')).toHaveText('Origin: null. Reached: nothing.');
  await new Promise((r) => setTimeout(r, 3000));
  // Its view's partition keeps its network (other files there load from the web): only TURN's
  // Allocate over TCP, which no policy covers, gets out there (BACKLOG.md).
  expect(heard.filter((x) => x !== 'tcp 00030008')).toEqual([]);
  expect(await a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.recorded.external)).toEqual([]);
  heard.length = 0;
  expect(await counted()).toMatchObject({ 'conversation.showPreview': { mouse: 2 }, 'conversation.openPreview': { mouse: 1 } });
  await shoot('conversation-preview-app-night');
  expect(refused).toEqual([]);
});

test('pictures: thumbnails read from the host, a file gone as its name; a click opens the picture in the viewer', async () => {
  test.setTimeout(90_000);
  const page = await conversationPage();
  await prompt(page, 'pictures', 2);
  const turn = page.locator('.c-turn').last();
  const prompted = turn.locator('.c-user-pictured .c-picture img');
  const tools = turn.locator('.c-pictured .c-picture img');
  await expect(prompted).toHaveCount(2);
  await expect(tools).toHaveCount(3);
  // shot.png, the data attached, shot.png looked at, made.png, the screenshot: by their size.
  const sizes = async () => Promise.all([...await prompted.all(), ...await tools.all()].map((i) => i.evaluate((x: HTMLImageElement) => `${String(x.naturalWidth)}x${String(x.naturalHeight)}`)));
  await expect.poll(sizes).toEqual(['240x150', '96x96', '240x150', '160x160', '240x135']);
  const md = turn.locator('.c-agent .c-md');
  // gone.png is an image too until its load fails: name the one measured.
  const shot = md.locator('img.c-md-picture[data-src="shot.png"]');
  // It loads as it comes into view too, and can be below the fold in a smaller window (CI).
  await expect.poll(() => shot.evaluate((x: HTMLImageElement) => { x.scrollIntoView(); return x.naturalWidth; })).toBe(240);
  // gone.png as well, and it becomes its name once its load fails.
  await md.evaluate((el) => { el.querySelector('img[data-src="gone.png"]')?.scrollIntoView(); });
  await expect(md.locator('.c-image')).toHaveText(['[image: the logo]', '[image: the old one]']);
  // The page stays where the last test left it, away from the end.
  await turn.locator('.c-user-pictured').scrollIntoViewIfNeeded();
  await shoot('conversation-pictures-app-night');

  // A file on the host opens there; data is written to the caches first.
  await tools.first().click();
  await until('shot.png in the viewer', async () => (await viewing())?.path === join(a().home, 'proj/shot.png'), 20_000);
  await tools.last().click();
  await until('the screenshot in the viewer', async () => /\/previews\/[0-9a-f-]{36}\/image\.png$/.test((await viewing())?.path ?? ''), 20_000);
  await shot.click();
  await until('shot.png again', async () => (await viewing())?.path === join(a().home, 'proj/shot.png'), 20_000);
  expect((await counted())['conversation.openPicture']).toEqual({ mouse: 3 });
  expect(refused).toEqual([]);
});

test('Day: the pictures and a preview (test-results/pictures)', async () => {
  const page = await conversationPage();
  await dispatch({ kind: 'appearance', value: 'day' });
  await expect.poll(() => page.evaluate(() => matchMedia('(prefers-color-scheme: light)').matches)).toBe(true);
  await page.locator('.c-turn').last().locator('.c-user-pictured').scrollIntoViewIfNeeded();
  await shoot('conversation-pictures-app-day');
  await page.locator('.c-turn').first().locator('.c-previewable').first().scrollIntoViewIfNeeded();
  await shoot('conversation-preview-app-day');
  await dispatch({ kind: 'appearance', value: 'night' });
});
