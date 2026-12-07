// The harness itself: commands here see the test's own HOME and zellij, never the user's.
import { afterAll, beforeAll, expect, test } from 'vitest';
import { keyValues } from '../../src/core/parsing';
import { probe } from '../../src/core/host-scripts';
import { zellijProblem } from '../../src/core/ssh';
import { run } from '../../src/host/process';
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

test("an agent's name finds the test's stand-in, never one installed on this Mac", async () => {
  for (const name of ['codex', 'claude', 'agy']) {
    const r = await run('/bin/sh', ['-c', `command -v ${name}`], { env: mac.env, timeoutMs: 10_000 });
    expect(r.stdout.trim()).toBe(`${mac.root}/no-agents/${name}`);
  }
  const r = await run('/bin/sh', ['-c', 'codex --version'], { env: mac.env, timeoutMs: 10_000 });
  expect(r.stderr).toContain("a test's stand-in");
});
