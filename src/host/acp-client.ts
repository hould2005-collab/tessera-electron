// One `agy acp` on a host (or This Mac), carrying every agy tab there, over the Agent Client
// Protocol: sessions made or loaded on it, prompts sent, permissions answered. Its
// `session/update`s become each session's conversation events (src/core/acp-events.ts).
//
// A turn is a `session/prompt` until its answer, so that request has no time limit. The app
// reads and writes no files and runs no terminals for the agent: those requests, and any other
// it doesn't know, get an error answer, so no turn hangs on one.
//
// What each message means is decided in src/core/acp-events.ts, over each session's AcpSession:
// this file keeps the sessions, sends what those functions say, and runs the clocks.
//
// Like CodexClient, it doesn't reconnect by itself: `onClose` says the process went.

import { randomBytes } from 'node:crypto';
import {
  acpAnswer, acpCancel, acpEnded, acpFailure, acpForget, acpHello, acpInitialize, acpLoad, acpLoadFailed, acpNewId, acpNewSession, acpPromptAnswered, acpPromptParams,
  acpReplayEnd, acpReplayStart, acpRequest, acpSend, acpSessionId, acpStopMs, acpUnstopped, acpUpdate, newAcpSession,
  type AcpReply, type AcpSession,
} from '../core/acp-events';
import type { Result } from '../core/cli';
import { agentTitles, applyEvents, emptyConversation, type Conversation, type ConversationEvent, type Turn } from '../core/conversation';
import type { AgentClient, ClientDeps, ConnectResult, ResumeResult, SendResult } from './agent-client';
import { AgentProcess, answerMs } from './agent-process';
import { rpcCodes, type JsonRpcConnection, type RpcAnswer } from './json-rpc';
import type { PipedChild } from './process';

/** How long a session may take to load: the agent replays its whole history first. */
export const loadMs = 120_000;

const title = agentTitles.agy;
/** The most sessions remembered as gone from this connection (a closed tab's, an abandoned load's). */
const maxGone = 500;

export class AcpClient implements AgentClient {
  onEvents: (threadId: string, events: ConversationEvent[]) => void = () => undefined;
  onClose: (why: string) => void = () => undefined;

  /** The agent's version, when `initialize` gave one. */
  version: string | null = null;
  readonly replays = true;
  /** ACP has no way to copy a session or drop its last turns. */
  readonly history = null;

  private readonly process: AgentProcess;
  private readonly rpc: JsonRpcConnection;
  /** This connection's, in each request's key and each turn's id: both are counted from the start each time. */
  private readonly scope = randomBytes(3).toString('hex');
  /** The agent said it can load a session it had before. */
  private canLoad = false;
  /** The sessions made or loaded on this connection, until their tabs close. */
  private readonly sessions = new Map<string, AcpSession>();
  /** Sessions being loaded: the history replayed so far. */
  private readonly loading = new Map<string, Conversation>();
  /**
   * Sessions this connection had and let go: their tabs closed. What the agent still asks
   * for one is cancelled, not called a mistake. Only so many, the oldest forgotten.
   */
  private readonly gone = new Set<string>();
  /** Sessions whose load timed out here: never loaded on this connection again. */
  private readonly abandoned = new Set<string>();
  /** Each waiting question's session (the session has its request's id). */
  private readonly keys = new Map<string, string>();
  /** Stopped turns the agent hasn't answered yet: what gives up on each. */
  private readonly stops = new Map<string, NodeJS.Timeout>();
  private turns = 0;

  private constructor(child: PipedChild, private readonly deps: ClientDeps) {
    this.process = new AgentProcess(child, 'agy', deps);
    this.rpc = this.process.rpc;
    this.process.onClose = (why) => {
      for (const t of this.stops.values()) clearTimeout(t);
      this.stops.clear();
      this.keys.clear();
      this.onClose(why);
    };
    this.rpc.onNotification = (method, params) => { this.notified(method, params); };
    this.rpc.onRequest = (id, method, params) => { this.requested(id, method, params); };
  }

  /**
   * Starts it on `child` (the launch script, `agentLaunch`) and says hello. Fails with the
   * reason when agy isn't there, doesn't answer, exits, or speaks another version.
   */
  static async connect(child: PipedChild, deps: ClientDeps): Promise<ConnectResult<AcpClient>> {
    const c = new AcpClient(child, deps);
    const hello = await c.process.hello(acpInitialize(deps.appVersion));
    if (!hello.ok) return { ...hello, lastWords: c.process.lastWords };
    const said = acpHello(hello.value);
    if (!said.ok) { c.close(); return said; }
    c.canLoad = said.loadSession;
    c.version = said.version;
    return { ok: true, value: c };
  }

