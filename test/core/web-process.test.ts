import { spawn, spawnSync } from 'node:child_process';
import { createServer, type AddressInfo } from 'node:net';
import { describe, expect, test } from 'vitest';
import { commandResult } from '../../src/core/command-result';
import { devDataVersion, devProfile, standardProfile, testProfile } from '../../src/core/profile';
import { utf8Encode, base64Decode, base64Encode } from '../../src/core/utf8';
import * as W from '../../src/core/web-process';

const output = (lines: string[], pid = '42', config = 'yes') =>
  `web_pid=${pid}\nweb_config=${config}\nweb_environment=${base64Encode(utf8Encode(lines.map((l) => `${l}\n`).join('')))}\nWeb server online with version: 0.46.1. Checked: http://127.0.0.1:8082\n`;
const odd = "/tmp/socket 'space' $name";

describe('what ensureWebServer says of the server', () => {
  test('its process, its config, and the variables it has', () => {
    expect(W.parseWebProcess(output(['environment', `ZELLIJ_SOCKET_DIR=${odd}`, 'XDG_CACHE_HOME=']))).toEqual({
      pid: 42, canReuse: true, environment: { ZELLIJ_SOCKET_DIR: odd, XDG_CACHE_HOME: '' },
    });
    expect(W.parseWebProcess(output(['environment'], '7', 'no'))).toEqual({ pid: 7, canReuse: false, environment: {} });
  });
  test.each([
    ['no process', output(['environment'], '0')],
    ['a process group', output(['environment'], '-3')],
    ['a config neither yes nor no', output(['environment'], '4', 'maybe')],
    ['a variable that decides nothing about zellij', output(['environment', 'PATH=/x'])],
    // zellij 0.46.1 reads ZELLIJ_SOCKET_DIR; 0.2's fix copied ZELLIJ_SOCK_DIR at first.
    ['a name zellij never reads', output(['environment', 'ZELLIJ_SOCK_DIR=/tmp/z'])],
    ['one twice', output(['environment', 'TMPDIR=/a', 'TMPDIR=/b'])],
    ['an environment that could not be read', output([])],
    ['broken base64', 'web_pid=4\nweb_config=yes\nweb_environment=ZW52%\n'],
    ['nothing at all', ''],
  ])('refused: %s', (_why, out) => { expect(W.parseWebProcess(out)).toBeNull(); });
  test('base64 as Data(base64Encoded:) reads it', () => {
    expect(base64Decode('aGk=')).toEqual(utf8Encode('hi'));
    expect(base64Decode('')).toEqual(new Uint8Array());
    for (const bad of ['aGk', 'aG=k', 'a\nGk=', 'aGk==', '====']) expect(base64Decode(bad)).toBeNull();
  });
});

describe('zellij commands run in the server environment', () => {
  const p = W.parseWebProcess(output(['environment', `ZELLIJ_SOCKET_DIR=${odd}`, 'XDG_CACHE_HOME=']));
  if (p === null) throw new Error('parse');
  test.each(['/bin/sh', '/bin/dash'])('%s: quoted values, set and unset ones, and other variables left alone', (shell) => {
    const show = 'printf "%s|" "${TMPDIR+set}" "$ZELLIJ_SOCKET_DIR" "${XDG_CACHE_HOME+set}" "$KEEP"';
    const r = spawnSync(shell, ['-c', W.webEnvironment(p) + show], { env: { TMPDIR: '/elsewhere', KEEP: 'kept' }, encoding: 'utf8' });
    expect(r.stdout).toBe(`|${odd}|set|kept|`);
  });
  test('a command for a server that has gone ends with 125, which says so', () => {
    const gone = { ...p, pid: 999_999 };
    const r = spawnSync('/bin/sh', ['-c', `${W.webPrelude(gone)}echo ran`], { encoding: 'utf8' });
    expect([r.status, r.stdout, r.stderr]).toEqual([125, '', `${W.webChangedMessage}\n`]);
    expect(W.webChanged(commandResult({ status: r.status, stderr: r.stderr }))).toBe(true);
    expect(W.webChanged(commandResult({ status: 125, stderr: 'zellij: something else' }))).toBe(false);
    const alive = { ...p, pid: process.pid };
    expect(spawnSync('/bin/sh', ['-c', `${W.webPrelude(alive)}echo ran`], { encoding: 'utf8' }).stdout).toBe('ran\n');
  });
});

