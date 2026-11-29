// `tessera` through the store's own sockets, with the real script and two ssh hosts it can't
// reach (their remembered folders show as offline rows): who may see and name what. The same
// with connected Docker hosts, and a forward over ssh, is test/hosts/isolation.test.ts.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { Store } from '../../src/app/store';
import { prettyJSON, via } from '../../src/core/cli';
import { localEnvironment } from '../../src/core/environment';
import type { HostConfig } from '../../src/core/host-config';
import { binFolder, cliScript, socketFolder } from '../../src/core/host-setup';
import { hostSide, testProfile } from '../../src/core/profile';
import { callerSocket } from '../../src/core/socket-paths';
import { stateText } from '../../src/core/state-file';
import { fakePlatform } from './fakes';

// Under /tmp: a socket path must fit in 104 bytes.
const root = mkdtempSync('/tmp/zmT.');
const ssh = join(root, 'ssh');
mkdirSync(ssh);
writeFileSync(join(ssh, 'config'), 'Host nowhere\n  HostName 127.0.0.1\n  Port 1\n  ConnectTimeout 2\n');
writeFileSync(join(ssh, 'known_hosts'), '');
writeFileSync(join(ssh, 'id'), '');
const isolated = { config: join(ssh, 'config'), knownHosts: join(ssh, 'known_hosts'), identity: join(ssh, 'id') };

const GPU = 'A0B1C2D3-E4F5-4677-8899-AABBCCDDEEFF';
const LAB = '6F1C2D3E-0A1B-4C5D-8E9F-001122334455';
const entry = (id: string, name: string): HostConfig => ({ id, name, kind: 'ssh', target: 'nowhere', tokenName: null, fullAccess: false });
const profile = testProfile(join(root, 'p'), 1);
const side = hostSide(profile, 'Tessera test');
const mac = join(root, 'mac');
const script = join(root, 'tessera');
writeFileSync(script, cliScript(side));

/** A host's home as `tessera` there sees it: its socket, which ssh would forward, links to the app's. */
function hostHome(id: string): string {
  const home = join(root, `home-${via(id)}`);
  mkdirSync(join(home, socketFolder(side)), { recursive: true });
  symlinkSync(callerSocket(profile, mac, id), join(home, socketFolder(side), `${via(id)}.sock`));
  return home;
}

const run = (home: string, args: string[]) => new Promise<{ status: number | null; out: string; err: string }>((resolve, reject) => {
  const p = spawn('/bin/sh', [script, ...args], { cwd: root, env: { HOME: home, PATH: '/usr/bin:/bin' } });
  let out = '', err = '';
  p.stdout.setEncoding('utf8').on('data', (d: string) => { out += d; });
  p.stderr.setEncoding('utf8').on('data', (d: string) => { err += d; });
  p.on('error', reject);
  p.on('close', (status) => { resolve({ status, out, err }); });
  p.stdin.end();
});

/** A request posted straight to a socket, claiming whatever it likes. */
const post = (socket: string, fields: [string, string][]) => new Promise<string>((resolve, reject) => {
  const p = spawn('curl', ['-s', '-H', 'Expect:', '--unix-socket', socket, ...fields.flatMap(([k, v]) => ['--data-urlencode', `${k}=${v}`]), 'http://tessera/run']);
  let out = '';
  p.stdout.setEncoding('utf8').on('data', (d: string) => { out += d; });
  p.on('error', reject);
  p.on('close', () => { resolve(out); });
});

let store: Store;
let gpu: string, lab: string;
beforeAll(async () => {
  mkdirSync(profile.folders.support, { recursive: true });
  writeFileSync(join(profile.folders.support, 'state.json'), stateText({
    hosts: [entry(GPU, 'gpu'), entry(LAB, 'lab')],
    folders: { [GPU]: [{ path: '~/train', lastOpened: null }], [LAB]: [{ path: '~/secret', lastOpened: null }, { path: '/srv/x', lastOpened: null }] },
  }));
  store = await Store.start({ profile, platform: fakePlatform(), env: localEnvironment(process.env, process.env.HOME ?? '/'), isolated, writtenBy: 'Tessera test', home: mac });
  gpu = hostHome(GPU);
  lab = hostHome(LAB);
});
afterAll(async () => {
  await store.shutdown();
  rmSync(root, { recursive: true, force: true });
});

const no = 'Not allowed from gpu. Give it full access in Tessera to reach other hosts.\n';
const log = () => readFileSync(join(profile.folders.logs, 'commands.log'), 'utf8');

