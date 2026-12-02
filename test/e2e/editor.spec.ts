// Open in Editor in the real app, on This Mac in the test profile. A stand-in editor, named vim
// so it is given the line, is the shell's $EDITOR (in the test HOME's ~/.zshrc); it notes where
// it ran and what it was given, then quits. The path menu's Open in Editor, the viewer's Edit
// and `:edit` each open it in a new tab of the session, in the file's folder, and the tab goes
// when it quits. With no session running, the app says to start one. A new agent tab (a
// stand-in claude) is shown as the editor's is.

import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Store } from '../../src/app/store';
import { localEnvironment } from '../../src/core/environment';
import { testProfile } from '../../src/core/profile';
import { nameForDisplayPath } from '../../src/core/session-name';
import { launchApp, printLogsOnFailure, type TestApp } from './app';
import { until } from './throwaway-zellij';

const MAC = randomUUID().toUpperCase();
interface TesseraTest { store: Store }
let t: TestApp | undefined;
printLogsOnFailure(() => t);
const a = (): TestApp => { if (t === undefined) throw new Error('not launched'); return t; };
const session = nameForDisplayPath('~/proj');
const other = nameForDisplayPath('~/proj/sub');

test.describe.configure({ mode: 'serial' });
test.beforeAll(async () => {
  test.setTimeout(120_000);
  t = await launchApp({
    state: JSON.stringify({ hosts: [{ id: MAC, name: 'This Mac', kind: 'local' }], folders: {} }),
    prepareHome: (home) => {
      mkdirSync(join(home, 'bin'));
      const vim = join(home, 'bin/vim');
      // It stays open while ~/zm-hold is there.
      writeFileSync(vim, `#!/bin/sh
{ pwd -P; printf '%s\\n' "$@"; } > "$HOME/zm-edited.part" && mv "$HOME/zm-edited.part" "$HOME/zm-edited"
i=0; while [ -e "$HOME/zm-hold" ] && [ $i -lt 300 ]; do sleep 0.1; i=$((i+1)); done
`);
      chmodSync(vim, 0o755);
      writeFileSync(join(home, 'bin/claude'), '#!/bin/sh\nsleep 120\n');
      chmodSync(join(home, 'bin/claude'), 0o755);
      writeFileSync(join(home, '.zshrc'), 'export EDITOR="$HOME/bin/vim" PATH="$HOME/bin:$PATH"\n');
      mkdirSync(join(home, 'proj/sub'), { recursive: true });
      mkdirSync(join(home, 'agents'));
      writeFileSync(join(home, 'proj/notes.txt'), Array.from({ length: 60 }, (_, i) => `line ${String(i + 1)}`).join('\n'));
    },
  });
  await until('This Mac ready', async () => (await host())?.ready === true, 60_000);
});
test.afterAll(async () => { await t?.close(); });

const host = () => a().app.evaluate(() => {
  const s = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.snapshot();
  const h = s.hosts[0];
  return h === undefined ? undefined : { ready: h.state.kind === 'ready', editor: h.editor, running: h.sessions.filter((r) => r.item.status === 'running').map((r) => r.ref.name) };
});
const snap = () => a().app.evaluate(() => {
  const s = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.snapshot();
  return { alert: s.alert, selection: s.selection, viewer: s.viewer };
});
const dispatch = (i: Parameters<Store['dispatch']>[0]) =>
  a().app.evaluate((_e, i) => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.dispatch(i), i);
