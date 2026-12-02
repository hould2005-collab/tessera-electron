// One `codex app-server` on a host (or This Mac), carrying every Codex tab there: threads are
// started or resumed on it, turns sent, approvals answered. Its notifications become each
// thread's conversation events (src/core/codex-events.ts).
//
// It doesn't reconnect by itself: when the process goes, `onClose` says so, and the owner
// starts another and resumes the threads it had (step 3 of M5).

import { randomBytes } from 'node:crypto';
import { agentMissing, agentMissingMessage, agentReady, codexVersionOf } from '../core/agent-launch';
import type { Result } from '../core/cli';
import { codexInitialize, codexInput, codexNotification, codexRequest, codexTurns, requestKey, unansweredNote } from '../core/codex-events';
import type { Conversation, ConversationEvent, Turn } from '../core/conversation';
import { asObject, asString } from '../core/json';
import { JsonRpcConnection, rpcCodes, type RpcAnswer } from './json-rpc';
import { endGroup, type PipedChild } from './process';

export interface CodexDeps {
  /** The app's version, for `initialize`. */
  appVersion: string;
  /** Where it runs, as the user names it ("This Mac", a host's name), for messages. */
  place: string;
  /** The thread's conversation as the app has it, for what a request refers to. */
  conversation: (threadId: string) => Conversation | null;
  log: (line: string) => void;
  /** How long it may take to start and say hello; tests give less. */
  startMs?: number;
}

/** How long a request may wait for its answer; a turn's own work isn't one. */
const answerMs = 60_000;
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

const failed = (a: RpcAnswer): string => (a.ok ? '' : a.error.message);

/** A prompt sent: its turn, or why not, and whether Codex itself refused it. */
export type SendResult = { ok: true; value: string } | { ok: false; message: string; refused: boolean };

export class CodexClient {
  /** Events for one thread. */
  onEvents: (threadId: string, events: ConversationEvent[]) => void = () => undefined;
  /** The process went, with why. */
  onClose: (why: string) => void = () => undefined;

  /** The version app-server reported, when it did. */
  version: string | null = null;
  /** The `codex` it started. */
  path = '';

  private readonly rpc: JsonRpcConnection;
  /** This connection's, in each request's key: app-server numbers requests from 0 each time it starts. */
  private readonly scope = randomBytes(3).toString('hex');
  /** Requests waiting on the user, by their key: the raw id, and the turn that asked. */
  private readonly asked = new Map<string, { id: string | number; turnId: string }>();
  private stderr = '';
  private stderrAt = 0;
  private exit: Exit | null = null;
  /** The launch script found no codex. */
  private missing = false;
  private endTimer: NodeJS.Timeout | null = null;

