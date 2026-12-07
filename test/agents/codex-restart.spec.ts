// hold-view.spec.ts's restart, with the Codex installed on this Mac running in the session's
// pane as a user would run it (`npm run check:agents`, Playwright's `agents` project): typed
// into the shell, answering with the stand-in model (test/support/fake-responses.mjs). The app
// quits and starts again; the pane's screen must come back, with Codex still answering and one
// agent under the session. Then what Codex leaves running once it and its session end.

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { Store } from '../../src/app/store';
import { launchApp, printLogsOnFailure, type TestApp } from '../e2e/app';
import { until } from '../e2e/throwaway-zellij';
import { codexConfig, codexOwn, installed, named, pause, realBin, running, standIn, writeZshrc } from './installed';

const codex = installed('codex');
const MAC = randomUUID().toUpperCase();
interface TesseraTest { store: Store }
interface PanesWindow { term?: { rows: number; buffer: { active: { baseY: number; getLine(y: number): { translateToString(trim: boolean): string } | undefined } } } }

let t: TestApp | undefined;
printLogsOnFailure(() => t);
let page: Page;
let name = '';
let model: { port: number; stop: () => void } | undefined;
let logs = '';

const a = (): TestApp => { if (t === undefined) throw new Error('not launched'); return t; };
const holdBin = () => join(a().home, '.config/zellij-manager-test/bin/hold');
const holdDir = () => join(a().home, '.config/zellij-manager-test/hold');
const listed = (): { name: string }[] => (existsSync(holdBin()) ? execFileSync(holdBin(), ['list', '-d', holdDir()], { encoding: 'utf8' }) : '')
  .split('\n').filter((l) => l !== '').map((l) => JSON.parse(l) as { name: string });

const app = () => a().app.evaluate(() => {
  const tt = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest;
  const h = tt.store.hosts[0], selected = tt.store.selected?.name ?? '';
  return { host: h?.state.kind, hold: h?.holdState?.state, selected };
});
const agents = () => a().app.evaluate((_e, name) => {
  const s = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.snapshot();
  return s.hosts[0]?.sessions.find((r) => r.ref.name === name)?.agents.map((x) => ({ agent: x.agent, state: x.state })) ?? [];
}, name);
const ready = async () => {
  await until('This Mac ready', async () => (await app()).host === 'ready', 60_000);
  await until('hold checked', async () => (await app()).hold === 'ready', 60_000);
};
const panesPage = async (): Promise<Page> => {
  await until('the panes page', () => a().app.windows().some((p) => p.url().endsWith('/panes.html')), 30_000);
  const found = a().app.windows().find((p) => p.url().endsWith('/panes.html'));
  if (found === undefined) throw new Error('no page');
  return found;
};
const text = () => page.evaluate(() => {
  const term = (window as unknown as PanesWindow).term;
  if (term === undefined) return '';
  const rows: string[] = [];
  for (let y = 0; y < term.rows; y++) rows.push(term.buffer.active.getLine(term.buffer.active.baseY + y)?.translateToString(true) ?? '');
  return rows.join('\n');
});
// Codex's composer takes a burst of keys ending in Enter as a paste and keeps the Enter as text:
// a pause before it, as a person's would be.
const type = async (line: string) => {
  await page.keyboard.type(line);
  await pause(400);
  await page.keyboard.press('Enter');
};
const answers = async () => (await text()).split('Hello from the stand-in.').length - 1;
/** `until` on the pane, with its screen in the error when it times out. */
const onScreen = async (what: string, ok: () => Promise<boolean>, ms: number) => {
  try { await until(what, ok, ms); } catch (e) { throw new Error(`${(e as Error).message}; the pane shows:\n${await text()}`, { cause: e }); }
};

test.describe(named(codex, 'Codex'), () => {
  test.skip(codex.path === null, 'not installed on this Mac');
  test.describe.configure({ mode: 'serial' });

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    logs = mkdtempSync('/tmp/zmT.');
    model = await standIn('fake-responses.mjs', join(logs, 'model.log'));
    const port = model.port;
    t = await launchApp({
      holder: 'hold',
      state: JSON.stringify({ hosts: [{ id: MAC, name: 'This Mac', kind: 'local' }], folders: {} }),
      prepareHome: (home) => {
        mkdirSync(join(home, 'proj'));
        // The real codex first on the shell's PATH, from its rc file, past the tests' own PATH.
        writeZshrc(home, realBin(home, codex));
        codexConfig(home, port, join(home, 'proj'));
      },
    });
  });
  test.afterAll(async () => {
    model?.stop();
    if (logs !== '') rmSync(logs, { recursive: true, force: true });
    if (t === undefined) return;
    await t.close(() => { for (const s of listed()) execFileSync(holdBin(), ['kill', '-d', holdDir(), '-n', s.name]); });
  });

  test("codex typed into a hold session's shell: it draws, answers, and is the session's agent", async () => {
    test.setTimeout(120_000);
    await ready();
    await a().app.evaluate((_e, i) => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.dispatch(i), { kind: 'newSession', host: MAC, folder: '~/proj' } as const);
    name = (await app()).selected;
    expect(name).not.toBe('');
    page = await panesPage();
    await onScreen('a prompt', async () => (await text()).includes('zm$'), 30_000);
    await type('codex');
    // Codex 0.173 draws its composer, and reports to the app, before its thread is set up, and
    // drops an Enter sent then. The model in its status line says the thread is there.
    await onScreen("Codex's prompt", async () => (await text()).includes('stand-in default'), 30_000);
    await type('hello');
    await onScreen('the answer', async () => (await answers()) === 1, 30_000);
    await until('Codex under the session', async () => (await agents()).some((x) => x.agent === 'codex'), 20_000);
    expect((await agents()).map((x) => x.agent)).toEqual(['codex']);
  });

  test('the app quits and starts again: Codex\'s screen comes back, it still answers, and it is one agent', async () => {
    test.setTimeout(120_000);
    const was = a();
    await was.quit();
    expect(listed().map((s) => s.name)).toEqual([name]);
    t = await launchApp({ again: was, holder: 'hold' });
    await ready();
    await until('the session selected', async () => (await app()).selected === name, 30_000);
    page = await panesPage();
    await onScreen('the replay drawn', async () => (await answers()) >= 1, 30_000);
    await type('hello');
    await onScreen('a second answer', async () => (await answers()) === 2, 30_000);
    await until('Codex under the session', async () => (await agents()).some((x) => x.agent === 'codex'), 20_000);
    expect((await agents()).map((x) => x.agent)).toEqual(['codex']);
  });

  test('Codex quit and the session ended: what is left running is Codex\'s own', async () => {
    test.setTimeout(120_000);
    await type('/quit');
    await onScreen('the shell again', async () => (await text()).trimEnd().endsWith('zm$'), 30_000);
    await type('exit');
    await until('the session gone', () => listed().length === 0, 30_000);
    // Time for what ends with it to end. Then Codex's only: the app runs under the same root.
    await pause(3000);
    const left = running(a().root).filter(codexOwn);
    console.log(`[codex ${codex.version ?? ''}] left running once it and its hold session ended:\n  ${left.map((l) => l.command).join('\n  ') || 'none'}`);
    for (const l of left) execFileSync('kill', ['-KILL', String(l.pid)]);
  });
});
