// One ssh connection per host (`ssh -M -N`), which everything else on that host goes through:
// the shell channels, direct runs, transfers, watches, the hidden client, the tunnel to zellij's
// web server and the forward `tessera` uses.

import { spawn, type ChildProcess } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import type { CommandResult } from '../core/command-result';
import { explainSSHFailure, sshArgs, type SSHRun, type SSHSetup } from '../core/ssh';
import { run, stopGroup } from './process';

export const sshPath = '/usr/bin/ssh';
const logLimit = 4000;

export class SSHMaster {
  private child: ChildProcess | null = null;
  private stopping = false;
  /** It answered `-O check`: only then is its exit a dropped connection. */
  private up = false;
  private text = '';
  /** How much the master has written in all, so a caller can read what came after a mark. */
  private written = 0;
  private readonly exitListeners: ((log: string) => void)[] = [];

  constructor(private readonly setup: SSHSetup, private readonly env: Record<string, string>) {}

  get running(): boolean { return this.child !== null && this.child.exitCode === null && this.child.signalCode === null; }
  /** The last of what the master wrote on stderr. */
  get log(): string { return this.text; }
  /** A mark in the log: `logSince(mark)` is what came after it. */
  get mark(): number { return this.written; }
  logSince(mark: number): string {
    const n = this.written - mark;
    return n <= 0 ? '' : this.text.slice(-Math.min(n, this.text.length));
  }

  /** Hears the master exit, once it was up, when nobody stopped it: the connection dropped. */
  onExit(f: (log: string) => void): void { this.exitListeners.push(f); }

  /** Runs ssh for something on this master: `-O` controls, scripts. */
  ssh(r: SSHRun, o: { timeoutMs?: number; input?: Uint8Array | string } = {}): Promise<CommandResult> {
    return run(sshPath, sshArgs(this.setup, r), { env: this.env, overSSH: true, ...o });
  }

  /** Starts the master. Returns what went wrong, or null once it answers `-O check`. */
  async start(): Promise<string | null> {
    await this.stop();
    const path = this.setup.controlPath;
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    rmSync(path, { force: true });
    this.stopping = false;
    this.up = false;
    this.text = '';
    let child: ChildProcess;
    try {
      child = spawn(sshPath, sshArgs(this.setup, { kind: 'master' }), { env: this.env, detached: true, stdio: ['ignore', 'ignore', 'pipe'] });
    } catch (e) {
      return `Could not start ssh: ${String(e)}`;
    }
    this.child = child;
    child.stderr?.on('data', (b: Buffer) => {
      const s = b.toString('utf8');
      this.written += s.length;
      this.text = (this.text + s).slice(-logLimit);
    });
    child.on('error', () => undefined);
    child.on('exit', () => {
      if (this.child !== child) return;
      this.child = null;
      // A master that never came up is `start`'s failure to explain, not a dropped connection.
      if (this.stopping || !this.up) return;
      for (const f of this.exitListeners) f(this.text);
    });
    for (let i = 0; i < 80 && this.running && this.child === child; i++) {
      const check = await this.ssh({ kind: 'control', op: 'check' }, { timeoutMs: 3000 });
      if (check.status === 0) { this.up = true; return null; }
      await new Promise((r) => setTimeout(r, 250));
    }
    this.stopping = true;
    stopGroup(child);
    await new Promise((r) => setTimeout(r, 200));
    return explainSSHFailure(this.text, this.setup.target);
  }

  /** Whether the master still answers. */
  async check(): Promise<boolean> {
    if (!this.running) return false;
    return (await this.ssh({ kind: 'control', op: 'check' }, { timeoutMs: 3000 })).status === 0;
  }

  async stop(): Promise<void> {
    const child = this.child;
    this.stopping = true;
    if (child && this.running) {
      await this.ssh({ kind: 'control', op: 'exit' }, { timeoutMs: 3000 });
      if (child.exitCode === null && child.signalCode === null) stopGroup(child);
    }
    this.child = null;
    rmSync(this.setup.controlPath, { force: true });
  }
}