  /** The `agy` it started. */
  get path(): string { return this.process.path; }
  get closed(): boolean { return this.rpc.closed; }
  get why(): string | null { return this.rpc.why; }
  get lastWords(): string | null { return this.process.lastWords; }
  /** Without `loadSession`, its sessions go with it. */
  get lost(): string | null { return this.canLoad ? null : acpEnded; }

  /**
   * A session another program would free: one held for a stopped prompt agy hasn't answered,
   * or one whose load timed out here. Not when agy can't load sessions: a new program would
   * end it, not free it.
   */
  stuck(threadId: string): 'held' | 'slow' | null {
    if (!this.canLoad) return null;
    if (this.abandoned.has(threadId)) return 'slow';
    return (this.sessions.get(threadId)?.held ?? null) !== null ? 'held' : null;
  }

  /** A new session in `cwd`, with the agent's own settings and MCP servers. */
  async startThread(cwd: string): Promise<Result<{ threadId: string; turns: Turn[] }>> {
    const a = await this.rpc.request('session/new', acpNewSession(cwd), answerMs);
    if (!a.ok) return { ok: false, message: acpFailure('start a conversation', a.error, this.deps.place) };
    const id = acpNewId(a.result, (x) => this.sessions.has(x) || this.abandoned.has(x) || this.deps.conversation(x) !== null);
    if (!id.ok) return id;
    this.gone.delete(id.value);
    this.sessions.set(id.value, newAcpSession);
    return { ok: true, value: { threadId: id.value, turns: [] } };
  }

  /**
   * A session from before, loaded when the agent can: it replays the history as updates, which
   * are the turns returned. When it can't, the conversation is over.
   */
  async resumeThread(threadId: string, cwd: string): Promise<ResumeResult> {
    const load = acpLoad(this.canLoad, this.abandoned.has(threadId), threadId, cwd);
    if (!load.ok) return load;
    this.sessions.set(threadId, acpReplayStart());
    this.loading.set(threadId, emptyConversation);
    const a = await this.rpc.request('session/load', load.params, this.deps.loadMs ?? loadMs);
    const replayed = this.loading.get(threadId) ?? emptyConversation;
    this.loading.delete(threadId);
    const s = this.sessions.get(threadId);
    if (!a.ok || s === undefined) {
      this.sessions.delete(threadId);
      if (a.ok) return { ok: false, message: 'The conversation is closed.' };
      const failed = acpLoadFailed(a.error, a.error.code === rpcCodes.timedOut, this.deps.place);
      // With no session here, what still comes of its replay reaches nothing.
      if (failed.abandon) this.abandoned.add(threadId);
      return { ok: false, message: failed.message };
    }
    const end = acpReplayEnd(s);
    this.sessions.set(threadId, end.session);
    return { ok: true, value: applyEvents(replayed, end.events).turns };
  }

  /** A prompt: a new turn, which ends when the agent answers it. Refused while one runs. */
  send(threadId: string, text: string, running: string | null): Promise<SendResult> {
    const s = this.sessions.get(threadId);
    if (this.rpc.closed) return Promise.resolve({ ok: false, message: `${title} stopped before the prompt went: ${this.rpc.why ?? 'it ended'}`, refused: false });
    if (s === undefined) return Promise.resolve({ ok: false, message: `${title} doesn’t have this conversation open.`, refused: false });
    const turnId = `${this.scope}-t${String(this.turns + 1)}`;
    const p = acpSend(s, turnId, text, running);
    if (!p.ok) return Promise.resolve({ ok: false, message: p.message, refused: true, busy: true });
    this.turns += 1;
    this.took(threadId, s, p.step);
    void this.rpc.request('session/prompt', acpPromptParams(threadId, text)).then((a) => { this.answered(threadId, turnId, a); });
    return Promise.resolve({ ok: true, value: turnId });
  }

  /**
   * Stops the turn: `session/cancel`, and `cancelled` to every permission it waits on. The turn
   * ends when the agent answers its prompt; one that never does is given up on.
   */
  interrupt(threadId: string, turnId: string): Promise<Result<null>> {
    const s = this.sessions.get(threadId);
    if (s === undefined) return Promise.resolve({ ok: true, value: null });
    const c = acpCancel(s, turnId);
    if (!c.cancel) return Promise.resolve({ ok: true, value: null });
    this.rpc.notify('session/cancel', { sessionId: threadId });
    this.took(threadId, s, c);
    if (!this.stops.has(threadId)) {
      const timer = setTimeout(() => {
        this.stops.delete(threadId);
        const now = this.sessions.get(threadId);
        if (now !== undefined) this.took(threadId, now, acpUnstopped(now, turnId));
      }, this.deps.stopMs ?? acpStopMs);
      timer.unref();
      this.stops.set(threadId, timer);
    }
    return Promise.resolve({ ok: true, value: null });
  }

