// The script that starts an agent's program, run with sh on This Mac in a HOME of its own: how
// it finds the program, and that nothing a shell prints reaches the JSON stream.

import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { agentFolders, agentLaunch, agentMissing, agentMissingStatus, agentPlaces, agentReady, agentTools, conversationOffered, parseAgentTools } from '../../src/core/agent-launch';
import { devProfile, hostSide, standardProfile, testProfile } from '../../src/core/profile';
import { shSyntaxError } from '../core/sh-syntax';
import { start, stopGroup } from '../../src/host/process';

const side = { folder: '.config/zellij-manager-test', webPort: null, writtenBy: 'Tessera test' };
const homes: string[] = [];
afterAll(() => { for (const h of homes) rmSync(h, { recursive: true, force: true }); });

/** A HOME with `codex` in `folder` (under it), which prints its arguments and the first folder on PATH. */
function home(folder: string | null, zshrc = '') {
  const h = mkdtempSync(join(tmpdir(), 'tessera-launch-'));
  homes.push(h);
  writeFileSync(join(h, '.zshrc'), zshrc);
  if (folder !== null) {
    mkdirSync(join(h, folder), { recursive: true });
    writeFileSync(join(h, folder, 'codex'), '#!/bin/sh\necho "args: $*"\necho "path: ${PATH%%:*}"\n');
    chmodSync(join(h, folder, 'codex'), 0o755);
  }
  return h;
}

