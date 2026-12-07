// The agent CLIs installed on this Mac, for `npm run check:agents` (test/agents), which checks
// the real programs against what the everyday tests' stand-ins do. Each is found past any
// stand-in a test puts on PATH, and run only in a HOME of its own under /tmp/zmT.*, never the
// user's ~/.codex, ~/.claude or ~/.gemini.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, openSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join, resolve } from 'node:path';

export type AgentName = 'codex' | 'agy' | 'claude';

export interface Installed {
  name: AgentName;
  /** The program, its links resolved; null when it isn't installed. */
  path: string | null;
  /** Where it was found, as the user would name it. */
  found: string | null;
  /** What `--version` said, the number alone ("0.173.0"); null when it didn't say. */
  version: string | null;
  /** Left out by `TESSERA_CHECK_<NAME>=none`. */
  left?: boolean;
}

const repo = resolve(import.meta.dirname, '../..');
const realHome = userInfo().homedir;

/** An executable file, not a folder or a link to nothing. */
function runnable(path: string): boolean {
  try {
    return statSync(path).isFile() && spawnSync('test', ['-x', path]).status === 0;
  } catch {
    return false;
  }
}

/**
 * A folder of the PATH that is a test's, where a stand-in would be: in this repository, or in a
 * temporary folder (a test's HOME).
 */
function testFolder(dir: string): boolean {
  const tmps = ['/tmp/', '/private/tmp/', `${realpathSync(tmpdir())}/`, '/var/folders/', '/private/var/folders/'];
  return dir.startsWith(`${repo}/`) || tmps.some((t) => dir.startsWith(t));
}

/**
 * The Claude desktop app's own folders: the Claude Code it keeps for itself there isn't the CLI
 * a user runs, and is found only if `TESSERA_CHECK_CLAUDE` names it.
 */
function desktopFolder(dir: string): boolean {
  return dir.startsWith(join(realHome, 'Library/Application Support/Claude/'));
}

/**
 * Where to look, in order: `TESSERA_CHECK_<NAME>` (a path), the PATH without a test's folders
 * or the Claude app's, then the folders installers use, under the user's own home.
 */
function candidates(name: AgentName): string[] {
  const own = process.env[`TESSERA_CHECK_${name.toUpperCase()}`];
  const onPath = (process.env.PATH ?? '').split(':').filter((d) => d.startsWith('/') && !testFolder(d) && !desktopFolder(d)).map((d) => join(d, name));
  const usual = ['.local/bin', '.npm-global/bin', '.bun/bin', '.volta/bin', '.claude/local'].map((d) => join(realHome, d, name));
  const system = ['/opt/homebrew/bin', '/usr/local/bin'].map((d) => join(d, name));
  const apps = name === 'codex' ? ['/Applications/Codex.app/Contents/Resources/codex'] : [];
  return [...(own === undefined || own === '' ? [] : [own]), ...onPath, ...usual, ...system, ...apps];
}

/** The number in what `--version` printed: "codex-cli 0.173.0", "1.5.25", "2.1.335 (Claude Code)". */
export function versionIn(output: string): string | null {
  return /\b(\d+\.\d+\.\d+(?:[-+][\w.]+)?)\b/.exec(output)?.[1] ?? null;
}