  answer(key: string, result: unknown): boolean {
    const sessionId = this.keys.get(key);
    const s = sessionId === undefined ? undefined : this.sessions.get(sessionId);
    const a = s === undefined ? null : acpAnswer(s, key);
    if (sessionId === undefined || a === null) return false;
    this.keys.delete(key);
    this.sessions.set(sessionId, a.session);
    this.rpc.respond(a.id, result);
    return true;
  }

  /** The tab closed: its turn is stopped, what it asked is answered, and nothing of it is kept. */
  closeThread(threadId: string): void {
    const s = this.sessions.get(threadId);
    if (s === undefined) return;
    const f = acpForget(s);
    if (f.cancel) this.rpc.notify('session/cancel', { sessionId: threadId });
    this.reply(f.replies);
    for (const key of s.asked.keys()) this.keys.delete(key);
    this.unstop(threadId);
    this.sessions.delete(threadId);
    this.loading.delete(threadId);
    this.gone.add(threadId);
    if (this.gone.size > maxGone) for (const id of this.gone) { this.gone.delete(id); break; }
  }

  close(): void {
    this.process.close();
  }

  private unstop(threadId: string): void {
    const t = this.stops.get(threadId);
    if (t !== undefined) clearTimeout(t);
    this.stops.delete(threadId);
  }

  private reply(replies: readonly AcpReply[]): void {
    for (const r of replies) {
      if ('error' in r) this.rpc.respondError(r.id, r.error.code, r.error.message);
      else this.rpc.respond(r.id, r.result);
    }
  }

  /** What a step made of session `was`: kept, answered, and told (or added to the history loading). */
  private took(sessionId: string, was: AcpSession, step: { session: AcpSession; events: ConversationEvent[]; replies: AcpReply[] }): void {
    this.sessions.set(sessionId, step.session);
    if (step.session.asked !== was.asked) {
      for (const key of was.asked.keys()) if (!step.session.asked.has(key)) this.keys.delete(key);
      for (const key of step.session.asked.keys()) this.keys.set(key, sessionId);
    }
    this.reply(step.replies);
    // A session freed of a stopped prompt says nothing, but its tab no longer offers Start Again.
    if (step.events.length === 0 && was.held !== step.session.held && !this.loading.has(sessionId)) this.onEvents(sessionId, []);
    if (step.events.length === 0) return;
    const replayed = this.loading.get(sessionId);
    if (replayed !== undefined) this.loading.set(sessionId, applyEvents(replayed, step.events));
    else this.onEvents(sessionId, step.events);
  }

  /** The prompt's answer: its turn's end. Not when the process went: the owner cuts the turn off. */
  private answered(threadId: string, turnId: string, a: RpcAnswer): void {
    if (!a.ok && a.error.code === rpcCodes.connectionClosed) return;
    const s = this.sessions.get(threadId);
    // Not one whose tab closed.
    if (s === undefined) return;
    if (s.turnId === turnId) this.unstop(threadId);
    this.took(threadId, s, acpPromptAnswered(s, turnId, a, this.deps.place));
  }

  private notified(method: string, params: unknown): void {
    if (method !== 'session/update') return;
    const id = acpSessionId(params);
    const s = id === null ? undefined : this.sessions.get(id);
    if (id === null || s === undefined) return;
    this.took(id, s, acpUpdate(s, params, this.loading.get(id) ?? this.deps.conversation(id)));
  }

  private requested(id: string | number, method: string, params: unknown): void {
    const sessionId = acpSessionId(params);
    const s = sessionId === null ? null : this.sessions.get(sessionId) ?? null;
    const c = sessionId === null ? null : this.loading.get(sessionId) ?? this.deps.conversation(sessionId);
    const gone = sessionId !== null && (this.gone.has(sessionId) || this.abandoned.has(sessionId));
    const r = acpRequest(this.scope, id, method, params, s, c, gone);
    if (method !== 'session/request_permission') this.deps.log(`agy asked ${method.slice(0, 80)}, which the app doesn't answer`);
    if (sessionId !== null && s !== null && r.session !== null) this.took(sessionId, s, { session: r.session, events: r.events, replies: r.replies });
    else this.reply(r.replies);
  }
}
