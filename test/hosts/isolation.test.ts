// `tessera` isolation with two Docker hosts connected at once (the plan's integration test 10):
// each host's socket is forwarded over ssh to a Mac socket of its own, so the app knows who
// asks. The same rules without ssh are test/app/cli-runner.test.ts.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Store } from '../../src/app/store';
import { via } from '../../src/core/cli';
import { binFolder, socketFolder } from '../../src/core/host-setup';
import { hostSide, testProfile } from '../../src/core/profile';
import { nameForDisplayPath } from '../../src/core/session-name';
import { callerSocket } from '../../src/core/socket-paths';
import { stateText } from '../../src/core/state-file';
import { fakePlatform } from '../app/fakes';
import { leftoverContainers, startHost, type TestHost } from './docker';

const DEB = 'D0D0D0D0-1111-4111-8111-111111111111';
const ALP = 'A1A1A1A1-2222-4222-8222-222222222222';
const root = mkdtempSync('/tmp/zmI.');
const profile = testProfile(join(root, 'p'), 8282);
const side = hostSide(profile, 'Tessera test');
const mac = join(root, 'mac');
const tesseraOn = `"$HOME/${binFolder(side)}/tessera"`;
const remoteSocket = (id: string) => `$HOME/${socketFolder(side)}/${via(id)}.sock`;
const zellijHere = 'ZELLIJ_SOCKET_DIR=/tmp/zm-test-$(id -u); export ZELLIJ_SOCKET_DIR\n';

// An idle Claude Code stand-in (zellij knows agents by their command's name).
const idleAgent = `mkdir -p "$HOME/bin" && printf '#!/bin/sh\\nsleep 600\\n' > "$HOME/bin/claude" && chmod 755 "$HOME/bin/claude"`;

let deb: TestHost, alp: TestHost, store: Store;
let agent: { pid: number; sock: string };
/** alp's agent pane, once the full access test has found it. */
let alpAgent = '';

/** This Mac's `tessera`, through mac.sock. */
const onMac = (args: string[]) => new Promise<{ status: number | null; out: string; err: string }>((resolve, reject) => {
  const p = spawn('/bin/sh', [join(mac, binFolder(side), 'tessera'), ...args], { env: { HOME: mac, PATH: '/usr/bin:/bin' } });
  let out = '', err = '';
  p.stdout.setEncoding('utf8').on('data', (d: string) => { out += d; });
  p.stderr.setEncoding('utf8').on('data', (d: string) => { err += d; });
  p.on('error', reject);
  p.on('close', (status) => { resolve({ status, out, err }); });
});
const on = (h: TestHost, args: string) => h.execAsync(`${tesseraOn} ${args}`);
const until = async (f: () => boolean | Promise<boolean>, ms: number, what: string) => {
  const end = Date.now() + ms;
  while (!(await f())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 200));
  }
};

beforeAll(async () => {
  // An ssh agent of the test's own, which the ssh config would forward: Tessera must not.
  const sock = join(root, 'agent.sock');
  const out = execFileSync('ssh-agent', ['-a', sock, '-s'], { encoding: 'utf8' });
  agent = { pid: Number(/SSH_AGENT_PID=(\d+)/.exec(out)?.[1]), sock };
  [deb, alp] = await Promise.all([startHost('debian', { sshConfig: ['ForwardAgent yes'] }), startHost('alpine')]);
  for (const h of [deb, alp]) expect(h.exec(`${zellijHere}${idleAgent}`).status).toBe(0);
  mkdirSync(profile.folders.support, { recursive: true });
  writeFileSync(join(profile.folders.support, 'state.json'), stateText({
    hosts: [
      { id: DEB, name: 'deb', kind: 'ssh', target: deb.alias, tokenName: null, fullAccess: false },
      { id: ALP, name: 'alp', kind: 'ssh', target: alp.alias, tokenName: null, fullAccess: false },
    ],
    folders: {},
  }));
  // The profile takes one ssh config and key: both hosts' blocks, with alp's own key in its block.
  const config = join(root, 'ssh_config');
  const alpBlock = readFileSync(alp.isolated.config, 'utf8').replace(/^(Host .*)$/m, `$1\n  IdentityFile ${alp.isolated.identity}`);
  writeFileSync(config, `${readFileSync(deb.isolated.config, 'utf8')}\n${alpBlock}`);
  writeFileSync(join(root, 'known_hosts'), '');
  const isolated = { config, knownHosts: join(root, 'known_hosts'), identity: deb.isolated.identity, agent: sock };
  store = await Store.start({ profile, platform: fakePlatform(), env: deb.env, isolated, writtenBy: 'Tessera test', home: mac });
  await until(() => store.snapshot().hosts.every((h) => h.state.kind === 'ready'), 120_000, 'both hosts');
  // The forward is opened just after a host shows as ready.
  for (const [h, id] of [[deb, DEB], [alp, ALP]] as const) {
    await until(async () => (await h.execAsync(`test -S "${remoteSocket(id)}"`)).status === 0, 20_000, `${h.kind}'s socket`);
  }
}, 240_000);

