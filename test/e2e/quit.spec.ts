// Quitting the real app leaves nothing of it behind: the web login token it made on This Mac is
// revoked, its `tessera` socket is gone, and of what it started only zellij runs on (its web
// server, which sessions outlive the app with). Checked right after the quit, before
// launchApp's close stops zellij and looks for anything else.

import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Store } from '../../src/app/store';
import { localEnvironment } from '../../src/core/environment';
import { macSocket, testProfile } from '../../src/core/profile';
import { launchApp, printLogsOnFailure, type TestApp } from './app';
import { until } from './throwaway-zellij';

const MAC = randomUUID().toUpperCase();
let t: TestApp | undefined;
printLogsOnFailure(() => t);
test.afterAll(async () => { await t?.close(); });

test('Quit revokes the login token the app made, removes its socket, and leaves only zellij running', async () => {
  test.setTimeout(120_000);
  t = await launchApp({ state: JSON.stringify({ hosts: [{ id: MAC, name: 'This Mac', kind: 'local' }], folders: {} }) });
  const app = t;
  await until('This Mac ready', () => app.app.evaluate(() =>
    (globalThis as unknown as { tesseraTest: { store: Store } }).tesseraTest.store.snapshot().hosts[0]?.state.kind === 'ready'), 60_000);
  const saved = () => (JSON.parse(readFileSync(join(app.root, 'support/data-v1/state.json'), 'utf8')) as { hosts: { tokenName?: string | null }[] }).hosts[0]?.tokenName ?? null;
  await until('its token saved', () => saved() !== null, 10_000);
  const name = saved() ?? '';
  const profile = testProfile(app.root, app.port);
  const env = { ...localEnvironment(process.env, app.home, profile.zellijSocketDir ?? undefined), HOME: app.home };
  const tokens = () => {
    const r = spawnSync('zellij', ['web', '--list-tokens'], { env, encoding: 'utf8', timeout: 20_000 });
    return { ok: r.status === 0, out: r.stdout };
  };
  const socket = macSocket(profile, app.home);
  const before = tokens();
  expect(before.ok).toBe(true);
  expect(before.out).toContain(name);
  expect(existsSync(socket)).toBe(true);

  // Every process the app started has the test's root in its environment (HOME). zellij's
  // server and web server stay, as they should; launchApp's close stops them.
  const notZellij = () => spawnSync('ps', ['-axwwE', '-o', 'pid=,command='], { encoding: 'utf8' }).stdout.split('\n')
    .filter((l) => l.includes(app.root) && !l.includes('ps -axwwE'))
    .filter((l) => !/^\s*\d+\s+\S*zellij\s/.test(l));
  // It sees the app while it runs (Electron and its helpers).
  expect(notZellij().length).toBeGreaterThan(0);
  let after = { ok: false, out: '' };
  let socketAfter = true;
  let left: string[] = [];
  // Not closed again by afterAll (close removes the root, and its logs with it).
  t = undefined;
  await app.close(() => {
    after = tokens();
    socketAfter = existsSync(socket);
    for (let i = 0; i < 50 && notZellij().length > 0; i++) spawnSync('sleep', ['0.2']);
    // pid and executable only: past them the line is the environment, secrets and all.
    left = notZellij().map((l) => l.trim().split(/\s+/).slice(0, 2).join(' '));
  });
  expect(after.ok).toBe(true);
  expect(after.out).not.toContain(name);
  expect(socketAfter).toBe(false);
  expect(left).toEqual([]);
});
