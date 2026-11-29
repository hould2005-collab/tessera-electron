// Test hosts in Docker (OrbStack on this Mac): Debian (dash, GNU tar) and Alpine (busybox), each
// with sshd and a user who isn't root, logged into with a throwaway key and an ssh config of
// the test's own. Its aliases don't resolve without that config, and the user's ~/.ssh is
// never read. Only containers labelled `tessera-test` are ever stopped or removed.

import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { localEnvironment } from '../../src/core/environment';
import { releaseBase, zellijVersion } from '../../src/core/host-setup';
import type { SSHSetup } from '../../src/core/ssh';

export type HostKind = 'debian' | 'alpine';
const here = import.meta.dirname;
const label = 'tessera-test';
export const image = (k: HostKind): string => `tessera-test-${k}:${zellijVersion}`;
const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

/** zellij's own build for the containers, from its release, checked against `zellij.sha256`. */
export async function ensureZellij(): Promise<string> {
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
  const target = `${arch}-unknown-linux-musl`;
  const want = readFileSync(join(here, 'zellij.sha256'), 'utf8').split('\n')
    .map((l) => l.trim().split(/\s+/)).find((p) => p[1] === target)?.[0];
  if (want === undefined) throw new Error(`no checksum for ${target} in test/hosts/zellij.sha256`);
  const bin = join(here, '.cache/x/zellij');
  const sha = (f: string) => createHash('sha256').update(readFileSync(f)).digest('hex');
  if (existsSync(bin) && sha(bin) === want) return bin;
  const cache = join(here, '.cache');
  mkdirSync(join(cache, 'x'), { recursive: true });
  const archive = join(cache, `zellij-${target}.tar.gz`);
  const res = await fetch(`${releaseBase}/zellij-${target}.tar.gz`);
  if (!res.ok) throw new Error(`zellij download: HTTP ${String(res.status)}`);
  writeFileSync(archive, Buffer.from(await res.arrayBuffer()));
  execFileSync('tar', ['-xzf', archive, '-C', join(cache, 'x'), 'zellij']);
  if (sha(bin) !== want) { rmSync(bin); throw new Error('the zellij download does not match test/hosts/zellij.sha256'); }
  return bin;
}

/** Builds the image (Docker's cache makes it quick when nothing changed). */
export async function ensureImage(kind: HostKind): Promise<void> {
  await ensureZellij();
  execFileSync('docker', ['build', '-q', '-f', join(here, kind, 'Dockerfile'), '-t', image(kind), here], { stdio: ['ignore', 'ignore', 'pipe'] });
}

export interface TestHost {
  kind: HostKind;
  /** The host as the app's entry names it: an alias in `config`. */
  alias: string;
  root: string;
  container: string;
  /** The ssh files the test profile uses for it. */
  isolated: NonNullable<SSHSetup['isolated']>;
  /** For running ssh: the Mac's environment without zellij's and the app's variables. */
  env: Record<string, string>;
  setup(controlPath: string): SSHSetup;
  /** Runs a command in the container as the test user. */
  exec(script: string): { status: number | null; stdout: string; stderr: string };
  /** The same without blocking: for a command that reaches the app in this process (`tessera`). */
  execAsync(script: string): Promise<{ status: number | null; stdout: string; stderr: string }>;
  stop(): void;
}

export interface HostOptions {
  /** sshd's MaxSessions, for the limits test. */
  maxSessions?: number;
  /** sshd refuses TCP forwarding, as some hosts do. */
  noForwarding?: boolean;
  /** Lines added to the alias's block in the ssh config (to check that the app overrides them). */
  sshConfig?: string[];
  /** No zellij installed (the install tests). */
  noZellij?: boolean;
  /** github.com goes nowhere, as on a cluster without internet. */
  offline?: boolean;
}