afterAll(async () => {
  for (const h of [deb, alp]) h.exec(`${zellijHere}zellij kill-session zm-iso; zellij delete-session --force zm-iso`);
  await store.shutdown();
  deb.stop();
  alp.stop();
  if (agent.pid > 0) process.kill(agent.pid);
  rmSync(root, { recursive: true, force: true });
}, 60_000);

const no = 'Not allowed from deb. Give it full access in Tessera to reach other hosts.\n';

describe('two hosts at once', () => {
  test('each lists only itself; This Mac lists both', async () => {
    for (const h of [deb, alp]) expect(h.exec(`${zellijHere}zellij attach --create-background zm-iso`).status).toBe(0);
    await until(async () => (await onMac(['sessions'])).out.split('zm-iso').length === 3, 20_000, 'the sessions');
    expect((await on(deb, 'sessions')).stdout).toMatch(/^ID +STATUS +AGENTS\ndeb:zm-iso +running *\n$/);
    expect((await on(alp, 'sessions')).stdout).toMatch(/^ID +STATUS +AGENTS\nalp:zm-iso +running *\n$/);
    const json = (await on(deb, 'sessions --json')).stdout;
    expect(json).not.toMatch(/alp|a1a1a1a1/i);
    expect((await on(deb, 'context')).stdout).toMatch(/^host +deb\n(.*\n){3}access +this host\n/);
  });

  test("another host's prefix and thismac: are refused, naming no other host", async () => {
    for (const t of ['alp:zm-iso', 'thismac:x', 'nosuch:x']) {
      const r = await on(deb, `go '${t}'`);
      expect([r.status, r.stdout, r.stderr]).toEqual([1, '', no]);
    }
    const r = await on(deb, 'go nothing-here');
    expect(r.stderr).not.toMatch(/alp|a1a1a1a1/i);
  });

  test('a request posting via=mac is still scoped, and the log names its socket', async () => {
    const r = await deb.execAsync(`curl -s -H 'Expect:' --unix-socket "${remoteSocket(DEB)}" --data-urlencode via=mac --data-urlencode arg=sessions http://tessera/run`);
    expect(r.stdout).toContain('deb:zm-iso');
    expect(r.stdout).not.toContain('alp');
    await new Promise((x) => setTimeout(x, 200));
    expect(readFileSync(join(profile.folders.logs, 'commands.log'), 'utf8')).toContain('deb (posted via "mac"): tessera sessions → 200');
  });

  test('panes have no ssh agent, though the ssh config forwards one', async () => {
    // With the same files and agent but without Tessera's ForwardAgent=no, this config forwards it.
    const i = deb.isolated;
    const plain = spawnSync('ssh', ['-F', i.config, '-o', `UserKnownHostsFile=${i.knownHosts}`, '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-i', i.identity,
      '-o', `IdentityAgent=${agent.sock}`, deb.alias, 'printf %s "${SSH_AUTH_SOCK-none}"'], { env: deb.env, encoding: 'utf8' });
    expect(plain.stdout).toMatch(/^\/tmp\/ssh-/);
    await store.dispatch({ kind: 'newSession', host: DEB, folder: '~' });
    expect(store.snapshot().alert).toBeNull();
    const h = store.host(DEB);
    expect((await h?.run('printf %s "${SSH_AUTH_SOCK-none}"'))?.stdout).toBe('none');
    const home = nameForDisplayPath('~');
    // A session takes a moment to have a tab; a new pane asked for before then is dropped.
    await until(() => deb.exec(`${zellijHere}zellij --session '${home}' action list-panes --json`).stdout.includes('"id"'), 10_000, 'the session');
    expect(deb.exec(`${zellijHere}sleep 1; zellij --session '${home}' action new-pane -- sh -c 'printf %s "\${SSH_AUTH_SOCK-none}" > "$HOME/zm-agent"'`).status).toBe(0);
    await until(() => deb.exec('test -s "$HOME/zm-agent"').status === 0, 10_000, 'the pane');
    expect(deb.exec('cat "$HOME/zm-agent"').stdout).toBe('none');
    deb.exec(`${zellijHere}zellij kill-session '${home}'; zellij delete-session --force '${home}'`);
  });
});

