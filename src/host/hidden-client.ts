// A zellij client nobody sees: `zellij attach` (or `ssh -tt host … attach`) in a pty of its own,
// at a given size. zellij carries out some actions (a new tab, the share plugin) only for a
// session with a client attached, so the app attaches one for a moment when none is.
//
// Nothing is ever written to it, so no key can reach the session through it. What it draws is
// read and thrown away, so it never blocks on a full terminal.

import { spawn, type IPty } from 'node-pty';

export class HiddenClient {
  private exited = false;

  private constructor(private readonly pty: IPty) {
    pty.onData(() => undefined);
    pty.onExit(() => { this.exited = true; });
  }

  /** null when it couldn't be started. */
  static start(file: string, args: readonly string[], o: { cols: number; rows: number; env: Record<string, string> }): HiddenClient | null {
    try {
      return new HiddenClient(spawn(file, [...args], {
        name: 'xterm-256color', cols: Math.max(o.cols, 40), rows: Math.max(o.rows, 10),
        env: { ...o.env, TERM: 'xterm-256color' }, cwd: o.env.HOME,
      }));
    } catch {
      return null;
    }
  }

  get running(): boolean { return !this.exited; }

  /** Detaches: the client hangs up, and the session keeps running. */
  stop(): void {
    if (this.exited) return;
    try { this.pty.kill(); } catch { /* gone */ }
  }
}
