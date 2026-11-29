// The ssh master and what runs on it, against the Docker hosts.
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { sshArgs } from '../../src/core/ssh';
import { channelLoop } from '../../src/core/transfer';
import { ShellChannel } from '../../src/host/channel';
import { start } from '../../src/host/process';
import { SSHMaster, sshPath } from '../../src/host/ssh-master';
import { leftoverContainers, startHost, type HostKind, type TestHost } from './docker';

const controlPath = (h: TestHost) => join(h.root, 'temp/ssh/1a2b3c4d');

describe.each<HostKind>(['debian', 'alpine'])('%s', (kind) => {
  let h: TestHost;
  let m: SSHMaster;
  beforeAll(async () => {
    h = await startHost(kind);
    m = new SSHMaster(h.setup(controlPath(h)), h.env);
  });
  afterAll(async () => { await m.stop(); h.stop(); });

  test('the master comes up, and scripts run through it', async () => {
    expect(await m.start()).toBeNull();
    expect(await m.check()).toBe(true);
    const r = await m.ssh({ kind: 'script', script: 'echo "$HOME"; id -un; zellij --version' });
    expect([r.status, r.stdout]).toEqual([0, '/home/zm\nzm\nzellij 0.46.1\n']);
  });

  test("a shell channel over it, in the host's own sh", async () => {
    const c = new ShellChannel(start(sshPath, sshArgs(h.setup(controlPath(h)), { kind: 'script', script: channelLoop }), h.env));
    const o = await c.run('readlink /proc/$$/exe; printf "\\377"', 10_000);
    expect(o.kind).toBe('answer');
    if (o.kind !== 'answer') return;
    expect(o.result.stdout.split('\n')[0]).toBe(kind === 'debian' ? '/usr/bin/dash' : '/bin/busybox');
    expect(o.result.data.at(-1)).toBe(255);
    c.close();
  });

  test('the connection dropping is heard', async () => {
    const dropped = new Promise<string>((r) => { m.onExit(r); });
    // OpenSSH 10 calls a connection's processes sshd-session.
    spawnSync('docker', ['exec', h.container, 'pkill', '-f', 'sshd[^ ]*: zm'], { stdio: 'ignore' });
    await dropped;
    expect(m.running).toBe(false);
    expect(await m.check()).toBe(false);
  });

  test("a key the host doesn't know: explained", async () => {
    const other = await startHost(kind);
    try {
      const wrong = new SSHMaster({ ...h.setup(join(h.root, 'temp/ssh/2b3c4d5e')), isolated: { ...h.isolated, identity: other.isolated.identity } }, h.env);
      expect(await wrong.start()).toBe(`${h.alias} refused key-based login. This app signs in with your ssh keys or agent only.`);
    } finally { other.stop(); }
  });
});

describe("the Mac's ssh agent never reaches a host", () => {
  let h: TestHost;
  let agent: { sock: string; pid: string };
  beforeAll(async () => {
    // Even with ForwardAgent yes in the user's config, and an agent running.
    h = await startHost('debian', { sshConfig: ['ForwardAgent yes'] });
    const sock = join(h.root, 'agent.sock');
    const out = spawnSync('ssh-agent', ['-a', sock, '-s'], { encoding: 'utf8' }).stdout;
    agent = { sock, pid: /SSH_AGENT_PID=(\d+)/.exec(out)?.[1] ?? '' };
  });
  afterAll(() => { if (agent.pid) process.kill(Number(agent.pid)); h.stop(); });

  test('panes and scripts have no SSH_AUTH_SOCK', async () => {
    // The test profile's IdentityAgent=none would keep the agent away by itself, so the app's
    // ssh is given this one: only its ForwardAgent=no is left to stop it.
    const setup = h.setup(controlPath(h));
    const m = new SSHMaster({ ...setup, isolated: setup.isolated === null ? null : { ...setup.isolated, agent: agent.sock } }, h.env);
    expect(await m.start()).toBeNull();
    const r = await m.ssh({ kind: 'script', script: 'echo "agent=${SSH_AUTH_SOCK-}"' });
    expect(r.stdout).toBe('agent=\n');
    await m.stop();
    // The same files and agent without the app's options: this config forwards it.
    const raw = spawnSync('ssh', ['-F', h.isolated.config, '-o', `UserKnownHostsFile=${h.isolated.knownHosts}`, '-i', h.isolated.identity,
      '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes', '-o', `IdentityAgent=${agent.sock}`, h.alias, 'echo "agent=${SSH_AUTH_SOCK-}"'], { env: h.env, encoding: 'utf8' });
    expect(raw.stdout).toMatch(/^agent=\/tmp\//);
  });
});

describe("sshd's session limit", () => {
  let h: TestHost;
  beforeAll(async () => { h = await startHost('debian', { maxSessions: 4 }); });
  afterAll(() => { h.stop(); });

  test('one session too many is refused, nothing runs, and the connection stays up', async () => {
    const m = new SSHMaster(h.setup(controlPath(h)), h.env);
    expect(await m.start()).toBeNull();
    const held = Array.from({ length: 4 }, () => m.ssh({ kind: 'script', script: 'sleep 4' }, { timeoutMs: 20_000 }));
    await new Promise((r) => setTimeout(r, 1500));
    const extra = await m.ssh({ kind: 'script', script: 'echo hi' }, { timeoutMs: 10_000 });
    // Without ProxyCommand=/usr/bin/false ssh would run it over a new connection of its own.
    expect([extra.status, extra.sessionRefused, extra.stdout]).toEqual([null, true, '']);
    expect(await m.check()).toBe(true);
    for (const r of await Promise.all(held)) expect(r.status).toBe(0);
    await m.stop();
  });
});

test('no test containers are left', () => { expect(leftoverContainers()).toEqual([]); });
