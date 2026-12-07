// This Mac for the host tests: the test profile under a root of the test's own in /tmp, with a
// temp HOME (zellij's cache, its data and login tokens go with HOME), its own zellij socket
// folder and a free web port. The user's sessions and their web server on 8082 are never
// touched, and `stop` checks that 8082's server is the one that was there before.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer, type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { localEnvironment } from '../../src/core/environment';
import { agentFree } from '../support/agent-free';
import { hostSide, testProfile, type HostSide, type Profile } from '../../src/core/profile';
import { macSocketBudgets } from '../../src/core/socket-paths';

export interface ThisMac {
  root: string;
  /** The temp HOME every command gets. */
  home: string;
  profile: Profile;
  side: HostSide;
  env: Record<string, string>;
  zellij(...args: string[]): { out: string; ok: boolean };
  /** Ends what the test started here, and checks 8082 and the port. Throws if something was left. */
  stop(): void;
}

export async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const { port } = s.address() as AddressInfo;
  await new Promise((r) => s.close(r));
  return port;
}

export const listeners = (port: number): string =>
  spawnSync('lsof', ['-nP', `-iTCP:${String(port)}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' }).stdout.trim();

export async function thisMac(): Promise<ThisMac> {
  const userServer = listeners(8082);
  const root = mkdtempSync('/tmp/zmT.');
  const home = join(root, 'home');
  mkdirSync(home);
  const port = await freePort();
  const profile = testProfile(root, port);
  const over = macSocketBudgets(profile, { home, tmp: '/tmp', uid: process.getuid?.() ?? 501 }).filter((b) => b.room < 0);
  if (over.length > 0) throw new Error(`socket paths too long: ${over.map((b) => b.path).join(', ')}`);
  const env = agentFree({ ...localEnvironment(process.env, home, profile.zellijSocketDir ?? undefined), HOME: home }, root);
  const zellij = (...args: string[]) => {
    const r = spawnSync('zellij', args, { env, encoding: 'utf8', timeout: 20_000, stdio: ['ignore', 'pipe', 'pipe'] });
    return { out: `${r.stdout}${r.stderr}`, ok: r.status === 0 };
  };
  const stop = () => {
    const problems: string[] = [];
    const listed = zellij('list-sessions', '--short', '--no-formatting');
    if (listed.ok) for (const s of listed.out.split('\n').filter((l) => l !== '')) { zellij('kill-session', s); zellij('delete-session', '--force', s); }
    if (existsSync(profile.zellijSocketDir ?? '/nonexistent')) zellij('web', '--stop');
    for (let i = 0; i < 15 && listeners(port) !== ''; i++) spawnSync('sleep', ['0.2']);
    if (listeners(port) !== '') problems.push(`the test web server on ${String(port)} is still running`);
    if (listeners(8082) !== userServer) problems.push(`the web server on 8082 changed (was ${userServer || 'none'}, is ${listeners(8082) || 'none'})`);
    // zellij writes into HOME as it exits (desktop_integration.json): wait for the test's
    // servers to go, then remove the root, and once more in case one wrote after.
    // A process is the test's when its arguments or its environment (HOME) name the root.
    const ours = () => spawnSync('ps', ['-axwwE', '-o', 'pid=,command='], { encoding: 'utf8' }).stdout.split('\n')
      .filter((l) => l.includes(root) && !l.includes('ps -axwwE'));
    for (let i = 0; i < 50 && ours().length > 0; i++) spawnSync('sleep', ['0.2']);
    if (ours().length > 0) problems.push(`processes of the test are still running: ${ours().map((l) => l.trim().split(' ')[0]).join(', ')}`);
    rmSync(root, { recursive: true, force: true });
    spawnSync('sleep', ['0.5']);
    rmSync(root, { recursive: true, force: true });
    if (problems.length > 0) throw new Error(problems.join('; '));
  };
  return { root, home, profile, side: hostSide(profile, 'Tessera test'), env, zellij, stop };
}