  private constructor(private readonly child: PipedChild, private readonly deps: CodexDeps) {
    this.rpc = new JsonRpcConnection(child.stdout, child.stdin, { marker: agentReady, ownerCloses: true, log: (l) => { this.logged(l); } });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (t: string) => { this.stderr = (this.stderr + t).slice(-4000); this.stderrAt = Date.now(); });
    // The output ending, the exit and the last of stderr come in no set order; 'close' comes
    // after all of them, so the connection ends there, with the exit's reason.
    this.rpc.onEnding = () => { this.ending(); };
    child.once('exit', (code, signal) => { this.exit = { code, signal }; this.ending(); });
    child.once('close', () => { this.end(); });
    child.on('error', (e) => { this.rpc.close(child.pid === undefined ? `codex couldn't start: ${e.message}` : `codex failed: ${e.message}`); });
    this.rpc.onClose = (why) => {
      if (this.endTimer !== null) clearTimeout(this.endTimer);
      this.asked.clear();
      // Whatever ended the connection, the process goes with it (with what it started), and
      // its ssh session.
      endGroup(this.child);
      this.onClose(why);
    };
    this.rpc.onNotification = (method, params) => { this.notified(method, params); };
    this.rpc.onRequest = (id, method, params) => { this.requested(id, method, params); };
  }

  /**
   * Starts it on `child` (the launch script, `agentLaunch`) and says hello. Fails with the
   * reason when codex isn't there, doesn't answer, or exits.
   */
  static async connect(child: PipedChild, deps: CodexDeps): Promise<Result<CodexClient>> {
    const c = new CodexClient(child, deps);
    const ms = deps.startMs ?? startMs;
    const timer = setTimeout(() => { c.rpc.close(`codex didn't start in ${String(ms / 1000)} s`); }, ms);
    try {
      if (!await c.rpc.ready) return { ok: false, message: c.rpc.why ?? 'codex didn’t start' };
      c.path = c.rpc.readyText;
      const hello = await c.rpc.request('initialize', codexInitialize(deps.appVersion), answerMs);
      if (!hello.ok) {
        c.close();
        // Ended meanwhile: its own reason says more than that it didn't answer.
        const went = hello.error.code === rpcCodes.connectionClosed;
        return { ok: false, message: went ? hello.error.message : `codex didn't answer: ${hello.error.message}` };
      }
      c.version = codexVersionOf(asString(asObject(hello.result)?.userAgent) ?? '');
      c.rpc.notify('initialized');
      return { ok: true, value: c };
    } finally {
      clearTimeout(timer);
    }
  }

  get closed(): boolean { return this.rpc.closed; }
  /** Why it ended, once it has. */
  get why(): string | null { return this.rpc.why; }

  /** A new thread in `cwd`, with Codex's own settings for it (the user's config.toml). */
  async startThread(cwd: string): Promise<Result<{ threadId: string; turns: Turn[] }>> {
    const a = await this.rpc.request('thread/start', { cwd }, answerMs);
    if (!a.ok) return { ok: false, message: `Codex couldn't start a conversation: ${failed(a)}` };
    const thread = asObject(asObject(a.result)?.thread);
    const threadId = asString(thread?.id);
    if (threadId === null) return { ok: false, message: 'Codex started a conversation without an id.' };
    return { ok: true, value: { threadId, turns: codexTurns(thread?.turns) } };
  }

  /** A thread this app-server didn't start, or one it had before it went: its turns as Codex kept them. */
  async resumeThread(threadId: string): Promise<Result<Turn[]>> {
    const a = await this.rpc.request('thread/resume', { threadId }, answerMs);
    if (!a.ok) return { ok: false, message: `Codex couldn't open the conversation again: ${failed(a)}` };
    return { ok: true, value: codexTurns(asObject(asObject(a.result)?.thread)?.turns) };
  }

  /**
   * A prompt: a new turn, or, while `running` is a turn, more for that one (Codex folds a
   * turn started during another into it anyway: docs/TESTING.md). Returns the turn's id.
   */
  async send(threadId: string, text: string, running: string | null): Promise<SendResult> {
    const a = running === null
      ? await this.rpc.request('turn/start', { threadId, input: codexInput(text) }, answerMs)
      : await this.rpc.request('turn/steer', { threadId, input: codexInput(text), expectedTurnId: running }, answerMs);
    if (!a.ok) {
      // Codex said no, rather than not answering or going: it didn't take the prompt.
      const refused = a.error.code !== rpcCodes.connectionClosed && a.error.code !== rpcCodes.timedOut;
      return { ok: false, message: `Codex didn't take the prompt: ${failed(a)}`, refused };
    }
    const r = asObject(a.result);
    const turnId = running === null ? asString(asObject(r?.turn)?.id) : asString(r?.turnId);
    return turnId === null ? { ok: false, message: 'Codex took the prompt without saying which turn.', refused: false } : { ok: true, value: turnId };
  }

  async interrupt(threadId: string, turnId: string): Promise<Result<null>> {
    const a = await this.rpc.request('turn/interrupt', { threadId, turnId }, answerMs);
    return a.ok ? { ok: true, value: null } : { ok: false, message: `Codex didn't stop: ${failed(a)}` };
  }

  /** Answers a request waiting on the user with what the conversation keeps for it. */
  answer(key: string, result: unknown): boolean {
    const a = this.asked.get(key);
    if (a === undefined) return false;
    this.asked.delete(key);
    this.rpc.respond(a.id, result);
    return true;
  }

  /** Ends the process; the threads stay with Codex. */
  close(): void {
    this.rpc.close('closed');
  }

  private notified(method: string, params: unknown): void {
    const n = codexNotification(this.scope, method, params);
    if (n.threadId !== null && n.events.length > 0) {
      for (const e of n.events) {
        if (e.kind === 'resolved') this.asked.delete(e.key);
        // Nothing waits on a turn that has ended, whether or not Codex said so for each.
        if (e.kind === 'turnEnded') for (const [k, a] of this.asked) if (a.turnId === e.turnId) this.asked.delete(k);
      }
      this.onEvents(n.threadId, n.events);
    }
  }

  private requested(id: string | number, method: string, params: unknown): void {
    const threadId = asString(asObject(params)?.threadId);
    const asked = threadId === null ? null : codexRequest(this.scope, id, method, params, this.deps.conversation(threadId));
    if (asked === null) {
      this.deps.log(`codex asked ${method}, which the app doesn't answer`);
      this.rpc.respondError(id, rpcCodes.methodNotFound, `${method} isn't supported by this client`);
      if (threadId !== null) this.onEvents(threadId, [{ kind: 'note', turnId: asString(asObject(params)?.turnId), text: unansweredNote(method), error: false }]);
      return;
    }
    const key = requestKey(this.scope, id);
    if (key !== null) this.asked.set(key, { id, turnId: asked.waiting.turnId });
    this.onEvents(asked.threadId, [{ kind: 'asked', waiting: asked.waiting }]);
  }

  /** What came before the marker (a login shell's), and what the connection had to say. */
  private logged(line: string): void {
    if (line === agentMissing) this.missing = true;
    else this.deps.log(`codex on ${this.deps.place}: ${line}`);
  }

  /** Its output ended or it exited: the rest gets a little while to arrive. */
  private ending(): void {
    if (this.rpc.closed || this.endTimer !== null) return;
    this.endTimer = setTimeout(() => { this.end(); }, endMs);
    this.endTimer.unref();
  }

  private end(): void {
    this.rpc.close(this.exit === null ? 'codex closed its output' : this.exitWhy(this.exit));
  }

  /** Why it ended: that there is no codex, else its exit and the last line it wrote on stderr. */
  private exitWhy(e: Exit): string {
    if (this.missing) return agentMissingMessage('codex', this.deps.place);
    // Only what it said as it went: a line from long before says nothing of why.
    const recent = Date.now() - this.stderrAt < lastWordsMs;
    const last = recent ? this.stderr.trim().split('\n').at(-1) ?? '' : '';
    const how = e.signal !== null ? `was ended (${e.signal})` : `exited${e.code === null ? '' : ` with ${String(e.code)}`}`;
    return last === '' ? `codex ${how}` : `codex ${how}: ${last}`;
  }
}
