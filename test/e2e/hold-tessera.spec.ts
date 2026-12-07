// `tessera` typed into a hold session's own page (M7 step 7, its second part), on This Mac in
// the test profile with `TESSERA_HOLDER=hold`: the shell in the pane runs the script the app
// wrote, which says where it is from `TESSERA_SESSION` and `TESSERA_PANE`. Where it is, a tab
// with a stand-in agent started from the pane, its row, go, send and read on the pane beside
// it, wait, and quit on its own session.

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Store } from '../../src/app/store';
import { launchApp, printLogsOnFailure, type TestApp } from './app';
import { until } from './throwaway-zellij';

const MAC = randomUUID().toUpperCase();
interface TesseraTest { store: Store }
interface PanesWindow { __panes?: { text: (pane: number) => string | null; tabs: () => { title: string; shown: boolean }[] } }
let t: TestApp | undefined;
printLogsOnFailure(() => t);
let page: Page;
let name = '';

const a = (): TestApp => { if (t === undefined) throw new Error('not launched'); return t; };
const holdBin = () => join(a().home, '.config/zellij-manager-test/bin/hold');
const holdDir = () => join(a().home, '.config/zellij-manager-test/hold');
const listed = (): { name: string; panes: { id: number }[] }[] => (existsSync(holdBin()) ? execFileSync(holdBin(), ['list', '-d', holdDir()], { encoding: 'utf8' }) : '')
  .split('\n').filter((l) => l !== '').map((l) => JSON.parse(l) as { name: string; panes: { id: number }[] });

// A stand-in named as Claude Code is, first on the pane's PATH, so no installed agent runs. It
// reports only once its question is answered, as Claude Code does; then waits for a file, and
// says back each line it reads.
const b64 = (s: string) => Buffer.from(s).toString('base64');
const report = (body: string) => `printf '\\033]7501;${body}\\033\\\\'`;
const agent = `#!/bin/sh
stty -echo -icanon min 0 time 50
printf '\\033]7501;?\\033\\\\'
a=$(dd bs=1 count=80 2>/dev/null)
stty sane
case $a in
*states=idle,working*) ;;
*) ${report(`state=error:app=claude:msg=${b64('not answered')}`)}; sleep 600 ;;
esac
printf 'agent started: %s\\n' "$*"
${report(`state=working:app=claude:msg=${b64('Reading files')}`)}
IFS= read -r line
printf 'agent read: %s\\n' "$line"
while [ ! -e "$HOME/go-done" ]; do sleep 0.2; done
${report(`state=done:app=claude:msg=${b64('All tests pass')}`)}
sleep 600
`;

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  test.setTimeout(120_000);
  t = await launchApp({
    holder: 'hold',
    state: JSON.stringify({ hosts: [{ id: MAC, name: 'This Mac', kind: 'local' }], folders: {} }),
    prepareHome: (home) => {
      mkdirSync(join(home, 'proj'));
      mkdirSync(join(home, 'bin'));
      writeFileSync(join(home, 'bin/claude'), agent, { mode: 0o755 });
      writeFileSync(join(home, '.zshrc'), "PS1='zm$ '\nunsetopt PROMPT_SP\nexport PATH=\"$HOME/bin:$PATH\"\n");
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

const dispatch = (i: Parameters<Store['dispatch']>[0]) =>
  a().app.evaluate((_e, i) => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.dispatch(i), i);
const snap = () => a().app.evaluate((_e, name) => {
  const tt = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest;
  const s = tt.store.snapshot();
  const row = s.hosts[0]?.sessions.find((r) => r.ref.name === name);
  return { status: row?.item.status ?? null, agents: row?.agents.map((x) => ({ agent: x.agent, state: x.state, pane: x.paneID })) ?? [], tools: Object.keys(tt.store.hosts[0]?.tools ?? {}) };
}, name);
const text = (pane: number) => page.evaluate((pane) => (window as unknown as PanesWindow).__panes?.text(pane) ?? '', pane);
const bar = () => page.evaluate(() => (window as unknown as PanesWindow).__panes?.tabs() ?? []);
const type = async (line: string) => {
  await page.keyboard.type(line);
  await page.keyboard.press('Enter');
};

test('context: the session and pane it was typed in', async () => {
  test.setTimeout(120_000);
  await dispatch({ kind: 'newSession', host: MAC, folder: '~/proj' });
  name = await a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.selected?.name ?? '');
  expect(listed().map((s) => s.name)).toEqual([name]);
  await until('the panes page', () => a().app.windows().some((p) => p.url().endsWith('/panes.html')), 30_000);
  const found = a().app.windows().find((p) => p.url().endsWith('/panes.html'));
  if (found === undefined) throw new Error('no page');
  page = found;
  await until('a prompt', async () => (await text(1)).includes('zm$'), 30_000);
  await type('tessera context');
  await until('where it is', async () => /pane +thismac:~\/proj#1/.test(await text(1)), 20_000);
  expect(await text(1)).toMatch(/session +thismac:~\/proj\n/);
});

test('tab: an agent in a tab of this session, not shown; its row says what it reports', async () => {
  test.setTimeout(120_000);
  // The host's shell has to have found the agent before a tab of it can start.
  await until('the tools found', async () => (await snap()).tools.includes('claude'), 60_000);
  await type('tessera tab claude --prompt "fix it"');
  await until('its pane printed', async () => (await text(1)).includes('thismac:~/proj#2'), 30_000);
  await until('two tabs, the first still shown', async () => JSON.stringify((await bar()).map((x) => x.shown)) === '[true,false]', 20_000);
  // Its question is answered though no tab shows its pane, so it reports.
  await until('the agent working', async () => (await snap()).agents[0]?.state === 'working', 30_000);
  expect((await snap()).agents).toEqual([{ agent: 'claude', state: 'working', pane: 2 }]);
  expect(listed()[0]?.panes.map((p) => p.id)).toEqual([1, 2]);
});

test('send and read on the pane beside it; go shows its tab', async () => {
  test.setTimeout(120_000);
  await type('tessera send "#2" "a line from tessera" && tessera read "#2" | grep -c "agent read: a line from tessera"');
  await until('read back', async () => `${await text(1)}\n`.includes("\n1\n"), 30_000);
  expect(await text(1)).not.toContain('tessera:');
  await type('tessera go "#2"');
  await until('the second tab shown', async () => JSON.stringify((await bar()).map((x) => x.shown)) === '[false,true]', 20_000);
  expect(await text(2)).toContain('agent started: fix it');
  await page.locator('#bar .tab').first().click();
  await until('the first again', async () => (await bar())[0]?.shown === true, 10_000);
});

test('wait: until the agent has finished; quit ends the session it was typed in', async () => {
  test.setTimeout(120_000);
  await type('tessera wait . --timeout 60');
  writeFileSync(join(a().home, 'go-done'), '');
  await until('finished', async () => (await text(1)).includes('thismac:~/proj#2 done: All tests pass'), 60_000);
  await type('tessera quit .');
  await until('the session ended', async () => (await snap()).status === 'closed', 30_000);
  expect(listed()).toEqual([]);
});
