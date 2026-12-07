// A program's copy from a hold pane (OSC 52, as neovim yanks over ssh), on This Mac in the test
// profile with `TESSERA_HOLDER=hold`: it reaches the clipboard, which the test profile records
// and never writes; a read is refused; and a replay of the pane copies nothing again.

import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Store } from '../../src/app/store';
import { launchApp, printLogsOnFailure, type TestApp } from './app';
import { until } from './throwaway-zellij';

const MAC = randomUUID().toUpperCase();
interface TesseraTest { store: Store; recorded: { clipboard: string[] } }
interface PanesWindow { __panes?: { text: (pane: number) => string | null; view: { strip: string | null } } }
let t: TestApp | undefined;
printLogsOnFailure(() => t);
let page: Page;

const a = (): TestApp => { if (t === undefined) throw new Error('not launched'); return t; };
const holdBin = () => join(a().home, '.config/zellij-manager-test/bin/hold');
const holdDir = () => join(a().home, '.config/zellij-manager-test/hold');
const listed = (): { name: string }[] => (existsSync(holdBin()) ? execFileSync(holdBin(), ['list', '-d', holdDir()], { encoding: 'utf8' }) : '')
  .split('\n').filter((l) => l !== '').map((l) => JSON.parse(l) as { name: string });
const links = () => spawnSync('ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8' }).stdout.split('\n')
  .filter((l) => l.includes(`link -d ${holdDir()}`)).map((l) => Number(l.trim().split(/\s+/)[0]));

// What neovim does on a yank, and what a program that wants the clipboard's text asks.
const b64 = (s: string) => Buffer.from(s).toString('base64');
const yank = `#!/bin/sh
printf '\\033]52;c;%s\\007' '${b64('yanked ✓\nfrom a pane')}'
printf 'yanked-%s\\n' "$((1+1))"
`;
// It waits a second for an answer, and says how many bytes came.
const ask = `#!/bin/sh
stty -echo -icanon min 0 time 10
printf '\\033]52;c;?\\007'
n=$(dd bs=1 count=4096 2>/dev/null | wc -c)
stty sane
printf 'asked-%s got %s bytes\\n' "$((1+1))" "$((n))"
`;

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  test.setTimeout(120_000);
  t = await launchApp({
    holder: 'hold',
    state: JSON.stringify({ hosts: [{ id: MAC, name: 'This Mac', kind: 'local' }], folders: {} }),
    prepareHome: (home) => {
      mkdirSync(join(home, 'proj'));
      writeFileSync(join(home, 'proj/yank'), yank, { mode: 0o755 });
      writeFileSync(join(home, 'proj/ask'), ask, { mode: 0o755 });
      writeFileSync(join(home, '.zshrc'), "PS1='zm$ '\nunsetopt PROMPT_SP\n");
    },
  });
  await until('hold checked', () => a().app.evaluate(() =>
    (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.hosts[0]?.holdState?.state === 'ready'), 60_000);
});
test.afterAll(async () => {
  if (t === undefined) return;
  // hold's servers outlive the app by design: whatever a failed case left is ended here.
  await t.close(() => { for (const s of listed()) execFileSync(holdBin(), ['kill', '-d', holdDir(), '-n', s.name]); });
});

const clipboard = () => a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.recorded.clipboard);
const text = () => page.evaluate(() => (window as unknown as PanesWindow).__panes?.text(1) ?? '');
const type = async (line: string) => {
  await page.keyboard.type(line);
  await page.keyboard.press('Enter');
};

test("a program's copy reaches the clipboard; a read of it is refused", async () => {
  test.setTimeout(120_000);
  await a().app.evaluate((_e, host) => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.dispatch({ kind: 'newSession', host, folder: '~/proj' }), MAC);
  await until('the panes page', () => a().app.windows().some((p) => p.url().endsWith('/panes.html')), 30_000);
  const found = a().app.windows().find((p) => p.url().endsWith('/panes.html'));
  if (found === undefined) throw new Error('no page');
  page = found;
  await until('a prompt', async () => (await text()).includes('zm$'), 30_000);
  await type('./yank');
  await until('run', async () => (await text()).includes('yanked-2'), 20_000);
  await until('copied', async () => (await clipboard()).length === 1, 10_000);
  expect(await clipboard()).toEqual(['yanked ✓\nfrom a pane']);
  // Asked for the clipboard's text, the terminal says nothing: the program reads no byte back.
  await type('./ask');
  await until('asked', async () => (await text()).includes('asked-2 got'), 20_000);
  expect(await text()).toContain('asked-2 got 0 bytes');
  await type('echo after-$((2+3))');
  await until('the next line typed clean', async () => (await text()).includes('after-5'), 20_000);
  expect(await text()).not.toContain(b64('yanked'));
  expect(await clipboard()).toHaveLength(1);
});

test('a replay of the pane copies nothing again', async () => {
  test.setTimeout(120_000);
  const [link] = links();
  process.kill(link ?? 0);
  await until('a new link', () => { const now = links(); return now.length === 1 && now[0] !== link; }, 30_000);
  await until('the screen back', async () => (await text()).includes('after-5'), 20_000);
  await until('no line under it', () => page.evaluate(() => (window as unknown as PanesWindow).__panes?.view.strip ?? null).then((s) => s === null), 20_000);
  await type('echo again-$((3+4))');
  await until('typed after it', async () => (await text()).includes('again-7'), 20_000);
  expect(await clipboard()).toEqual(['yanked ✓\nfrom a pane']);
});