export async function startHost(kind: HostKind, o: HostOptions = {}): Promise<TestHost> {
  await ensureImage(kind);
  // Under /tmp: the ssh master's socket lives under the test root.
  const root = mkdtempSync('/tmp/zmH.');
  const key = join(root, 'key');
  execFileSync('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-C', 'tessera-test', '-f', key]);
  const name = `tessera-test-${kind}-${String(process.pid)}-${String(Date.now() % 100000)}`;
  docker('run', '-d', '--rm', '--name', name, '--label', label, '-p', '127.0.0.1::22',
    '-e', `ZM_KEY=${readFileSync(`${key}.pub`, 'utf8').trim()}`,
    ...(o.maxSessions === undefined ? [] : ['-e', `ZM_MAX_SESSIONS=${String(o.maxSessions)}`]),
    ...(o.noForwarding === true ? ['-e', 'ZM_NO_FORWARDING=1'] : []),
    ...(o.noZellij === true ? ['-e', 'ZM_NO_ZELLIJ=1'] : []),
    ...(o.offline === true ? ['--add-host', 'github.com:127.0.0.1'] : []), image(kind));
  const port = /:(\d+)\s*$/.exec(docker('port', name, '22/tcp').split('\n')[0] ?? '')?.[1];
  if (port === undefined) throw new Error(`no port for ${name}`);
  const alias = `zm-test-${kind}`;
  const config = join(root, 'config');
  writeFileSync(config, [
    `Host ${alias}`, '  HostName 127.0.0.1', `  Port ${port}`, '  User zm', '  StrictHostKeyChecking accept-new',
    ...(o.sshConfig ?? []).map((l) => `  ${l}`), '',
  ].join('\n'));
  const isolated = { config, knownHosts: join(root, 'known_hosts'), identity: key };
  const env = localEnvironment(process.env, process.env.HOME ?? '/');
  const host: TestHost = {
    kind, alias, root, container: name, isolated, env,
    setup: (controlPath) => ({ target: alias, controlPath, isolated }),
    exec: (script) => {
      const r = spawnSync('docker', ['exec', '-u', 'zm', '-w', '/home/zm', name, 'sh', '-c', script], { encoding: 'utf8' });
      return { status: r.status, stdout: r.stdout, stderr: r.stderr };
    },
    execAsync: (script) => new Promise((resolve, reject) => {
      const p = spawn('docker', ['exec', '-u', 'zm', '-w', '/home/zm', name, 'sh', '-c', script], { stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '', stderr = '';
      p.stdout.setEncoding('utf8').on('data', (d: string) => { stdout += d; });
      p.stderr.setEncoding('utf8').on('data', (d: string) => { stderr += d; });
      p.on('error', reject);
      p.on('close', (status) => { resolve({ status, stdout, stderr }); });
    }),
    stop: () => {
      spawnSync('docker', ['rm', '-f', name], { stdio: 'ignore' });
      rmSync(root, { recursive: true, force: true });
    },
  };
  // sshd takes a moment to listen.
  for (let i = 0; i < 40; i++) {
    const r = spawnSync('ssh', ['-F', config, '-o', `UserKnownHostsFile=${isolated.knownHosts}`, '-o', 'BatchMode=yes',
      '-o', 'IdentitiesOnly=yes', '-i', key, '-o', 'IdentityAgent=none', '-o', 'ConnectTimeout=2', alias, 'true'], { env, stdio: 'ignore' });
    if (r.status === 0) return host;
    await new Promise((x) => setTimeout(x, 250));
  }
  host.stop();
  throw new Error(`${name}: sshd didn't answer`);
}

/** The zellij release as GitHub has it, for the relay folder: its archive and `.sha256sum`. */
export function zellijRelease(): { target: string; archive: string; sum: string } {
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x86_64';
  const target = `${arch}-unknown-linux-musl`;
  const want = readFileSync(join(here, 'zellij.sha256'), 'utf8').split('\n').map((l) => l.trim().split(/\s+/)).find((p) => p[1] === target)?.[0] ?? '';
  return { target, archive: join(here, '.cache', `zellij-${target}.tar.gz`), sum: `${want}  zellij\n` };
}

/** Test containers still there (there should be none after a suite). */
export function leftoverContainers(): string[] {
  const out = docker('ps', '-a', '--filter', `label=${label}`, '--format', '{{.Names}}');
  return out === '' ? [] : out.split('\n');
}