const launch = (h: string, places: string[] = [], shellSeconds?: number) => spawnSync('/bin/sh', ['-c', agentLaunch(side, 'codex', { places, shellSeconds })], {
  env: { HOME: h, PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8' }, encoding: 'utf8', input: '', timeout: 20_000,
});

test("a codex on the interactive shell's PATH: the marker, then codex, with its folder first on PATH", () => {
  const h = home('tools', 'echo "Welcome back"\nexport PATH="$HOME/tools:$PATH"\n');
  const r = launch(h);
  expect(r.stdout).toBe(`${agentReady} ${h}/tools/codex\nargs: app-server\npath: ${h}/tools\n`);
});

test("one only in an installer's folder is found there", () => {
  const h = home('.local/bin');
  expect(launch(h, ['"$HOME/.local/bin"']).stdout).toBe(`${agentReady} ${h}/.local/bin/codex\nargs: app-server\npath: ${h}/.local/bin\n`);
});

test("one in nvm's folders is found there: the newest node's", () => {
  const h = home('.nvm/versions/node/v22.1.0/bin');
  for (const v of ['v9.0.0', 'v22.0.5', 'v18.20.1']) {
    mkdirSync(join(h, '.nvm/versions/node', v, 'bin'), { recursive: true });
    writeFileSync(join(h, '.nvm/versions/node', v, 'bin/codex'), '#!/bin/sh\n');
    chmodSync(join(h, '.nvm/versions/node', v, 'bin/codex'), 0o755);
  }
  expect(launch(h).stdout).toContain(`${agentReady} ${h}/.nvm/versions/node/v22.1.0/bin/codex\n`);
});

test('none: it says so, with its own exit status, and starts nothing', () => {
  const r = launch(home(null, 'echo noise\n'));
  expect([r.status, r.stdout.trim().split('\n').at(-1)]).toEqual([agentMissingStatus, agentMissing]);
  expect(r.stdout).not.toContain(agentReady);
});

test('a shell that finds something not runnable falls back to the folders', () => {
  const h = home('.local/bin', 'codex() { :; }\n');
  expect(launch(h, ['"$HOME/.local/bin"']).stdout).toContain(`${agentReady} ${h}/.local/bin/codex\n`);
});

test('a path the shell names that is a folder, or not runnable, is passed over', () => {
  const h = home('.local/bin', 'export PATH="$HOME/odd:$HOME/plain:$PATH"\n');
  mkdirSync(join(h, 'odd/codex'), { recursive: true });
  mkdirSync(join(h, 'plain'));
  writeFileSync(join(h, 'plain/codex'), '#!/bin/sh\n');
  expect(launch(h, ['"$HOME/odd"', '"$HOME/.local/bin"']).stdout).toContain(`${agentReady} ${h}/.local/bin/codex\n`);
});

/** An rc file that never finishes, saying its shell's pid and its child's. */
const hangs = 'echo $$ > "$HOME/shell.pid"\nsleep 30 &\necho $! > "$HOME/child.pid"\nwait\n';
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const pids = (h: string) => ['shell.pid', 'child.pid'].map((f) => Number(readFileSync(join(h, f), 'utf8').trim()));

test("an rc file that doesn't finish is given up on, with what it runs, and the folders are looked in", () => {
  const h = home('.local/bin', hangs);
  const t = Date.now();
  const r = launch(h, ['"$HOME/.local/bin"'], 1);
  expect(r.stdout).toContain(`${agentReady} ${h}/.local/bin/codex\n`);
  // Given up at its 1 s, not the 10 s a launch has by default (a new program's first run may
  // wait seconds for macOS to assess it: vitest.config.ts).
  expect(Date.now() - t).toBeLessThan(9000);
  expect(pids(h).map(alive)).toEqual([false, false]);
});

test('a launch ended while it asks the shell leaves nothing running', async () => {
  const h = home('.local/bin', hangs);
  const child = start('/bin/sh', ['-c', agentLaunch(side, 'codex', { places: [] })], { HOME: h, PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8' });
  const exited = new Promise((r) => { child.once('exit', r); });
  for (let i = 0; i < 50 && !existsSync(join(h, 'child.pid')); i++) await new Promise((r) => setTimeout(r, 100));
  // As a tab closed then would: the group gets TERM (the interactive shell ignores it).
  stopGroup(child);
  await exited;
  await new Promise((r) => setTimeout(r, 300));
  expect(pids(h).map(alive)).toEqual([false, false]);
});

test('an rc file that leaves something holding its output still answers at once', () => {
  const h = home('tools', 'export PATH="$HOME/tools:$PATH"\n(sleep 8) &\n');
  const t = Date.now();
  expect(launch(h).stdout).toContain(`${agentReady} ${h}/tools/codex\n`);
  expect(Date.now() - t).toBeLessThan(5000);
});

// What the menus take as installed (`agentTools`) looks where the launch looks.
const found = (h: string, places?: string[]) => {
  const r = spawnSync('/bin/sh', ['-c', agentTools(side, places === undefined ? {} : { places })], { env: { HOME: h, PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8' }, encoding: 'utf8', input: '', timeout: 20_000 });
  return parseAgentTools(r.stdout);
};

test('whether the launch would find an agent is reported apart from what a tab’s shell finds, which stays 0.2’s', () => {
  // Volta's folder: the launch looks there, 0.2's check of a tab's shell doesn't.
  const h = home('.volta/bin');
  expect(launch(h, [...agentFolders]).stdout).toContain(`${agentReady} ${h}/.volta/bin/codex\n`);
  expect(found(h)).toMatchObject({ tools: { codex: { kind: 'missing' }, agy: { kind: 'missing' } }, launches: { codex: true, agy: false } });
  // Under nvm, as the launch's last resort.
  expect(found(home('.nvm/versions/node/v22.1.0/bin'), []).launches).toEqual({ codex: true, agy: false });
  expect(found(home(null), [])).toMatchObject({ tools: { codex: { kind: 'missing' } }, launches: { codex: false, agy: false } });
  // On the shell's PATH: both say so.
  expect(found(home('tools', 'export PATH="$HOME/tools:$PATH"\n'), [])).toMatchObject({ tools: { codex: { kind: 'onPath' } }, launches: { codex: true, agy: false } });
});

test('what the check printed: nothing says nothing; an agent with no line of its own isn’t reported', () => {
  expect(parseAgentTools('')).toEqual({ tools: {}, launches: {} });
  expect(parseAgentTools(' \n')).toEqual({ tools: {}, launches: {} });
  expect(parseAgentTools('file_agy=\nagy=\nfound_agy=\n')).toMatchObject({ tools: { agy: { kind: 'missing' } }, launches: { agy: false } });
  // Found by the launch's lookup: launchable, and still missing to 0.2's words and menus.
  expect(parseAgentTools('file_agy=\nagy=\nfound_agy=/h/.volta/bin/agy\n')).toMatchObject({ tools: { agy: { kind: 'missing' } }, launches: { agy: true } });
  expect(parseAgentTools('file_codex=\ncodex=\nfound_codex=/Applications/Codex.app/Contents/Resources/codex\n').tools.codex).toEqual({ kind: 'missing' });
  // A path from the shell launches; a function or an alias doesn't, by itself.
  expect(parseAgentTools('agy=/h/bin/agy\n').launches).toEqual({ agy: true });
  expect(parseAgentTools('agy=agy\nfound_agy=\n')).toMatchObject({ tools: { agy: { kind: 'onPath' } }, launches: { agy: false } });
  // 0.2's lines only (cut short before the launch's): nothing reported for the launch.
  expect(parseAgentTools('file_agy=\nagy=\n').launches).toEqual({});
  expect([conversationOffered('agy', {}), conversationOffered('agy', undefined), conversationOffered('agy', { agy: false }), conversationOffered('agy', { agy: true })]).toEqual([true, true, false, true]);
});

test("the test profile looks for agents only under its HOME, so none installed on the Mac runs in a test", () => {
  const t = hostSide(testProfile(tmpdir(), 1), 'Tessera test');
  // This Mac may have Codex.app, whose codex dev's and the standard profile's lookups find.
  expect(agentPlaces(t)).toEqual(['"$HOME/.local/bin"', '"$HOME/.npm-global/bin"', '"$HOME/.bun/bin"', '"$HOME/.volta/bin"']);
  for (const p of [devProfile('/Users/me', '/tmp'), standardProfile('/Users/me', '/tmp')]) expect(agentPlaces(hostSide(p, 'x'))).toEqual(agentFolders);
  for (const s of [agentTools(t), agentLaunch(t, 'codex'), agentLaunch(t, 'agy')]) {
    // The folders' loops (the shell's own lookup still tries the Mac's zsh).
    const loops = (s.match(/for d in [^;]*;/g) ?? []).join('\n');
    expect(loops).toContain('"$HOME/.local/bin"');
    for (const d of ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/Applications']) expect(loops).not.toContain(d);
    expect(shSyntaxError(s)).toBeNull();
  }
  const run = (h: string) => parseAgentTools(spawnSync('/bin/sh', ['-c', agentTools(t)], { env: { HOME: h, PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8' }, encoding: 'utf8', input: '', timeout: 20_000 }).stdout);
  expect(run(home(null))).toMatchObject({ tools: { codex: { kind: 'missing' }, agy: { kind: 'missing' } }, launches: { codex: false, agy: false } });
  // Its own HOME's still count.
  expect(run(home('.volta/bin')).launches).toEqual({ codex: true, agy: false });
  expect(run(home('.local/bin')).tools.codex).toEqual({ kind: 'offPath', path: expect.stringMatching(/\/\.local\/bin\/codex$/) as string });
});

test('sh and dash take the scripts', () => {
  for (const s of [agentTools(side), agentLaunch(side, 'codex'), agentLaunch(side, 'agy')]) expect(shSyntaxError(s)).toBeNull();
});
