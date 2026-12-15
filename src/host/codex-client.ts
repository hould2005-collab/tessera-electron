// One `codex app-server` on a host (or This Mac), carrying every Codex tab there: threads are
// started or resumed on it, turns sent, approvals answered. Its notifications become each
// thread's conversation events (src/core/codex-events.ts).
//
// It doesn't reconnect by itself: when the process goes, `onClose` says so, and the owner
// starts another and resumes the threads it had (step 3 of M5).

import { randomBytes } from 'node:crypto';
import { codexVersionOf } from '../core/agent-launch';
import type { Result } from '../core/cli';
import { codexInitialize, codexInput, codexNotification, codexRequest, codexTurns, requestKey, unansweredNote } from '../core/codex-events';
import type { ConversationEvent, Turn } from '../core/conversation';
import { asObject, asString } from '../core/json';
import type { AgentClient, ClientDeps, ConnectResult, ResumeResult, SendResult, ThreadHistory } from './agent-client';
import { AgentProcess, answerMs } from './agent-process';
import { rpcCodes, type JsonRpcConnection, type RpcAnswer } from './json-rpc';
import type { PipedChild } from './process';

export type CodexDeps = ClientDeps;
export type { SendResult };

const failed = (a: RpcAnswer): string => (a.ok ? '' : a.error.message);

/** A thread's turns in an answer that carries them (`thread/read`, `fork`, `rollback`), or null when it hasn't them. */
function recordedTurns(result: unknown): Turn[] | null {
  const turns = asObject(asObject(result)?.thread)?.turns;
  return Array.isArray(turns) ? codexTurns(turns) : null;
}

export class CodexClient implements AgentClient, ThreadHistory {
  /** Events for one thread. */
  onEvents: (threadId: string, events: ConversationEvent[]) => void = () => undefined;
  /** The process went, with why. */
  onClose: (why: string) => void = () => undefined;

  /** The version app-server reported, when it did. */
  version: string | null = null;
  readonly replays = false;
  /** Codex keeps its threads: the next app-server opens them again. */
  readonly lost = null;
  readonly history: ThreadHistory = this;

  private readonly process: AgentProcess;
  private readonly rpc: JsonRpcConnection;
  /** This connection's, in each request's key: app-server numbers requests from 0 each time it starts. */
  private readonly scope = randomBytes(3).toString('hex');
  /** Requests waiting on the user, by their key: the raw id, and the turn that asked. */
  private readonly asked = new Map<string, { id: string | number; turnId: string }>();

  private constructor(child: PipedChild, private readonly deps: CodexDeps) {
    this.process = new AgentProcess(child, 'codex', deps);
    this.rpc = this.process.rpc;
    this.process.onClose = (why) => {
      this.asked.clear();
      this.onClose(why);
    };
    this.rpc.onNotification = (method, params) => { this.notified(method, params); };
    this.rpc.onRequest = (id, method, params) => { this.requested(id, method, params); };
  }

  /**
   * Starts it on `child` (the launch script, `agentLaunch`) and says hello. Fails with the
   * reason when codex isn't there, doesn't answer, or exits.
   */
  static async connect(child: PipedChild, deps: CodexDeps): Promise<ConnectResult<CodexClient>> {
    const c = new CodexClient(child, deps);
    const hello = await c.process.hello(codexInitialize(deps.appVersion));
    if (!hello.ok) return { ...hello, lastWords: c.process.lastWords };
    c.version = codexVersionOf(asString(asObject(hello.value)?.userAgent) ?? '');
    c.rpc.notify('initialized');
    return { ok: true, value: c };
  }

  /** The `codex` it started. */
  get path(): string { return this.process.path; }
  get closed(): boolean { return this.rpc.closed; }
  /** Why it ended, once it has. */
  get why(): string | null { return this.rpc.why; }
  get lastWords(): string | null { return this.process.lastWords; }
  /** Nothing holds a Codex thread on one program that another would free. */
  stuck(): null { return null; }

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
  async resumeThread(threadId: string): Promise<ResumeResult> {
    const a = await this.rpc.request('thread/resume', { threadId }, answerMs);
    if (!a.ok) return { ok: false, message: `Codex couldn't open the conversation again: ${failed(a)}` };
    return { ok: true, value: codexTurns(asObject(asObject(a.result)?.thread)?.turns) };
  }

  async read(threadId: string): Promise<Result<Turn[]>> {
    const a = await this.rpc.request('thread/read', { threadId, includeTurns: true }, answerMs);
    if (!a.ok) return { ok: false, message: `Codex couldn't read the conversation: ${failed(a)}` };
    const turns = recordedTurns(a.result);
    return turns === null ? { ok: false, message: 'Codex read the conversation without its turns.' } : { ok: true, value: turns };
  }

  /** A copy of the whole thread, open on this app-server, with Codex's own settings for it. */
  async fork(threadId: string): Promise<Result<{ threadId: string; turns: Turn[] }>> {
    const a = await this.rpc.request('thread/fork', { threadId }, answerMs);
    if (!a.ok) return { ok: false, message: `Codex couldn't branch the conversation: ${failed(a)}` };
    const id = asString(asObject(asObject(a.result)?.thread)?.id);
    if (id === null) return { ok: false, message: 'Codex branched the conversation without an id.' };
    // Codex says its answer has the turns; read when it hasn't.
    const turns = recordedTurns(a.result);
    if (turns !== null) return { ok: true, value: { threadId: id, turns } };
    const r = await this.read(id);
    return r.ok ? { ok: true, value: { threadId: id, turns: r.value } } : r;
  }

  /** Drops the last `count` turns from the thread's record; Codex leaves the files as they are. */
  async rollback(threadId: string, count: number): Promise<Result<Turn[]>> {
    const a = await this.rpc.request('thread/rollback', { threadId, numTurns: count }, answerMs);
    if (!a.ok) return { ok: false, message: `Codex couldn't go back in the conversation: ${failed(a)}` };
    const turns = recordedTurns(a.result);
    return turns !== null ? { ok: true, value: turns } : this.read(threadId);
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
      return refused
        ? { ok: false, message: `Codex didn't take the prompt: ${failed(a)}`, refused }
        : { ok: false, message: `Codex didn't answer the prompt: ${failed(a)}`, refused, unsure: true };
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
  /** Nothing is kept per thread: what a thread asked is answered through the link, or goes with its turn. */
  closeThread(): void { /* nothing to let go */ }

  close(): void {
    this.process.close();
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
}
