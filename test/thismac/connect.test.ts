// This Mac as a host, in the test profile: connecting, signing in, the session poll, and
// reconnecting. Everything runs under the test's HOME and socket folder (harness.ts).
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { hostKit, isState, type Kit } from '../support/host-kit';
import { testProfile } from '../../src/core/profile';
import { freePort, listeners, thisMac, type ThisMac } from './harness';

let mac: ThisMac;
let k: Kit;
// `--list-tokens` prints "token_1: created at …" lines.
const tokens = () => mac.zellij('web', '--list-tokens').out.split('\n').filter((l) => l.includes(': created')).map((l) => l.split(':')[0]);

beforeAll(async () => {
  mac = await thisMac();
  k = hostKit({ kind: 'local', profile: mac.profile, env: mac.env, pollMs: 250 });
});
afterAll(async () => {
  await k.host.stop();
  mac.stop();
});

test('connects: probe, web server, sign-in, then the sessions', async () => {
  k.host.connect();
  await k.until(() => isState(k.host, 'ready'));
  const h = k.host;
  expect(k.rec.states.map((s) => (s.kind === 'connecting' ? s.step : s.kind))).toEqual(
    ['Starting', 'Looking for zellij', 'Starting the zellij web server', 'Signing in', 'ready']);
  expect([h.home, h.version, h.zellijProblem]).toEqual([mac.home, 'zellij 0.46.1', null]);
  expect([h.webPort, h.localPort]).toEqual([mac.profile.webPort, mac.profile.webPort]);
  expect(k.cookie()).toMatchObject({ name: 'session_token', url: h.baseURL, httpOnly: true, sameSite: 'strict', path: '/' });
  expect(h.config.tokenName).toMatch(/^token_\d+$/);
  expect(tokens()).toEqual([h.config.tokenName]);
  expect([k.rec.reloads, k.rec.listed > 0]).toEqual([1, true]);
  // The server's own variables were read (macOS: lsof and ps), and zellij commands use them.
  expect(h.attachCommand('x')).toContain(`ZELLIJ_SOCKET_DIR='\\''${mac.profile.zellijSocketDir ?? ''}'\\''`);
});

test('an agent a program start found, or didn’t, is what the menus offer from then on', () => {
  const h = k.host;
  const was = h.launches;
  const before = was.agy === true;
  h.agentFound('agy', !before);
  expect(h.launches.agy).toBe(!before);
  // Nothing new: the same record.
  const same = h.launches;
  h.agentFound('agy', !before);
  expect(h.launches).toBe(same);
  h.agentFound('agy', before);
  expect(h.launches.agy).toBe(before);
  // As the host's own check left it, for the tests after.
  h.launches = was;
});

test('a session started elsewhere is listed by the poll', async () => {
  expect(mac.zellij('attach', '--create-background', 'zm-poll').ok).toBe(true);
  await k.until(() => k.host.live.some((s) => s.name === 'zm-poll' && !s.exited), 5000);
});

test("the web server stopping is noticed, and it comes back with a new cookie: pages reload, though the port didn't change", async () => {
  const before = k.cookie()?.value;
  const answers = async () => (await fetch(`${k.host.baseURL}/info/version`).then((r) => r.status, () => 0)) === 200;
  // `web --stop` now and then leaves the server answering (step 4); a second one ends it.
  let down = false;
  for (let stop = 0; stop < 3 && !down; stop++) {
    expect(mac.zellij('web', '--stop').ok).toBe(true);
    for (let i = 0; i < 12 && !down; i++) {
      down = !(await answers());
      if (!down) await new Promise((r) => setTimeout(r, 250));
    }
  }
  expect(down).toBe(true);
  await k.until(() => isState(k.host, 'connecting'), 10_000);
  await k.until(() => isState(k.host, 'ready'));
  expect(k.cookie()?.value).not.toBe(before);
  expect(k.host.localPort).toBe(mac.profile.webPort);
  expect(k.rec.reloads).toBe(2);
});

