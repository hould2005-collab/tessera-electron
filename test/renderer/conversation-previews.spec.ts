// Code and Preview on an agent's blocks of HTML and SVG, and the pictures in a conversation, on
// the conversation's page on its own (conversation-demo.html), with the app's two schemes
// answered by the demo's main as the app's main would (demo-main.mjs): the switch once a block
// has ended, a page in a sandboxed frame that runs, an SVG as an image, what is asked of main,
// thumbnails loaded as they come into view, and pictures of both in Night and Day.

import { join } from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { Conversation } from '../../src/core/conversation';
import type { FromPage } from '../../src/core/conversation-page';
import { pictureURL } from '../../src/core/conversation-pictures';
import { previewPolicy, previewURL } from '../../src/core/conversation-preview';
import {
  demoHead, demoLongConversation, demoPicturesConversation, demoPreviewHTML,
} from '../../src/renderer/demo/conversation-fixtures';

const repo = join(import.meta.dirname, '../..');
const demoPage = join(repo, 'out/renderer/conversation-demo.html');
const shots = join(repo, 'test-results/pictures');
const tab = demoHead.tab;

let app: ElectronApplication;
let page: Page;
const refused: string[] = [];

test.beforeAll(async () => {
  const served = {
    preview: { html: demoPreviewHTML, policy: previewPolicy },
    pictures: [
      { match: 'item=pu1&n=0', picture: 'shotPNG' }, { match: 'item=pu1&n=1', picture: 'attachedPNG' },
      { match: 'item=pv1&n=0', picture: 'shotPNG' }, { match: 'item=pg1&n=0', picture: 'madePNG' },
      { match: `src=${encodeURIComponent('shots/phone.png')}`, picture: 'shotPNG' }, { match: 'far.png', picture: 'screenshotPNG' },
    ],
  };
  app = await electron.launch({
    args: [join(import.meta.dirname, 'demo-main.mjs')],
    env: { ...process.env, DEMO_PAGE: demoPage, DEMO_SERVED: JSON.stringify(served) },
    colorScheme: 'dark',
  });
  page = await app.firstWindow();
  page.on('console', (m) => { if (m.text().includes('Content Security Policy')) refused.push(m.text()); });
});
test.afterAll(async () => { await app.close(); });

async function open(): Promise<void> {
  await page.goto(`file://${demoPage}`);
  await page.locator('.c-page').waitFor();
}
const asked = (): Promise<FromPage[]> => page.evaluate(() => window.__convDemo?.asked ?? []);
/** What the page asked of the app's schemes, as the demo's main heard it. */
const served = (): Promise<string[]> => app.evaluate(() => (globalThis as unknown as { demoAsked: string[] }).demoAsked);

async function showWhole(conversation: Conversation): Promise<void> {
  const seq = await page.evaluate(() => window.__convDemo?.seq ?? 0);
  await page.evaluate(([s, h, c]) => {
    if (window.__convDemo !== undefined) window.__convDemo.seq = s;
    window.__convDemo?.show({ kind: 'show', seq: s, head: h, conversation: c });
  }, [seq + 1, demoHead, conversation] as const);
}
async function patch(p: unknown): Promise<void> {
  await page.evaluate((x) => {
    const d = window.__convDemo;
    if (d === undefined) return;
    d.seq += 1;
    d.show({ kind: 'patch', seq: d.seq, patch: x as never });
  }, p);
}

