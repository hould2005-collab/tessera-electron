// The harness itself: commands here see the test's own HOME and zellij, never the user's, and
// none of this Mac's agents.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { agentFolders, agentLaunch, agentMissingStatus, agentReady } from '../../src/core/agent-launch';
import { keyValues } from '../../src/core/parsing';
import { probe } from '../../src/core/host-scripts';
import { zellijProblem } from '../../src/core/ssh';
import { run } from '../../src/host/process';
import { agentCommands, agentFreePath, appFolders } from '../support/environment';
import { thisMac, type ThisMac } from './harness';

let mac: ThisMac;
beforeAll(async () => { mac = await thisMac(); });
afterAll(() => { mac.stop(); });

test("the probe finds this Mac's zellij, with the test's HOME", async () => {
  const r = await run('/bin/sh', ['-c', probe], { env: mac.env, timeoutMs: 25_000 });
  const kv = keyValues(r.stdout);
  expect(kv.home).toBe(mac.home);
  expect(kv.version).toMatch(/^zellij 0\.46\.1/);
  expect(zellijProblem(kv, 'This Mac')).toBeNull();
});

test("the test's zellij lists none of the user's sessions", () => {
  expect(mac.zellij('list-sessions', '--short', '--no-formatting').out.trim()).toMatch(/^(No active zellij sessions found\.)?$/);
});

test("a session started here is the test's alone", () => {
  expect(mac.zellij('attach', '--create-background', 'zmt-harness').ok).toBe(true);
  expect(mac.zellij('list-sessions', '--short', '--no-formatting').out.trim()).toBe('zmt-harness');
});

/** What `command -v` finds for each agent, with `env`, in sh or in the shell a pane gets. */
const found = (env: Record<string, string>, shell: 'sh' | 'interactive') => {
  const each = `for t in ${agentCommands.join(' ')}; do printf "%s=%s\\n" "$t" "$(command -v "$t")"; done`;
  const script = shell === 'sh' ? each : `"\${SHELL:-sh}" -ic '${each}' </dev/null`;
  return keyValues(spawnSync('/bin/sh', ['-c', script], { env, encoding: 'utf8', timeout: 30_000 }).stdout);
};

test('a PATH without agents: a folder that has one is copied without it; for one in a folder the app looks in anyway, a stand-in', () => {
  const made = join(mac.root, 'made-up');
  const folder = (name: string, files: string[]) => {
    const d = join(made, name);
    mkdirSync(d, { recursive: true });
    for (const f of files) writeFileSync(join(d, f), '#!/bin/sh\necho real\n', { mode: 0o755 });
    return d;
  };
  const dev = folder('dev', ['codex', 'agy', 'zj']), plain = folder('plain', ['nd']), own = folder('own', ['gemini', 'gc']);
  const into = join(made, 'path');
  const path = agentFreePath([dev, plain, dev, own].join(':'), into, [own]);
  expect(path).toBe([join(into, 'stand-ins'), join(into, '0'), plain, own].join(':'));
  expect([readdirSync(into), readdirSync(join(into, '0')), readdirSync(join(into, 'stand-ins'))]).toEqual([['0', 'stand-ins'], ['zj'], ['gemini']]);
  // Made again, as a test that starts the app again does.
  expect(agentFreePath([dev, plain, dev, own].join(':'), into, [own])).toBe(path);
  const r = spawnSync('/bin/sh', ['-c', 'for t in zj nd gc codex agy; do command -v "$t"; done; gemini'], { env: { PATH: path }, encoding: 'utf8' });
  expect(r.stdout.trim().split('\n')).toEqual([join(into, '0/zj'), join(plain, 'nd'), join(own, 'gc')]);
  expect([r.status, r.stderr]).toEqual([127, "gemini: a stand-in. The tests keep this Mac's own off their PATH (test/support/environment.ts).\n"]);
});

test("the folders the app looks in for an agent anyway are the launch's too", () => {
  expect(agentFolders.filter((d) => d.startsWith('/') && !appFolders(mac.home).includes(d))).toEqual([]);
});

test("the test's sh and its panes' shell find none of this Mac's agents: nothing, or a stand-in", () => {
  const standIns = join(mac.root, 'path/stand-ins/');
  for (const shell of ['sh', 'interactive'] as const) {
    const kv = found(mac.env, shell);
    expect(agentCommands.filter((t) => kv[t] !== '' && kv[t]?.startsWith(standIns) !== true).map((t) => `${shell}: ${t}=${kv[t] ?? '(not asked)'}`)).toEqual([]);
  }
});

test("the app's launch of an agent finds none of this Mac's: nothing, or a stand-in", () => {
  for (const kind of ['codex', 'agy'] as const) {
    const r = spawnSync('/bin/sh', ['-c', agentLaunch(mac.side, kind)], { env: mac.env, encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'] });
    const ran = new RegExp(`^${agentReady} (.*)$`, 'm').exec(r.stdout)?.[1] ?? '';
    expect([kind, r.status, ran === '' || ran.startsWith(join(mac.root, 'path/stand-ins/'))]).toEqual([kind, agentMissingStatus, true]);
  }
});