const run = (command: string, argument: string) => a().app.evaluate((_e, q) =>
  (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.ask({ kind: 'run', ...q }), { command, argument });
const proj = () => join(a().home, 'proj');
const notes = () => join(proj(), 'notes.txt');
const file = (path: string, line: number | null, s: string | null) => ({ host: MAC, path, line, isDirectory: false, session: s });

/** What the stand-in editor was given, once it has run: [its folder, its arguments…]. */
async function edited(): Promise<string[]> {
  const f = join(a().home, 'zm-edited');
  await until('the editor run', () => existsSync(f), 20_000);
  const lines = readFileSync(f, 'utf8').split('\n').slice(0, -1);
  rmSync(f);
  return lines;
}

const action = (args: string[], s = session): string => {
  const env = { ...localEnvironment(process.env, a().home, testProfile(a().root, a().port).zellijSocketDir ?? undefined), HOME: a().home };
  return spawnSync('zellij', ['--session', s, 'action', ...args], { env, encoding: 'utf8', timeout: 20_000 }).stdout;
};
/** A session's tabs, as zellij lists them. */
const tabs = (s = session): string[] => (JSON.parse(action(['list-tabs', '--json'], s)) as { name: string }[]).map((x) => x.name);
const panes = (s = session) => JSON.parse(action(['list-panes', '--json', '--all'], s)) as { id: number; tab_name: string; is_plugin: boolean }[];
/** The pane each attached client is at ("terminal_3"). */
const clients = (s = session): string[] => action(['list-clients'], s).split('\n').slice(1).map((l) => l.trim().split(/\s+/)[1] ?? '').filter((p) => p !== '');
/** The stand-in editor stays open while this is there. */
const hold = () => join(a().home, 'zm-hold');
/** The session's terminal shows the shell pane of the tab called `tab`. */
const shownAt = (tab: string, s = session) => until(`the terminal at ${tab}`, () => {
  const pane = panes(s).find((p) => p.tab_name === tab && !p.is_plugin);
  const at = clients(s);
  return pane !== undefined && at.length > 0 && at.every((c) => c === `terminal_${String(pane.id)}`);
}, 15_000);

test("the shell's own editor is found, and with no session running the app says to start one", async () => {
  await until('the editor found', async () => (await host())?.editor === join(a().home, 'bin/vim'), 20_000);
  expect((await host())?.running).toEqual([]);
  await dispatch({ kind: 'file', action: 'edit', file: file(notes(), 42, null) });
  await until('said', async () => (await snap()).alert !== null, 5000);
  expect((await snap()).alert).toBe('Start a session on This Mac first: the editor opens in a new tab of one of its sessions.');
  await dispatch({ kind: 'dismissAlert' });
});

test("Open in Editor's intent: a new tab of the session, in the file's folder, at the line, shown; it goes when the editor quits", async () => {
  test.setTimeout(90_000);
  await dispatch({ kind: 'newSession', host: MAC, folder: '~/proj' });
  await until('started', async () => (await host())?.running.includes(session) === true, 30_000);
  await dispatch({ kind: 'select', ref: null });
  writeFileSync(hold(), '');
  await dispatch({ kind: 'file', action: 'edit', file: file(notes(), 42, session) });
  expect(await edited()).toEqual([realpathSync(proj()), '+42', notes()]);
  // The session is shown, at the editor's tab.
  expect((await snap()).selection).toEqual({ host: MAC, name: session });
  await shownAt('notes.txt');
  rmSync(hold());
  await until('its tab gone', () => !tabs().includes('notes.txt'), 10_000);
  expect((await snap()).alert).toBeNull();
});

test("the viewer's Edit button opens the file it shows, in the session it was opened from rather than the one selected", async () => {
  test.setTimeout(90_000);
  await dispatch({ kind: 'file', action: 'view', file: file(notes(), 7, session) });
  await until('in the viewer', async () => (await snap()).viewer.tabs.length === 1, 10_000);
  await dispatch({ kind: 'newSession', host: MAC, folder: '~/proj/sub' });
  await until('another started', async () => (await host())?.running.includes(other) === true, 30_000);
  expect((await snap()).selection).toEqual({ host: MAC, name: other });
  const edit = a().page.getByRole('region', { name: 'Viewer' }).getByRole('button', { name: 'Edit' });
  await expect(edit).toHaveAttribute('title', 'Open in vim, in a new tab of the session');
  writeFileSync(hold(), '');
  await edit.click();
  expect(await edited()).toEqual([realpathSync(proj()), '+7', notes()]);
  expect((await snap()).selection).toEqual({ host: MAC, name: session });
  await shownAt('notes.txt');
  expect(tabs(other)).not.toContain('notes.txt');
  rmSync(hold());
  // A folder has none.
  await dispatch({ kind: 'file', action: 'view', file: { ...file(join(proj(), 'sub'), null, session), isDirectory: true } });
  await until('the folder shown', async () => (await snap()).viewer.tabs.some((x) => x.kind === 'directory'), 10_000);
  await expect(edit).toHaveCount(0);
});

test(":edit takes a path from the session's folder, or a new file in a folder that is there, and refuses a folder", async () => {
  expect(await run('edit', 'notes.txt:3')).toBeNull();
  expect(await edited()).toEqual([realpathSync(proj()), '+3', notes()]);
  expect(await run('edit', 'sub/new.md')).toBeNull();
  expect(await edited()).toEqual([realpathSync(join(proj(), 'sub')), join(proj(), 'sub/new.md')]);
  expect(await run('edit', 'sub')).toBe('~/proj/sub is a folder.');
  expect(await run('edit', 'nope/new.md')).toBe("~/proj/nope/new.md isn't on This Mac.");
});

test("a new agent tab from a menu is the one the session's terminal shows, also for a session not shown before", async () => {
  test.setTimeout(60_000);
  const fresh = nameForDisplayPath('~/agents');
  await dispatch({ kind: 'newAgentTab', ref: { host: MAC, name: fresh }, command: 'claude' });
  expect((await snap()).alert).toBeNull();
  expect((await snap()).selection).toEqual({ host: MAC, name: fresh });
  await shownAt('claude', fresh);
});
