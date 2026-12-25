// A Host against the Docker hosts: connecting through the master and a tunnel, signing in,
// the session poll, reconnecting, and the ways a host can refuse.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer, type Server } from 'node:net';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { forwardRefusedMessage } from '../../src/core/ssh';
import { controlPath } from '../../src/core/socket-paths';
import { testProfile } from '../../src/core/profile';
import { hostKit, isState, type Kit } from '../support/host-kit';
import { freePort } from '../thismac/harness';
import { leftoverContainers, startHost, type HostKind, type HostOptions, type TestHost } from './docker';

const ready = (k: Kit) => () => isState(k.host, 'ready');
const steps = (k: Kit) => k.rec.states.map((s) => (s.kind === 'connecting' ? s.step : s.kind));

async function connected(kind: HostKind, o: HostOptions & { pollMs?: number; freePort?: () => Promise<number> } = {}): Promise<{ h: TestHost; k: Kit }> {
  const h = await startHost(kind, o);
  const k = hostKit({
    kind: 'ssh', target: h.alias, profile: testProfile(h.root, 8282), env: h.env, isolated: h.isolated,
    pollMs: o.pollMs ?? 250, freePort: o.freePort,
  });
  return { h, k };
}

describe.each<HostKind>(['debian', 'alpine'])('%s', (kind) => {
  let h: TestHost, k: Kit;
  // zellij on the host as the app's runs it there: in the test profile's socket folder.
  const z = (args: string) => h.exec(`ZELLIJ_SOCKET_DIR=/tmp/zm-test-$(id -u) zellij ${args}`);
  const tokens = () => z('web --list-tokens').stdout.split('\n').filter((l) => l.includes(': created')).map((l) => l.split(':')[0]);
  beforeAll(async () => { ({ h, k } = await connected(kind)); });
  afterAll(async () => { await k.host.stop(); h.stop(); });

  test('connects through the master and a tunnel, and signs in', async () => {
    k.host.connect();
    await k.until(ready(k), 60_000);
    expect(steps(k)).toEqual([`Connecting to ${h.alias}`, 'Looking for zellij', 'Starting the zellij web server', 'Opening the tunnel', 'Signing in', 'ready']);
    expect([k.host.home, k.host.version, k.host.webPort]).toEqual(['/home/zm', 'zellij 0.46.1', 8282]);
    expect(k.cookie()).toMatchObject({ name: 'session_token', url: k.host.baseURL });
    expect(tokens()).toEqual([k.host.config.tokenName]);
  });

  test("its zellij runs in the profile's own socket folder, not zellij's", () => {
    expect(h.exec('cd /tmp/zm-test-$(id -u) && ls -ld . | cut -c1-10 && ls contract_version_1').stdout).toMatch(/^drwx------\n(.*\n)*web_server_bus\n/);
    expect(h.exec('ls /tmp/zellij-$(id -u)/contract_version_1 2>/dev/null').stdout).not.toContain('web_server_bus');
  });

  test('a session started there is listed by the poll', async () => {
    expect(z('attach --create-background zm-a').status).toBe(0);
    await k.until(() => k.host.live.some((s) => s.name === 'zm-a'), 5000);
  });

  test('the connection dropping: it reconnects, and the pages reload for the new tunnel', async () => {
    const reloads = k.rec.reloads;
    spawnSync('docker', ['exec', h.container, 'pkill', '-f', 'sshd[^ ]*: zm'], { stdio: 'ignore' });
    await k.until(() => k.host.state.kind === 'connecting', 10_000);
    expect(k.host.state).toEqual({ kind: 'connecting', step: `Reconnecting to ${h.alias}` });
    await k.until(ready(k), 60_000);
    expect(k.rec.reloads).toBe(reloads + 1);
    expect((await k.host.run('echo still', { rerun: true })).stdout).toBe('still\n');
  });

  test('the web server stopping there: the poll notices, and it is started again', async () => {
    expect(z('web --stop').status).toBe(0);
    await k.until(() => k.host.state.kind === 'connecting', 15_000);
    await k.until(ready(k), 60_000);
    expect(z('--config "$HOME/.config/tessera-test/config.kdl" web --status').stdout).toContain('online');
  });

  test('a token revoked there: the next sign-in makes a new one', async () => {
    expect(z(`web --revoke-token ${k.host.config.tokenName ?? ''}`).status).toBe(0);
    expect(tokens()).toEqual([]);
    k.host.connect();
    await k.until(ready(k), 60_000);
    expect(tokens()).toEqual([k.host.config.tokenName]);
  });

  test('stopping revokes the token and ends the master', async () => {
    const path = controlPath(testProfile(h.root, 8282), k.host.id);
    expect(existsSync(path)).toBe(true);
    await k.host.stop();
    expect(tokens()).toEqual([]);
    expect(existsSync(path)).toBe(false);
    expect(h.exec("pgrep -f 'sshd[^ ]*: zm' || true").stdout).toBe('');
  });
});

