// The dev profile's zellij in a home of its own (`Profile.zellijHome`), and what an older dev
// data version left here ended as This Mac connects (dev-spaces.ts). It runs in the test
// profile with zellijHome switched on, under the test's root and HOME (harness.ts): version 0's
// folder and socket folder are made there, never the user's.
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { hostSide, devProfile, type Profile } from '../../src/core/profile';
import { configFile, zellijHomeFolder, zellijWrapper } from '../../src/core/host-setup';
import { nameForDisplayPath } from '../../src/core/session-name';
import { builtHold, hostKit, isState, type Kit } from '../support/host-kit';
import { freePort, listeners, thisMac, type ThisMac } from './harness';

let mac: ThisMac, k: Kit, profile: Profile, wrapper: string;
let oldFolder: string, oldSockets: string, oldPort: number, oldHoldServer: number;

const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
const waitFor = async (f: () => boolean, ms = 15_000): Promise<boolean> => {
  for (const end = Date.now() + ms; !f() && Date.now() < end;) await new Promise((r) => setTimeout(r, 100));
  return f();
};

beforeAll(async () => {
  mac = await thisMac();
  // Version 0 (from before versions, with no zellij home): a hold session, a zellij session,
  // and its web server, as it would have left them.
  const old = devProfile('', mac.root, 0);
  oldFolder = join(mac.home, old.hostFolder);
  oldSockets = old.zellijSocketDir ?? '';
  mkdirSync(join(oldFolder, 'bin'), { recursive: true });
  mkdirSync(oldSockets, { recursive: true });
  const hold = join(oldFolder, 'bin/hold');
  copyFileSync(join(builtHold().binaries, `hold-darwin-${process.arch === 'arm64' ? 'arm64' : 'amd64'}`), hold);
  chmodSync(hold, 0o755);
  expect(spawnSync(hold, ['new', '-d', join(oldFolder, 'hold'), '-n', 'old', '-x', '80', '-y', '24', '--', '/bin/sleep', '600'], { env: mac.env }).status).toBe(0);
  const listed = JSON.parse(spawnSync(hold, ['list', '-d', join(oldFolder, 'hold')], { env: mac.env, encoding: 'utf8' }).stdout) as { pid: number };
  oldHoldServer = listed.pid;
  oldPort = await freePort();
  writeFileSync(join(oldFolder, 'config.kdl'), `web_server_port ${String(oldPort)}\n`);
  const env = { ...mac.env, ZELLIJ_SOCKET_DIR: oldSockets };
  expect(spawnSync('zellij', ['attach', '--create-background', 'old-session'], { env }).status).toBe(0);
  spawnSync('zellij', ['--config', join(oldFolder, 'config.kdl'), 'web', '--daemonize'], { env, stdio: 'ignore' });
  expect(await waitFor(() => listeners(oldPort) !== '')).toBe(true);

  profile = { ...mac.profile, zellijHome: true };
  wrapper = join(mac.home, zellijWrapper(hostSide(profile, 'x')));
  k = hostKit({ kind: 'local', profile, env: mac.env, pollMs: 250, olderDev: { current: 1, keep: [], tmp: mac.root } });
});

afterAll(async () => {
  await k.host.stop();
  spawnSync(wrapper, ['kill-all-sessions', '--yes'], { env: mac.env });
  spawnSync(wrapper, ['--config', join(mac.home, configFile(hostSide(profile, 'x'))), 'web', '--stop'], { env: mac.env });
  mac.stop();
});

test('connecting first ends what an older dev version left here, and removes its folders', async () => {
  k.host.connect();
  await k.until(() => isState(k.host, 'ready'), 60_000);
  expect(k.rec.states.map((s) => (s.kind === 'connecting' ? s.step : s.kind))).toEqual(
    ['Starting', 'Looking for zellij', 'Ending what older dev versions left', 'Starting the zellij web server', 'Signing in', 'ready']);
  expect(k.rec.log).toContain('This Mac: ended and removed what dev data versions 0 left');
  expect([existsSync(oldFolder), existsSync(oldSockets), listeners(oldPort)]).toEqual([false, false, '']);
  expect(await waitFor(() => !alive(oldHoldServer), 5000)).toBe(true);
});

test('zellij runs through bin/zellij, and its login tokens are in its own home', () => {
  expect(k.host.zellijPath).toBe(wrapper);
  const tokens = (z: string) => spawnSync(z, ['web', '--list-tokens'], { env: mac.env, encoding: 'utf8' }).stdout;
  expect(tokens(wrapper)).toContain(`${k.host.config.tokenName ?? 'none'}: created`);
  expect(tokens('zellij')).not.toContain(': created');
});

test("a session's shells get the real home, and zellij keeps the session in its own", async () => {
  // zellij's index of a socket folder's sessions, in the cache folder of the HOME it runs with.
  const indexes = (home: string) => {
    const cache = join(home, 'Library/Caches/org.Zellij-Contributors.Zellij/contract_version_1');
    return existsSync(cache) ? readdirSync(cache).filter((f) => /^session_index-.*\.sqlite$/.test(f)) : [];
  };
  const usersBefore = indexes(mac.home);
  mkdirSync(join(mac.home, 'proj'));
  expect(await k.host.startSession('~/proj')).toBeNull();
  const name = nameForDisplayPath('~/proj');
  expect(k.host.status(name)).toBe('running');
  // An action sent the moment a session is created is dropped.
  await new Promise((r) => setTimeout(r, 1500));
  const shell = join(mac.root, 'shell-home'), command = join(mac.root, 'command-home');
  // No client is attached, so no pane has focus: the shell is named, as the app does.
  spawnSync(wrapper, ['--session', name, 'action', 'write-chars', '--pane-id', 'terminal_0', `printf %s "$HOME" > '${shell}'\r`], { env: mac.env });
  expect(await waitFor(() => existsSync(shell))).toBe(true);
  spawnSync(wrapper, ['--session', name, 'run', '--', '/bin/sh', '-c', `printf %s "$HOME" > '${command}'`], { env: mac.env });
  expect(await waitFor(() => existsSync(command))).toBe(true);
  // A command pane is started by zellij's server, in its home; the app opens none (its panes
  // are shells, and agents are typed into them).
  const own = join(mac.home, zellijHomeFolder(hostSide(profile, 'x')));
  expect([readFileSync(shell, 'utf8'), readFileSync(command, 'utf8')]).toEqual([mac.home, own]);

  expect(indexes(own)).toHaveLength(1);
  expect(indexes(mac.home)).toEqual(usersBefore);
});
