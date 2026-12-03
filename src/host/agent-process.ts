// An agent's program on a host (`codex app-server`, `agy acp`) as a process: the launch
// script's marker, the JSON-RPC connection on its stdio, the hello, and why it ended. Each
// agent's client (codex-client.ts, acp-client.ts) speaks its own protocol over it.

import { agentMissing, agentMissingMessage, agentPrograms, agentReady } from '../core/agent-launch';
import { lastWords } from '../core/agent-link';
import type { Result } from '../core/cli';
import type { AgentKind } from '../core/conversation';
import { JsonRpcConnection, rpcCodes } from './json-rpc';
import { endGroup, type PipedChild } from './process';

export interface ProcessDeps {
  /** Where it runs, as the user names it ("This Mac", a host's name), for messages. */
  place: string;
  log: (line: string) => void;
  /** How long it may take to start and say hello; tests give less. */
  startMs?: number;
}

/** How long a request may wait for its answer; a turn's own work isn't one. */
export const answerMs = 60_000;
const startMs = 60_000;
/**
 * How long, after its output ends or it exits, the rest may take: the exit says why it ended,
 * and the output may still hold the last of what it said. Something it started may keep the
 * output open after it has gone.
 */
const endMs = 2000;
/** How recent a line on stderr must be to count as why it ended. */
const lastWordsMs = 5000;

interface Exit { code: number | null; signal: NodeJS.Signals | null }

export class AgentProcess {
  /** The process went, with why. */
  onClose: (why: string) => void = () => undefined;

  readonly rpc: JsonRpcConnection;
  /** The program the launch script started. */
  path = '';
  /** The program's name, as it is typed: "codex", "agy". */
  readonly command: string;

  private stderr = '';
  private stderrAt = 0;
  private words: string | null = null;
  private exit: Exit | null = null;
  /** The launch script found no program. */
  private missing = false;
  private endTimer: NodeJS.Timeout | null = null;

  constructor(private readonly child: PipedChild, private readonly kind: AgentKind, private readonly deps: ProcessDeps) {
    const command = agentPrograms[kind].command;
    this.command = command;
    this.rpc = new JsonRpcConnection(child.stdout, child.stdin, { marker: agentReady, ownerCloses: true, log: (l) => { this.logged(l); } });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (t: string) => { this.stderr = (this.stderr + t).slice(-4000); this.stderrAt = Date.now(); });
    // The output ending, the exit and the last of stderr come in no set order; 'close' comes
    // after all of them, so the connection ends there, with the exit's reason.
    this.rpc.onEnding = () => { this.ending(); };
    child.once('exit', (code, signal) => { this.exit = { code, signal }; this.ending(); });
    child.once('close', () => { this.end(); });
    child.on('error', (e) => { this.rpc.close(child.pid === undefined ? `${command} couldn't start: ${e.message}` : `${command} failed: ${e.message}`); });
    this.rpc.onClose = (why) => {
      if (this.endTimer !== null) clearTimeout(this.endTimer);
      // Whatever ended the connection, the process goes with it (with what it started), and
      // its ssh session.
      endGroup(this.child);
      this.onClose(why);
    };
  }

  /**
   * Waits for the launch script to start the program, then sends `initialize`: its answer, or
   * the reason when the program isn't there, doesn't answer, or exits. A failure ends it.
   */
  async hello(params: unknown): Promise<Result<unknown>> {
    const ms = this.deps.startMs ?? startMs;
    const timer = setTimeout(() => { this.rpc.close(`${this.command} didn't start in ${String(ms / 1000)} s`); }, ms);
    try {
      if (!await this.rpc.ready) return { ok: false, message: this.rpc.why ?? `${this.command} didn’t start` };
      this.path = this.rpc.readyText;
      const hello = await this.rpc.request('initialize', params, answerMs);
      if (hello.ok) return { ok: true, value: hello.result };
      this.close();
      // Ended meanwhile: its own reason says more than that it didn't answer.
      const went = hello.error.code === rpcCodes.connectionClosed;
      return { ok: false, message: went ? hello.error.message : `${this.command} didn't answer: ${hello.error.message}` };
    } finally {
      clearTimeout(timer);
    }
  }

  /** The last lines it wrote on stderr as it exited (`lastWords`), when it did: null till then. */
  get lastWords(): string | null { return this.words; }

  /** Ends the process. */
  close(): void {
    this.rpc.close('closed');
  }

  /** What came before the marker (a login shell's), and what the connection had to say. */
  private logged(line: string): void {
    if (line === agentMissing) this.missing = true;
    else this.deps.log(`${this.command} on ${this.deps.place}: ${line}`);
  }

  /** Its output ended or it exited: the rest gets a little while to arrive. */
  private ending(): void {
    if (this.rpc.closed || this.endTimer !== null) return;
    this.endTimer = setTimeout(() => { this.end(); }, endMs);
    this.endTimer.unref();
  }

  private end(): void {
    this.rpc.close(this.exit === null ? `${this.command} closed its output` : this.exitWhy(this.exit));
  }

  /** Why it ended: that the program isn't there, else its exit and the last line it wrote on stderr. */
  private exitWhy(e: Exit): string {
    if (this.missing) return agentMissingMessage(this.kind, this.deps.place);
    // Only what it said as it went: a line from long before says nothing of why.
    const recent = Date.now() - this.stderrAt < lastWordsMs;
    this.words = recent ? lastWords(this.stderr) : null;
    const last = recent ? this.stderr.trim().split('\n').at(-1) ?? '' : '';
    const how = e.signal !== null ? `was ended (${e.signal})` : `exited${e.code === null ? '' : ` with ${String(e.code)}`}`;
    return last === '' ? `${this.command} ${how}` : `${this.command} ${how}: ${last}`;
  }
}