test('Code and Preview: on a block of HTML or SVG once it has ended, Code first; while it is written, only Copy', async () => {
  await open();
  await showWhole(demoPicturesConversation());
  const done = page.locator('.c-agent').filter({ hasText: 'The menu is wider' });
  await expect(done.locator('.c-previewable')).toHaveCount(2);
  await expect(done.locator('.c-switch-code[aria-pressed="true"]')).toHaveCount(2);
  await expect(done.locator('.c-switch-preview[aria-pressed="false"]')).toHaveCount(2);
  await expect(done.locator('.c-previewable').first()).toHaveAttribute('data-preview', 'html');
  await expect(done.locator('.c-previewable').nth(1)).toHaveAttribute('data-preview', 'svg');
  // The block still being written: code, with its Copy.
  const writing = page.locator('.c-agent').last();
  await expect(writing.locator('.c-block')).toHaveCount(1);
  await expect(writing.locator('.c-previewable, .c-switch')).toHaveCount(0);
  await expect(writing.locator('.c-copy-block')).toHaveCount(1);
  // It ends, and a line comes after it: the switch.
  await patch({
    turns: ['p1', { id: 'p2', state: 'running', error: null, ids: ['pu2', 'pa2'], items: [{ kind: 'append', id: 'pa2', to: 'text', text: '```\n\nThat is all.\n', status: 'running' }] }],
    waiting: [], dropped: 0, droppedTurn: null, made: 0,
  });
  await expect(writing.locator('.c-previewable')).toHaveCount(1);
  // Previewed, then the message ends and is drawn whole: still previewed.
  await writing.locator('.c-switch-preview').click();
  await expect(writing.locator('.c-preview iframe')).toHaveCount(1);
  await patch({
    turns: ['p1', { id: 'p2', state: 'done', error: null, ids: ['pu2', 'pa2'], items: [{ kind: 'append', id: 'pa2', to: 'text', text: '', status: 'done' }] }],
    waiting: [], dropped: 0, droppedTurn: null, made: 0,
  });
  await expect(writing.locator('.c-previewable.previewing .c-preview iframe')).toHaveCount(1);
});

test('a page previewed: in a frame sandboxed to scripts, from main by its place; it runs in an origin of its own', async () => {
  await open();
  await showWhole(demoPicturesConversation());
  const agent = page.locator('.c-agent').filter({ hasText: 'The menu is wider' });
  const block = agent.locator('.c-previewable').first();
  await block.locator('.c-switch-preview').click();
  const frame = block.locator('.c-preview iframe');
  await expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
  await expect(frame).toHaveAttribute('src', previewURL({ tab, turn: 'p1', item: 'pa1', block: 0 }));
  await expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer');
  expect((await frame.boundingBox())?.height).toBe(360);
  await expect(block.locator('pre')).toBeHidden();
  await expect(block.locator('.c-switch-preview')).toHaveAttribute('aria-pressed', 'true');
  // Its script ran, and its origin is opaque.
  await expect(page.frameLocator('.c-preview iframe').locator('#out')).toHaveText('Ran in null');
  // Copy still copies the block, and Open in Viewer asks main for it by its place.
  await block.locator('.c-copy-block').click();
  await block.locator('.c-open-preview').click();
  await block.locator('.c-switch-code').click();
  await expect(block.locator('.c-preview, .c-open-preview')).toHaveCount(0);
  await expect(block.locator('pre')).toBeVisible();
  // Return on a focused switch: a key.
  await block.locator('.c-switch-preview').focus();
  await page.keyboard.press('Enter');
  await expect(block.locator('.c-preview iframe')).toHaveCount(1);
  expect((await asked()).filter((m) => ['copy', 'preview', 'used'].includes(m.kind))).toEqual([
    { kind: 'used', tab, id: 'conversation.showPreview', via: 'mouse' },
    { kind: 'copy', tab, turn: 'p1', item: 'pa1', block: 0 },
    { kind: 'preview', tab, turn: 'p1', item: 'pa1', block: 0 },
    { kind: 'used', tab, id: 'conversation.showCode', via: 'mouse' },
    { kind: 'used', tab, id: 'conversation.showPreview', via: 'key' },
  ]);
  expect((await served()).filter((u) => u.startsWith('zmpreview:'))).toContain(previewURL({ tab, turn: 'p1', item: 'pa1', block: 0 }));
});

test('an SVG previewed: an image of the block, whose script never runs; no frame', async () => {
  await open();
  await showWhole(demoPicturesConversation());
  const block = page.locator('.c-agent').filter({ hasText: 'The menu is wider' }).locator('.c-previewable').nth(1);
  await block.locator('.c-switch-preview').click();
  const img = block.locator('.c-preview-svg img');
  await expect(img).toHaveAttribute('src', /^data:image\/svg\+xml;charset=utf-8,/);
  await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(200);
  await expect(block.locator('iframe')).toHaveCount(0);
  await block.locator('.c-open-preview').click();
  expect((await asked()).filter((m) => m.kind === 'preview')).toEqual([{ kind: 'preview', tab, turn: 'p1', item: 'pa1', block: 1 }]);
});