describe('the server a profile may use', () => {
  const env = (dir?: string): W.WebProcess => ({ pid: 4, canReuse: true, environment: dir === undefined ? {} : { ZELLIJ_SOCKET_DIR: dir } });
  const std = standardProfile('/h', '/tmp'), dev = devProfile('/h', '/tmp'), t = testProfile('/tmp/zmT.1', 8282);
  test('standard follows any', () => {
    for (const local of [true, false]) expect(W.webProblem(env('/x'), std, local, 8082)).toBeNull();
    expect(W.webProblem(env(), std, false, 8082)).toBeNull();
  });
  test("dev and test, on This Mac: only one in the profile's own socket folder", () => {
    expect(W.webProblem(env(dev.zellijSocketDir ?? ''), dev, true, 8182)).toBeNull();
    expect(W.webProblem(env(t.zellijSocketDir ?? ''), t, true, 8282)).toBeNull();
    expect(W.webProblem(env('/tmp/zm-devx'), dev, true, 8182)).toBe('Port 8182 has another zellij\'s web server (its sockets are in /tmp/zm-devx).');
    expect(W.webProblem(env(), dev, true, 8182)).toBe("Port 8182 has another zellij's web server (its sockets are in zellij's own folder).");
  });
  test("dev and test, on a host: only one in /tmp/<the profile's>-<uid>", () => {
    const n = devDataVersion;
    expect(W.webProblem(env(`/tmp/zm-dev${String(n)}-1000`), dev, false, 8182)).toBeNull();
    // Another dev data version's server (/tmp/zm-dev-1000 is version 0's) is another zellij's too.
    for (const dir of [`/tmp/zm-dev${String(n)}-1000x`, `/tmp/zm-dev${String(n)}`, '/tmp/zm-dev-1000', `/tmp/zm-dev${String(n - 1)}-1000`, `/tmp/zm-dev${String(n + 1)}-1000`, '/tmp/zellij-1000', `/var/tmp/zm-dev${String(n)}-1000`]) {
      expect(W.webProblem(env(dir), dev, false, 8182)).not.toBeNull();
    }
    expect(W.webProblem(env(), dev, false, 8182)).not.toBeNull();
  });
});

// The inspection's macOS half (lsof, ps): its /proc half runs on the Docker hosts (check:hosts).
describe('reading a process', () => {
  const fns = (body: string) => spawnSync('/bin/sh', ['-c', `${W.webInspection}Z=/usr/local/bin/zellij\n${body}`], { encoding: 'utf8' });
  test('the one listening on a port', async () => {
    const s = createServer();
    await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
    try {
      const { port } = s.address() as AddressInfo;
      expect(fns(`web_pid ${String(port)}`).stdout.trim()).toBe(String(process.pid));
    } finally {
      s.close();
    }
  });
  test('its command line, and only the variables that matter, spaces and all', async () => {
    // Not a program macOS protects (/bin/sleep): ps shows no environment for those.
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { env: {
      HOME: '/h', PATH: '/usr/bin:/bin', TMPDIR: '/t m p/', ZELLIJ_SOCKET_DIR: odd, OTHER: 'XDG_DATA_HOME=not this',
    } });
    try {
      await new Promise((r) => setTimeout(r, 200));
      const pid = String(child.pid);
      expect(fns(`web_args ${pid}`).stdout.trim()).toBe(`${process.execPath} -e setTimeout(() => {}, 30000)`);
      const env = fns(`web_environment ${pid} "$(web_args ${pid})"`).stdout.split('\n').filter((l) => l !== '');
      expect(env[0]).toBe('environment');
      expect(env.slice(1).toSorted()).toEqual(['TMPDIR=/t m p/', `ZELLIJ_SOCKET_DIR=${odd}`]);
    } finally {
      child.kill();
    }
  });
  test("one whose environment can't be read gives none", () => {
    expect(fns('web_environment 1 /sbin/launchd').stdout).toBe('');
  });
});
