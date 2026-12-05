// An agent in a hold session (M7 step 7), on This Mac in the test profile with
// `TESSERA_HOLDER=hold`: a stand-in that asks OSC 7501's "?" as Claude Code does, reports as
// Codex does, and rings the bell. In a session no window shows, as an agent's usually is when it
// matters: its row in the sidebar, "finished" posted, the bell's "needs you" posted, badged and
// waiting; ⌘J goes to it, and being on screen answers the bell.

import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Store } from '../../src/app/store';
import { nameForDisplayPath } from '../../src/core/session-name';
import type { Menus } from '../../src/main/menu';
import type { Recorded } from '../../src/main/platform';
import { launchApp, printLogsOnFailure, type TestApp } from './app';
import { until } from './throwaway-zellij';

const MAC = randomUUID().toUpperCase();
interface TesseraTest { store: Store; menus: Menus; recorded: Recorded }
let t: TestApp | undefined;
printLogsOnFailure(() => t);
const a = (): TestApp => { if (t === undefined) throw new Error('not launched'); return t; };
const holdBin = () => join(a().home, '.config/zellij-manager-test/bin/hold');
const holdDir = () => join(a().home, '.config/zellij-manager-test/hold');
const listed = (): { name: string }[] => (existsSync(holdBin()) ? execFileSync(holdBin(), ['list', '-d', holdDir()], { encoding: 'utf8' }) : '')
  .split('\n').filter((l) => l !== '').map((l) => JSON.parse(l) as { name: string });
const name = nameForDisplayPath('~/agents');

// It reports only once answered, as Claude Code does; then each step waits for a file.
const b64 = (s: string) => Buffer.from(s).toString('base64');
const report = (body: string) => `printf '\\033]7501;${body}\\033\\\\'`;
const agent = `#!/bin/sh
stty -echo -icanon min 0 time 50
printf '\\033]7501;?\\033\\\\'
a=$(dd bs=1 count=80 2>/dev/null)
stty sane
case $a in
*states=idle,working*) ;;
*) ${report(`state=error:app=codex:msg=${b64('not answered')}`)}; sleep 600 ;;
esac
${report(`state=working:app=codex:msg=${b64('Reading files')}`)}
while [ ! -e "$HOME/go-done" ]; do sleep 0.2; done
${report(`state=done:app=codex:msg=${b64('All tests pass')}`)}
while [ ! -e "$HOME/go-bell" ]; do sleep 0.2; done
printf '\\a'
sleep 600
`;

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  test.setTimeout(120_000);
  t = await launchApp({
    holder: 'hold',
    state: JSON.stringify({ hosts: [{ id: MAC, name: 'This Mac', kind: 'local' }], folders: {} }),
    prepareHome: (home) => {
      mkdirSync(join(home, 'agents'));
      writeFileSync(join(home, 'agent.sh'), agent, { mode: 0o755 });
    },
  });
  await until('hold checked', () => a().app.evaluate(() =>
    (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.hosts[0]?.holdState?.state === 'ready'), 60_000);
});
test.afterAll(async () => {
  if (t === undefined) return;
  // hold's servers outlive the app by design.
  await t.close(() => { for (const s of listed()) execFileSync(holdBin(), ['kill', '-d', holdDir(), '-n', s.name]); });
});

const snap = () => a().app.evaluate((_e, name) => {
  const s = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.snapshot();
  const row = s.hosts[0]?.sessions.find((r) => r.ref.name === name);
  return { selection: s.selection?.name ?? null, waiting: s.waiting, badge: s.badge, agents: row?.agents.map((x) => ({ agent: x.agent, state: x.state, message: x.message, waiting: x.waiting })) ?? [] };
}, name);
const recorded = () => a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.recorded);
const click = (id: string) => a().app.evaluate((_e, id) => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.menus.click(id), id);
const touch = (f: string) => { writeFileSync(join(a().home, f), ''); };

test("a hold pane's agent: in the sidebar, finished and needing you posted, and the bell answered by being looked at", async () => {
  test.setTimeout(120_000);
  // Started apart from the app, so no window shows it: the app finds it in its list.
  execFileSync(holdBin(), ['new', '-d', holdDir(), '-n', name, '-x', '80', '-y', '24', '-c', join(a().home, 'agents'), '--', '/bin/sh', join(a().home, 'agent.sh')],
    { env: { ...process.env, HOME: a().home } });
  await until('the agent working', async () => (await snap()).agents[0]?.state === 'working', 30_000);
  expect((await snap()).agents).toEqual([{ agent: 'codex', state: 'working', message: 'Reading files', waiting: false }]);

  touch('go-done');
  await until('finished', async () => (await snap()).waiting.length === 1, 30_000);
  expect((await snap()).agents).toEqual([{ agent: 'codex', state: 'done', message: 'All tests pass', waiting: true }]);
  const r = await recorded();
  expect(r.posted.map((n) => [n.title, n.body, n.sound, n.session])).toEqual([['Codex finished', 'All tests pass', false, name]]);
  expect(r.badges.at(-1)).toBe(1);

  touch('go-bell');
  await until('needs you', async () => (await recorded()).posted.length === 2, 30_000);
  expect((await recorded()).posted.map((n) => [n.title, n.body, n.sound])[1]).toEqual(['Codex needs you', 'Waiting for your input.', true]);
  const s = await snap();
  expect([s.agents[0]?.state, s.waiting.length, s.badge]).toEqual(['needsYou', 1, 1]);
  await expect(a().page.getByRole('region', { name: 'Waiting on you' })).toBeVisible();

  // ⌘J shows its tab: being on screen answers the bell, and hold is told it was seen.
  expect(await click('session.nextWaiting')).toBe(true);
  await until('selected', async () => (await snap()).selection === name);
  await until('seen', async () => (await snap()).waiting.length === 0, 20_000);
  expect((await snap()).agents[0]).toMatchObject({ agent: 'codex', waiting: false });
  expect((await recorded()).badges.at(-1)).toBe(0);
  const seen = JSON.parse(execFileSync(holdBin(), ['list', '-d', holdDir()], { encoding: 'utf8' }).split('\n')[0] ?? '{}') as { panes: { attention?: { seen?: number; bell?: number } }[] };
  const facts = seen.panes[0]?.attention;
  expect((facts?.seen ?? 0) >= (facts?.bell ?? 1)).toBe(true);
});
