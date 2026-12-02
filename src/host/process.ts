// Running programs on this Mac: ssh, sh, zellij. Every one gets an environment from the caller
// (`localEnvironment` for local commands), so nothing of the app's own leaks into them.
//
// Each runs in a process group of its own, so a timeout ends it and whatever it started: TERM,
// then KILL 2 s later. A command is over when it exits, but its pipes get 2 s more and then are
// closed: a daemon it started (`attach --create-background`, `web --daemonize`) keeps them open.

import { spawn, type ChildProcess, type ChildProcessByStdio } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import { commandResult, sessionWasRefused, type CommandResult } from '../core/command-result';

export interface RunOptions {
  env: Record<string, string>;
  timeoutMs?: number;
  /** Written to its stdin, then closed. Without it stdin is empty. */
  input?: Uint8Array | string;
  /** It is ssh: a 255 is ssh's own failure, and a refused session is told apart. */
  overSSH?: boolean;
  cwd?: string;
}

export const defaultTimeoutMs = 30_000;
const killAfterMs = 2000;
const pipesAfterExitMs = 2000;

/** Ends a process and its group: TERM, then KILL if it is still there 2 s later. */
export function stopGroup(p: ChildProcess): void {
  const pid = p.pid;
  if (pid === undefined || p.exitCode !== null || p.signalCode !== null) return;
  const signal = (s: NodeJS.Signals) => {
    try { process.kill(-pid, s); } catch { try { p.kill(s); } catch { /* gone */ } }
  };
  signal('SIGTERM');
  const t = setTimeout(() => { if (p.exitCode === null && p.signalCode === null) signal('SIGKILL'); }, killAfterMs);
  t.unref();
  p.once('exit', () => { clearTimeout(t); });
}

const ended = new WeakSet<ChildProcess>();

/**
 * Ends a process's whole group, the leader gone or not: an agent's program leaves the commands
 * and servers it ran in it when it crashes. TERM, then KILL 2 s later. Once only.
 */
export function endGroup(p: ChildProcess): void {
  const pid = p.pid;
  if (pid === undefined || ended.has(p)) return;
  ended.add(p);
  const signal = (s: NodeJS.Signals) => { try { process.kill(-pid, s); } catch { /* none left */ } };
  signal('SIGTERM');
  setTimeout(() => { signal('SIGKILL'); }, killAfterMs).unref();
}

/** Runs a program to the end and collects what it wrote. Never throws. */
export function run(file: string, args: readonly string[], o: RunOptions): Promise<CommandResult> {
  return new Promise((resolve) => {
    let child: ChildProcessByStdio<Writable, Readable, Readable>;
    try {
      child = spawn(file, args, { env: o.env, cwd: o.cwd, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      resolve(commandResult({ status: null, couldNotStart: true, stderr: String(e), overSSH: o.overSSH ?? false }));
      return;
    }
    const out: Buffer[] = [], err: Buffer[] = [];
    child.stdout.on('data', (b: Buffer) => out.push(b));
    child.stderr.on('data', (b: Buffer) => err.push(b));
    // A program that exits without reading all its input must not take the app down.
    child.stdin.on('error', () => undefined);
    if (o.input !== undefined) child.stdin.end(o.input);
    else child.stdin.end();

    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; stopGroup(child); }, o.timeoutMs ?? defaultTimeoutMs);
    let done = false;
    const finish = (r: Partial<CommandResult> & { status: number | null }) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      const stdout = Buffer.concat(out), stderr = Buffer.concat(err).toString('utf8');
      const overSSH = o.overSSH ?? false;
      // ssh exits 0 when sshd refuses the session (checked against OpenSSH 10): it never ran.
      const refused = overSSH && sessionWasRefused(stderr);
      resolve(commandResult({
        timedOut, overSSH, stdout: stdout.toString('utf8'), stderr, data: new Uint8Array(stdout),
        ...r, ...(refused ? { status: null, sessionRefused: true } : {}),
      }));
    };
    child.on('error', (e) => { finish({ status: null, couldNotStart: true, stderr: e.message }); });
    child.on('exit', (status, signal) => {
      const result = { status, signal: signal ?? null };
      let closed = 0;
      const pipes = [child.stdout, child.stderr];
      const grace = setTimeout(() => {
        for (const s of pipes) s.destroy();
        finish(result);
      }, pipesAfterExitMs);
      grace.unref();
      const closedOne = () => {
        closed += 1;
        if (closed === pipes.length) { clearTimeout(grace); finish(result); }
      };
      for (const s of pipes) {
        if (s.closed) closedOne();
        else s.once('close', closedOne);
      }
    });
  });
}

/**
 * Starts a program that keeps running (the ssh master, a shell channel, a watch): the caller
 * reads and writes it, and ends it with `stopGroup`.
 */
/** A process with its stdin, stdout and stderr as pipes. */
export type PipedChild = ChildProcessByStdio<Writable, Readable, Readable>;

export function start(file: string, args: readonly string[], env: Record<string, string>): PipedChild {
  const child = spawn(file, args, { env, detached: true, stdio: ['pipe', 'pipe', 'pipe'] });
  child.stdin.on('error', () => undefined);
  return child;
}