/** Finds `name` and asks its version, in a HOME of its own (`--version` writes nothing of the user's). */
export function installed(name: AgentName): Installed {
  if (process.env[`TESSERA_CHECK_${name.toUpperCase()}`] === 'none') return { name, path: null, found: null, version: null, left: true };
  const found = candidates(name).find(runnable) ?? null;
  if (found === null) return { name, path: null, found: null, version: null };
  const path = realpathSync(found);
  const home = mkdtempSync('/tmp/zmT.');
  try {
    const r = spawnSync(path, ['--version'], {
      encoding: 'utf8', timeout: 30_000, cwd: home,
      env: { HOME: home, PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8', CLAUDE_CONFIG_DIR: join(home, '.claude'), DISABLE_AUTOUPDATER: '1' },
    });
    return { name, path, found: found.replace(realHome, '~'), version: versionIn(`${r.stdout}${r.stderr}`) };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

/** How a describe names the program: "Codex 0.173.0 (~/.local/bin/codex)", or that it isn't here. */
export function named(i: Installed, title: string): string {
  if (i.left === true) return `${title}: left out (TESSERA_CHECK_${i.name.toUpperCase()}=none), so not checked`;
  return i.path === null ? `${title}: not installed on this Mac, so not checked` : `${title} ${i.version ?? '(no version said)'} (${i.found ?? i.path})`;
}

/**
 * A folder of the test's HOME with `name` linked to the real program, to put first on PATH: past
 * any stand-in, and named as the user would run it (zellij and hold know an agent by its name).
 */
export function realBin(home: string, i: Installed): string {
  const bin = join(home, 'agents-bin');
  mkdirSync(bin, { recursive: true });
  if (i.path !== null && !existsSync(join(bin, i.name))) symlinkSync(i.path, join(bin, i.name));
  return bin;
}

/** A process of the test's: its arguments or its environment (HOME) name the root. */
export interface Left { pid: number; command: string }

/** The processes of the test's root that are running, named by pid and command only (the environment may carry secrets). */
export function running(root: string): Left[] {
  const lines = spawnSync('ps', ['-axwwE', '-o', 'pid=,command='], { encoding: 'utf8' }).stdout.split('\n')
    .filter((l) => l.includes(root) && !l.includes('ps -axwwE'));
  return lines.flatMap((l) => {
    const pid = Number(l.trim().split(/\s+/)[0]);
    if (!Number.isInteger(pid) || pid === process.pid) return [];
    const command = spawnSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim();
    return command === '' ? [] : [{ pid, command: command.replaceAll(`/private${root}`, '<root>').replaceAll(root, '<root>') }];
  });
}

/** The environment `pid` was started with, as `NAME=value` words (a value with a space is split). */
export function environmentOf(pid: number): string[] {
  const ps = (...o: string[]) => spawnSync('ps', [...o, '-o', 'command=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trimEnd();
  const all = ps('-wwE'), command = ps('-ww');
  return command !== '' && all.startsWith(command) ? all.slice(command.length).trim().split(/\s+/) : [];
}

/**
 * The programs named `name` started in `home` (by their HOME), leaving out those another of them
 * started: what a test ran, with the environment it gave them.
 */
export function startedIn(home: string, name: string): { pid: number; env: string[] }[] {
  const all = spawnSync('ps', ['-axww', '-o', 'pid=,ppid=,command='], { encoding: 'utf8' }).stdout.split('\n').flatMap((l) => {
    const [pid, ppid, program] = l.trim().split(/\s+/);
    return program !== undefined && (program === name || program.endsWith(`/${name}`)) ? [{ pid: Number(pid), ppid: Number(ppid) }] : [];
  }).map((p) => ({ ...p, env: environmentOf(p.pid) })).filter((p) => p.env.includes(`HOME=${home}`));
  return all.filter((p) => !all.some((q) => q.pid === p.ppid)).map(({ pid, env }) => ({ pid, env }));
}

/** What is still running of the root once `ms` have passed for it to end by itself. */
export async function leftAfter(root: string, ms: number): Promise<Left[]> {
  for (let waited = 0; waited < ms && running(root).length > 0; waited += 250) await pause(250);
  return running(root);
}

/** Ends what the test left running (TERM, then KILL), so the harness's own check can pass. */
export async function endAll(root: string): Promise<void> {
  for (const p of running(root)) spawnSync('kill', ['-TERM', String(p.pid)]);
  await leftAfter(root, 3000);
  for (const p of running(root)) spawnSync('kill', ['-KILL', String(p.pid)]);
  await leftAfter(root, 2000);
}

/**
 * What Codex 0.173 starts on its own and leaves running after the TUI that started it: its
 * app-server daemon, and the `git fetch` of its plugins (which ends by itself).
 */
export const codexOwn = (l: Left): boolean => l.command.includes('/.codex/packages/app-server-daemon/')
  || l.command.includes('/.codex/.tmp/plugins-clone-') || l.command.includes('github.com/openai/plugins.git');

/**
 * `env` without what would point a program at the user's own folders, keys or accounts
 * (CODEX_HOME, CLAUDE_CONFIG_DIR, ANTHROPIC_API_KEY, …), with `bin` first on PATH.
 */
export function agentEnv(env: Readonly<Record<string, string>>, bin: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (!/^(CODEX_|CLAUDE|ANTHROPIC_|GEMINI_|GOOGLE_|OPENAI_|ANTIGRAVITY)/.test(k)) out[k] = v;
  out.PATH = `${bin}:${env.PATH ?? '/usr/bin:/bin'}`;
  return out;
}

/** hold's binary for this Mac, as `scripts/hold.sh` builds it. */
export function holdBinary(): string {
  const p = join(repo, `out/hold/hold-darwin-${process.arch === 'arm64' ? 'arm64' : 'amd64'}`);
  if (!existsSync(p)) throw new Error(`${p} isn't there: run scripts/hold.sh first`);
  return p;
}

/** A HOME's `.zshrc`: a known prompt, and the real programs first on PATH, as a user's rc file would put them. */
export function writeZshrc(home: string, bin: string): void {
  writeFileSync(join(home, '.zshrc'), `export PATH=${JSON.stringify(bin)}:"$PATH"\nPS1='zm$ '\nunsetopt PROMPT_SP\n`);
}

/** A stand-in model server (test/support/fake-responses.mjs or fake-messages.mjs), and its port. */
export async function standIn(script: string, log: string, env: Record<string, string> = {}): Promise<{ port: number; stop: () => void }> {
  const child = spawn(process.execPath, [join(repo, 'test/support', script)], { stdio: ['ignore', 'pipe', openSync(log, 'a')], env: { ...process.env, ...env } });
  const out = child.stdout;
  if (out === null) throw new Error('no stdout');
  const port = await new Promise<number>((ok, fail) => {
    const t = setTimeout(() => { fail(new Error(`${script} didn't start`)); }, 10_000);
    out.on('data', (d: Buffer) => {
      const m = /listening (\d+)/.exec(d.toString());
      if (m !== null) { clearTimeout(t); ok(Number(m[1])); }
    });
  });
  return { port, stop: () => child.kill() };
}

/** Codex's config in a test HOME: the stand-in model, no sign-in, the keychain never read, and `folder` trusted. */
export function codexConfig(home: string, port: number, folder: string, more = ''): void {
  mkdirSync(join(home, '.codex'), { recursive: true });
  writeFileSync(join(home, '.codex/config.toml'), `model = "stand-in"
model_provider = "standin"
cli_auth_credentials_store = "file"
${more}
[model_providers.standin]
name = "Stand-in"
base_url = "http://127.0.0.1:${String(port)}/v1"
wire_api = "responses"
requires_openai_auth = false

[projects.${JSON.stringify(realpathSync(folder))}]
trust_level = "trusted"
`);
}

export const repository = repo;

export const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Waits until `ok()`, or fails saying what it waited for. */
export async function until(what: string, ok: () => boolean, ms = 30_000): Promise<void> {
  for (let waited = 0; !ok(); waited += 250) {
    if (waited >= ms) throw new Error(`timed out waiting for ${what}`);
    await pause(250);
  }
}
