// What the other hold specs leave of a day's use (ISOLATION.md's part B), on This Mac in the
// test profile with `TESSERA_HOLDER=hold`: the link to hold dropped under a shown session and
// back, with its screen and its typing; Quit Session and Delete Session from the app; and a
// session started again in the same folder. The page's keys, tabs, scroll, search and links are
// hold-view.spec.ts, agents hold-agents.spec.ts, and `tessera` hold-tessera.spec.ts.

import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Store } from '../../src/app/store';
import { launchApp, printLogsOnFailure, type TestApp } from './app';
import { until } from './throwaway-zellij';

const MAC = randomUUID().toUpperCase();
interface TesseraTest { store: Store }
interface PanesWindow { __panes?: { text: (pane: number) => string | null; view: { strip: string | null } } }
let t: TestApp | undefined;
printLogsOnFailure(() => t);
let page: Page;
let name = '';

const a = (): TestApp => { if (t === undefined) throw new Error('not launched'); return t; };
const holdBin = () => join(a().home, '.config/zellij-manager-test/bin/hold');
const holdDir = () => join(a().home, '.config/zellij-manager-test/hold');
const listed = (): { name: string; pid: number; panes: { id: number; pid: number }[] }[] => (existsSync(holdBin()) ? execFileSync(holdBin(), ['list', '-d', holdDir()], { encoding: 'utf8' }) : '')
  .split('\n').filter((l) => l !== '').map((l) => JSON.parse(l) as { name: string; pid: number; panes: { id: number; pid: number }[] });
/** The link's processes: this test's own, told by its socket folder. */
const links = () => spawnSync('ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8' }).stdout.split('\n')
  .filter((l) => l.includes(`link -d ${holdDir()}`)).map((l) => Number(l.trim().split(/\s+/)[0]));
const alive = (pid: number) => spawnSync('kill', ['-0', String(pid)]).status === 0;

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  test.setTimeout(120_000);
  t = await launchApp({
    holder: 'hold',
    state: JSON.stringify({ hosts: [{ id: MAC, name: 'This Mac', kind: 'local' }], folders: {} }),
    prepareHome: (home) => {
      mkdirSync(join(home, 'proj'));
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

const dispatch = (i: Parameters<Store['dispatch']>[0]) =>
  a().app.evaluate((_e, i) => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.dispatch(i), i);
const app = () => a().app.evaluate((_e, name) => {
  const tt = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest;
  const s = tt.store.snapshot();
  return {
    selected: s.selection?.name ?? null, alert: s.alert, linkUp: tt.store.hosts[0]?.holdLinkUp === true, host: tt.store.hosts[0]?.state.kind,
    rows: s.hosts[0]?.sessions.map((r) => [r.ref.name, r.item.status]) ?? [], status: tt.store.hosts[0]?.status(name),
  };
}, name);
const panesPages = () => a().app.windows().filter((p) => p.url().endsWith('/panes.html'));
const text = () => page.evaluate(() => (window as unknown as PanesWindow).__panes?.text(1) ?? '');
const type = async (line: string) => {
  await page.keyboard.type(line);
  await page.keyboard.press('Enter');
};
const start = async () => {
  await dispatch({ kind: 'newSession', host: MAC, folder: '~/proj' });
  name = (await app()).selected ?? '';
  await until('the panes page', () => panesPages().length === 1, 30_000);
  const found = panesPages()[0];
  if (found === undefined) throw new Error('no page');
  page = found;
  await until('a prompt', async () => (await text()).includes('zm$'), 30_000);
};

test('the link to hold ends under a shown session: started again, the same screen, and typing goes on', async () => {
  test.setTimeout(120_000);
  await start();
  await type('echo before-$((1+1))');
  await until('said', async () => (await text()).includes('before-2'), 20_000);
  const [link] = links();
  expect(links()).toHaveLength(1);
  const server = listed()[0]?.pid ?? 0, program = listed()[0]?.panes[0]?.pid ?? 0;
  process.kill(link ?? 0);
  // Another link, by itself; the session and its program never noticed.
  await until('a new link', async () => { const now = links(); return now.length === 1 && now[0] !== link && (await app()).linkUp; }, 30_000);
  expect([(await app()).host, alive(server), alive(program)]).toEqual(['ready', true, true]);
  // Replayed: what was on screen is again, once, and the line that said it waited has gone.
  await until('the screen back', async () => (await text()).includes('before-2'), 20_000);
  await until('no line under it', () => page.evaluate(() => (window as unknown as PanesWindow).__panes?.view.strip ?? null).then((s) => s === null), 20_000);
  expect((await text()).split('before-2').length).toBe(2);
  await type('echo after-$((2+3))');
  await until('typed after it', async () => (await text()).includes('after-5'), 20_000);
});

test("Quit Session: its programs end, hold lists nothing, its page goes, and the folder's row stays to start again", async () => {
  test.setTimeout(120_000);
  const server = listed()[0]?.pid ?? 0, program = listed()[0]?.panes[0]?.pid ?? 0;
  await dispatch({ kind: 'quit', ref: { host: MAC, name } });
  await until('closed', async () => (await app()).status === 'closed', 20_000);
  expect((await app()).alert).toBeNull();
  expect(listed()).toEqual([]);
  await until('its programs gone', () => !alive(server) && !alive(program), 10_000);
  await until('its page gone', () => panesPages().length === 0, 20_000);
  expect((await app()).rows).toEqual([[name, 'closed']]);
  await expect(a().page.getByRole('button', { name: 'Start' })).toBeVisible();
  // Started again in the same folder: a new session, with nothing of the old one's screen.
  await start();
  expect(listed().map((s) => s.name)).toEqual([name]);
  expect(await text()).not.toContain('after-5');
});

test('Delete Session: ended, and its row leaves the sidebar', async () => {
  test.setTimeout(120_000);
  await dispatch({ kind: 'delete', ref: { host: MAC, name } });
  await until('gone from the sidebar', async () => (await app()).rows.length === 0, 20_000);
  expect((await app()).alert).toBeNull();
  expect(listed()).toEqual([]);
  await until('its page gone', () => panesPages().length === 0, 20_000);
  expect((await app()).selected).toBeNull();
});