test('a token revoked elsewhere: the next sign-in makes a new one', async () => {
  const old = k.host.config.tokenName ?? '';
  expect(mac.zellij('web', '--revoke-token', old).ok).toBe(true);
  expect(tokens()).toEqual([]);
  const reloads = k.rec.reloads;
  k.host.connect();
  await k.until(() => isState(k.host, 'ready'));
  // zellij names the new one token_1 again: the list shows it was made.
  expect(tokens()).toEqual([k.host.config.tokenName]);
  expect(k.rec.reloads).toBe(reloads + 1);
});

test('after a wake a ready host is only checked', async () => {
  const n = k.rec.states.length;
  k.host.wake();
  await new Promise((r) => setTimeout(r, 500));
  expect(k.rec.states.length).toBe(n);
});

test('a second connect replaces the first: one flow ends ready, the other changes nothing', async () => {
  k.host.connect();
  k.host.connect();
  await k.until(() => isState(k.host, 'ready'));
  await new Promise((r) => setTimeout(r, 1000));
  expect(isState(k.host, 'ready')).toBe(true);
});

test("a failed host tries again at once after a wake, not after its wait", async () => {
  // An ssh host on a port of this Mac where nothing listens.
  const config = join(mac.root, 'nowhere.config');
  writeFileSync(config, `Host zm-nowhere\n  HostName 127.0.0.1\n  Port ${String(await freePort())}\n`);
  const isolated = { config, knownHosts: join(mac.root, 'known_hosts'), identity: join(mac.root, 'no-key') };
  const off = hostKit({ kind: 'ssh', target: 'zm-nowhere', profile: mac.profile, env: mac.env, isolated });
  off.host.connect();
  await off.until(() => isState(off.host, 'failed'));
  expect(off.host.state).toMatchObject({ kind: 'failed', message: expect.stringMatching(/^Cannot reach zm-nowhere: .*Connection refused/) as unknown });
  const n = off.rec.states.length;
  off.host.wake();
  expect(off.rec.states.slice(n)).toEqual([{ kind: 'connecting', step: 'Connecting to zm-nowhere' }]);
  await off.host.stop();
});

test('stopping revokes the token', async () => {
  expect(tokens()).toHaveLength(1);
  await k.host.stop();
  expect(k.host.config.tokenName).toBeNull();
  expect(tokens()).toEqual([]);
});

test("a web server on the profile's port in another socket folder is refused, and left running", async () => {
  // A profile like the test's (the same socket folder), on a port of its own.
  const port = await freePort();
  const profile = testProfile(mac.root, port);
  const dir = join(mac.root, 'o');
  const env = { ...mac.env, ZELLIJ_SOCKET_DIR: dir };
  const config = join(mac.root, 'other.kdl');
  writeFileSync(config, `web_server_port ${String(port)}\n`);
  mkdirSync(dir, { mode: 0o700 });
  const z = (...args: string[]) => spawnSync('zellij', args, { env, encoding: 'utf8', timeout: 20_000, stdio: ['ignore', 'pipe', 'pipe'] });
  z('--config', config, 'web', '--daemonize');
  const other = hostKit({ kind: 'local', profile, env: mac.env });
  try {
    await other.until(() => listeners(port) !== '', 10_000);
    const pid = listeners(port);
    other.host.connect();
    await other.until(() => isState(other.host, 'failed'));
    expect(other.host.state).toEqual({ kind: 'failed', message: `Port ${String(port)} has another zellij's web server (its sockets are in ${dir}).` });
    expect(listeners(port)).toBe(pid);
  } finally {
    await other.host.stop();
    z('web', '--stop');
    for (let i = 0; i < 15 && listeners(port) !== ''; i++) await new Promise((r) => setTimeout(r, 200));
  }
  expect(listeners(port)).toBe('');
});