test('pictures: thumbnails in their turn, a file of the text in place; a web one and one gone are their names; a click asks main', async () => {
  await open();
  await showWhole(demoPicturesConversation());
  const turn = page.locator('.c-turn').first();
  const prompt = turn.locator('.c-user-pictured');
  await expect(prompt.locator('.c-picture img')).toHaveCount(2);
  await expect(prompt.locator('.c-picture img').first()).toHaveAttribute('src', pictureURL({ tab, turn: 'p1', item: 'pu1', which: { n: 0 } }));
  await expect(prompt.locator('.c-picture-name')).toHaveText('[image: https://example.com/mock.png]');
  await expect(prompt.locator('.c-user')).toContainText('The header wraps');
  // The tools' pictures, under their rows.
  await expect(turn.locator('.c-pictured .c-picture img')).toHaveCount(2);
  for (const img of await turn.locator('.c-picture img').all()) {
    await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
  }
  // The agent's: a file drawn, a web address and a file gone as their words.
  const md = turn.locator('.c-agent .c-md');
  await expect(md.locator('img.c-md-picture')).toHaveCount(1);
  await expect(md.locator('img.c-md-picture')).toHaveAttribute('src', pictureURL({ tab, turn: 'p1', item: 'pa1', which: { src: 'shots/phone.png' } }));
  await expect(md.locator('.c-image')).toHaveText(['[image: the mockup]', '[image: the old one]']);
  await expect(md.locator('.c-image').nth(1)).toHaveAttribute('title', 'Couldn’t show shots/gone.png');
  expect((await served()).some((u) => u.includes('example.com'))).toBe(false);
  await prompt.locator('.c-picture').first().click();
  await turn.locator('.c-pictured .c-picture').last().click();
  await md.locator('img.c-md-picture').click();
  expect((await asked()).filter((m) => m.kind === 'picture')).toEqual([
    { kind: 'picture', tab, turn: 'p1', item: 'pu1', n: 0, src: null },
    { kind: 'picture', tab, turn: 'p1', item: 'pg1', n: 0, src: null },
    { kind: 'picture', tab, turn: 'p1', item: 'pa1', n: null, src: 'shots/phone.png' },
  ]);
  expect(refused).toEqual([]);
});

test('a picture far above is loaded only once it comes into view', async () => {
  await open();
  const c = demoLongConversation(40);
  const first = c.turns[0];
  if (first === undefined) throw new Error('no turn');
  const u = first.items[0];
  if (u?.kind !== 'user') throw new Error('no prompt');
  await showWhole({ ...c, turns: [{ ...first, items: [{ ...u, pictures: [{ kind: 'file', path: '/p/far.png' }] }, ...first.items.slice(1)] }, ...c.turns.slice(1)] });
  await expect(page.locator('.c-turn')).toHaveCount(40);
  await page.waitForTimeout(500);
  expect((await served()).filter((x) => x.includes('far.png'))).toEqual([]);
  await page.locator('.c-picture').first().scrollIntoViewIfNeeded();
  await expect.poll(async () => (await served()).filter((x) => x.includes('n=0') && x.includes(encodeURIComponent(first.id))).length).toBe(1);
});

test('pictures of previews and pictures, Night and Day (test-results/pictures)', async () => {
  await open();
  await showWhole(demoPicturesConversation());
  const turn = page.locator('.c-turn').first();
  const block = turn.locator('.c-previewable').first();
  await block.locator('.c-switch-preview').click();
  await expect(page.frameLocator('.c-preview iframe').locator('#out')).toHaveText('Ran in null');
  await turn.locator('.c-previewable').nth(1).locator('.c-switch-preview').click();
  for (const look of ['night', 'day'] as const) {
    await page.emulateMedia({ colorScheme: look === 'day' ? 'light' : 'dark' });
    for (const img of await turn.locator('.c-picture img').all()) await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBeGreaterThan(0);
    await turn.locator('.c-user-pictured').scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(shots, `conversation-pictures-${look}.png`) });
    await block.scrollIntoViewIfNeeded();
    await page.screenshot({ path: join(shots, `conversation-preview-${look}.png`) });
  }
  await page.emulateMedia({ colorScheme: null });
  expect(refused).toEqual([]);
});