describe("This Mac's tessera", () => {
  test('is written at start, though This Mac is no host here', () => {
    const file = join(mac, binFolder(side), 'tessera');
    expect(statSync(file).mode & 0o777).toBe(0o755);
    expect(readFileSync(file, 'utf8')).toBe(`${cliScript(side)}\n`);
  });
  test('sees every host, and says so', async () => {
    const r = await run(mac, ['sessions']);
    expect(r.status).toBe(0);
    expect(r.out).toContain('gpu:~/train');
    expect(r.out).toContain('lab:~/secret');
    expect((await run(mac, ['context'])).out).toMatch(/^host +-\n(.*\n){3}access +all hosts\napp +Tessera test\n$/);
  });
  test("the hosts' sockets are in a folder of their own, 0700, each 0600", () => {
    const s = callerSocket(profile, mac, GPU);
    expect([statSync(join(s, '..')).mode & 0o777, statSync(s).mode & 0o777]).toEqual([0o700, 0o600]);
  });
});

describe("a host's tessera, without full access", () => {
  test('sees only its own host, and says so', async () => {
    const r = await run(gpu, ['sessions']);
    expect([r.status, r.out]).toEqual([0, 'ID           STATUS   AGENTS\ngpu:~/train  offline\n']);
    expect((await run(gpu, ['sessions', '--json'])).out).not.toMatch(/lab|secret|srv/);
    expect((await run(gpu, ['agents'])).status).toBe(0);
    expect((await run(gpu, ['context'])).out).toMatch(/^host +gpu\n(.*\n){3}access +this host\n/);
  });
  test.each([
    ['go', 'lab:~/secret'], ['go', 'thismac:x'], ['go', 'nosuch:x'], ['read', 'lab:~/secret#1'], ['send', 'lab:secret', 'hi'],
    ['quit', 'lab:~/secret'], ['delete', 'lab:~/secret'], ['seen', 'lab:secret'], ['open', 'lab:/etc/hosts'], ['new', 'lab:~/y'],
    ['tab', '--in', 'lab:secret'], ['keys', 'lab:secret', 'Esc'], ['watch', 'lab:secret'], ['wait', 'lab:secret'],
  ])('tessera %s %s … is refused, the same whether or not that host exists', async (...args) => {
    const r = await run(gpu, args);
    expect([r.status, r.out, r.err]).toEqual([1, '', no]);
  });
  test("another host's session isn't found by name or path, and isn't named", async () => {
    for (const t of ['secret', '~/secret', '/srv/x']) {
      const r = await run(gpu, ['go', t]);
      expect(r.status).toBe(1);
      expect(r.err).not.toMatch(/lab|6f1c2d3e/i);
    }
  });
  test('a file or folder is always on its own host', async () => {
    const r = await run(gpu, ['new', '/srv/x']);
    expect([r.status, r.err]).toEqual([1, "gpu isn't connected.\n"]);
  });
  test('posting another via changes nothing, and the log names the caller by its socket', async () => {
    const out = await post(callerSocket(profile, mac, GPU), [['via', 'mac'], ['arg', 'sessions'], ['arg', '--json']]);
    expect(out).not.toMatch(/lab|secret/);
    expect(out).toContain('gpu:~/train');
    await store.flushed();
    await new Promise((r) => setTimeout(r, 100));
    expect(log()).toContain(`gpu (posted via ${prettyJSON('mac')}): tessera sessions --json → 200\n`);
  });
});

describe('full access, and a removed host', () => {
  test('full access lifts the scope', async () => {
    await store.dispatch({ kind: 'setFullAccess', host: GPU, on: true });
    const r = await run(gpu, ['sessions']);
    expect(r.out).toContain('lab:~/secret');
    expect((await run(gpu, ['context'])).out).toMatch(/access +all hosts\n/);
    await store.dispatch({ kind: 'setFullAccess', host: GPU, on: false });
    expect((await run(gpu, ['sessions'])).out).not.toContain('lab');
  });
  test("a removed host's socket is gone, and the others work on", async () => {
    await store.removeHost(LAB);
    expect(() => statSync(callerSocket(profile, mac, LAB))).toThrow();
    const r = await run(lab, ['sessions']);
    expect([r.status, r.err]).toEqual([3, "tessera: can't reach Tessera. It needs to be running on the Mac and connected to this host.\n"]);
    expect((await run(gpu, ['sessions'])).status).toBe(0);
  });
});