describe('full access', () => {
  test('lifts the scope, and taking it away ends a wait on another host', async () => {
    expect(alp.exec(`${zellijHere}zellij --session zm-iso action new-pane --name fake -- "$HOME/bin/claude"`).status).toBe(0);
    let id = '';
    await until(async () => {
      const rows = JSON.parse((await onMac(['agents', '--json'])).out || '[]') as { id: string }[];
      id = rows.find((r) => r.id.startsWith('alp:'))?.id ?? '';
      return id !== '';
    }, 30_000, "alp's agent");
    alpAgent = id;
    await store.dispatch({ kind: 'setFullAccess', host: DEB, on: true });
    expect((await on(deb, 'sessions')).stdout).toContain('alp:zm-iso');
    const waiting = on(deb, `wait '${id}' --timeout 60`);
    await new Promise((r) => setTimeout(r, 1500));
    await store.dispatch({ kind: 'setFullAccess', host: DEB, on: false });
    const started = Date.now();
    const r = await waiting;
    expect([r.status, r.stderr]).toEqual([1, no]);
    expect(Date.now() - started).toBeLessThan(5000);
  });

  test('taking it away ends a watch on another host', async () => {
    expect(alpAgent).not.toBe('');
    await store.dispatch({ kind: 'setFullAccess', host: DEB, on: true });
    const watching = on(deb, `watch '${alpAgent}'`);
    await new Promise((r) => setTimeout(r, 2000));
    await store.dispatch({ kind: 'setFullAccess', host: DEB, on: false });
    const started = Date.now();
    const r = await watching;
    expect([r.status, r.stderr]).toEqual([1, no]);
    expect(r.stdout).toMatch(new RegExp(`^=== ${alpAgent.replace(/[#.~]/g, '\\$&')} \\d\\d:\\d\\d:\\d\\d\\n`));
    expect(Date.now() - started).toBeLessThan(5000);
  });
});

describe('a removed host', () => {
  test('its sockets go, and the other host works on', async () => {
    await store.removeHost(ALP);
    expect(() => statSync(callerSocket(profile, mac, ALP))).toThrow();
    expect((await alp.execAsync(`test -e "${remoteSocket(ALP)}"`)).status).toBe(1);
    expect((await on(alp, 'sessions')).status).toBe(3);
    expect((await on(deb, 'sessions')).status).toBe(0);
    expect((await onMac(['sessions'])).out).not.toContain('alp:');
  });
  test('at quit, the remote socket is removed too', async () => {
    alp.exec(`${zellijHere}zellij kill-session zm-iso; zellij delete-session --force zm-iso`);
    await store.shutdown();
    expect((await deb.execAsync(`test -e "${remoteSocket(DEB)}"`)).status).toBe(1);
    expect(() => statSync(join(mac, socketFolder(side), 'mac.sock'))).toThrow();
  });
});

test('no test containers are left', () => {
  deb.stop();
  alp.stop();
  expect(leftoverContainers()).toEqual([]);
});