// The bug 0.2 fixed (its Swift fix/zellij-socket-environment): the web server runs with other
// variables than a command over ssh gets, so the app listed other sessions than it showed.
describe.each<HostKind>(['debian', 'alpine'])("%s: a web server someone started in another socket folder", (kind) => {
  test("is replaced there with the app's config, and the app follows it there, also after it stops", async () => {
    const h = await startHost(kind);
    // As the standard profile: no socket folder of its own, so it follows the server's.
    const k = hostKit({
      kind: 'ssh', target: h.alias, profile: { ...testProfile(h.root, 8282), hostZellijSocketDir: null }, env: h.env, isolated: h.isolated, pollMs: 250,
    });
    const there = 'ZELLIJ_SOCKET_DIR=/tmp/zm-hand zellij';
    try {
      expect(h.exec(`mkdir -m 700 /tmp/zm-hand && printf 'web_server_port 8282\\nweb_sharing "on"\\n' > /tmp/hand.kdl
        ${there} --config /tmp/hand.kdl web --daemonize </dev/null >/dev/null 2>&1 && ${there} attach --create-background zm-hand`).status).toBe(0);
      k.host.connect();
      await k.until(ready(k), 60_000);
      expect(k.host.live.map((s) => s.name)).toEqual(['zm-hand']);
      expect(h.exec(`${there} --config "$HOME/.config/tessera-test/config.kdl" web --status`).stdout).toContain('online');
      expect(h.exec('ps -o args= 2>/dev/null || ps w').stdout).not.toContain('/tmp/hand.kdl');
      // A command over ssh, without the server's variables, sees none of it.
      expect(h.exec('zellij list-sessions --no-formatting 2>&1').stdout).not.toContain('zm-hand');
      expect(k.host.attachCommand('zm-hand')).toContain('ZELLIJ_SOCKET_DIR=');
      expect(k.host.attachCommand('zm-hand')).toContain('/tmp/zm-hand');
      // Stopped: the next command finds it gone, and it is started again in the same folder.
      expect(h.exec(`${there} web --stop`).status).toBe(0);
      await k.until(() => k.rec.log.includes(`${h.alias}: the zellij web server changed`), 15_000);
      await k.until(ready(k), 60_000);
      expect(h.exec(`${there} --config "$HOME/.config/tessera-test/config.kdl" web --status`).stdout).toContain('online');
      expect(await k.host.refreshSessions()).toBe(true);
      expect(k.host.live.map((s) => s.name)).toEqual(['zm-hand']);
    } finally {
      await k.host.stop();
      h.stop();
    }
  });
});

describe('the ways a host can refuse', () => {
  test("a tunnel port something else took meanwhile: another is tried (0.2 failed)", async () => {
    const busy: Server = createServer();
    const taken = await freePort();
    await new Promise<void>((r) => busy.listen(taken, '127.0.0.1', r));
    let asked = 0;
    const { h, k } = await connected('debian', { freePort: async () => (asked++ === 0 ? taken : freePort()) });
    try {
      k.host.connect();
      await k.until(ready(k), 60_000);
      expect(asked).toBe(2);
      expect(k.host.localPort).not.toBe(taken);
    } finally {
      await k.host.stop();
      h.stop();
      busy.close();
    }
  });

  test("a host that doesn't allow port forwarding is told so", async () => {
    const { h, k } = await connected('alpine', { noForwarding: true });
    try {
      k.host.connect();
      await k.until(() => isState(k.host, 'failed'), 60_000);
      expect(k.host.state).toEqual({ kind: 'failed', message: forwardRefusedMessage(h.alias) });
    } finally {
      await k.host.stop();
      h.stop();
    }
  });

  test('a host with fewer ssh sessions: the one refused fails alone, the rest wait, and nothing reconnects (0.2 reconnected)', async () => {
    const { h, k } = await connected('debian', { maxSessions: 2, pollMs: 600_000 });
    try {
      k.host.connect();
      await k.until(ready(k), 60_000);
      // The connect's last check, after ready: one that asked for a session along with the three
      // below was counted too, and the limit learned was 3 (seen on CI).
      await k.until(() => k.host.editor !== null, 60_000);
      const n = k.rec.states.length;
      const three = () => Promise.all([1, 2, 3].map((i) => k.host.run(`sleep 1; echo ${String(i)}`)));
      const first = await three();
      // Which of the two new channels sshd refuses depends on which asked first.
      const got = first.map((r, i) => (r.sessionRefused ? 'refused' : r.stdout === `${String(i + 1)}\n` ? 'ran' : r.stdout));
      expect(got.toSorted()).toEqual(['ran', 'ran', 'refused']);
      expect(k.rec.log.at(-1), k.rec.log.join(' | ')).toBe(`${h.alias}: the host allows 2 ssh sessions; the rest wait`);
      expect((await three()).map((r) => r.stdout)).toEqual(['1\n', '2\n', '3\n']);
      // A run that needs a session of its own still gets one: an idle channel gives way.
      expect((await k.host.runDirect('echo direct', { timeoutMs: 10_000 })).stdout).toBe('direct\n');
      expect((await k.host.run('echo after')).stdout).toBe('after\n');
      expect(k.rec.states.length).toBe(n);
      expect(isState(k.host, 'ready')).toBe(true);
    } finally {
      await k.host.stop();
      h.stop();
    }
  });
});

test('no test containers are left', () => { expect(leftoverContainers()).toEqual([]); });
