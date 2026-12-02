// One Codex program on one host (This Mac or an ssh host), carrying the threads of every Codex
// tab there, and each thread's conversation as the app has it.
//
// It starts the program when a tab needs it and ends it when the last tab closes. When the
// program goes (it exited, the host dropped), each thread's running turn is cut off and what
// waited is lost; then it starts again (agent-link.ts says when) and resumes every open
// thread, merging Codex's record with what the app saw.
//
// A start can be overtaken: the last tab closed, or the host removed, while it ran. Each stop
// moves `generation` on, and a start from before keeps nothing it made and says nothing.

import { agentMissingMessage } from '../core/agent-launch';
import { retryAfter, type LinkFailure, type LinkState } from '../core/agent-link';
import type { Result } from '../core/cli';
import { applyEvent, applyEvents, emptyConversation, runningTurn, type Conversation, type ConversationEvent } from '../core/conversation';
import { CodexClient } from './codex-client';
import { stopGroup, type PipedChild } from './process';

/** What the link needs of its host. */
export interface LinkHost {
  /** As the person names it ("This Mac", a host's name). */
  readonly name: string;
  /** Connected: always for This Mac. */
  readonly up: boolean;
  startAgent(kind: 'codex'): Promise<Result<PipedChild>>;
}

export interface LinkDeps {
  appVersion: string;
  log: (line: string) => void;
  /** Runs `f` after `ms`, never at once (a start under way must have ended); returns what cancels it. */
  later: (ms: number, f: () => void) => () => void;
  /** The clock, in ms. */
  now: () => number;
}

/**
 * How long a program must have run for its going to be new trouble, tried again at once; one
 * that goes sooner is more of the same, and waits longer each time.
 */
export const steadyMs = 60_000;

const fail = (message: string): { ok: false; message: string } => ({ ok: false, message });
const closedTab = 'The conversation is closed.';

export class CodexLink {
  /** A thread's conversation changed. */
  onChanged: (threadId: string) => void = () => undefined;
  /** The link's state changed. */
  onState: () => void = () => undefined;

  private client: CodexClient | null = null;
  private connecting: Promise<Result<CodexClient>> | null = null;
  private readonly threads = new Map<string, Conversation>();
  /** The connection each thread was started or resumed on: another must resume it first. */
  private readonly on = new Map<string, CodexClient>();
  private readonly resuming = new Map<string, Promise<Result<null>>>();
  /** Threads whose history is in: resumed once, or started here. */
  private readonly had = new Set<string>();
  private current: LinkState = { kind: 'off' };
  /** Failures in a row (not counting a host that is down). */
  private failures = 0;
  /** Why it is down, while it is. */
  private downWhy: LinkFailure | null = null;
  private cancelRetry: (() => void) | null = null;
  private ended = false;
  private generation = 0;
  /** New threads being started: the program stays for them, though no tab has one yet. */
  private starts = 0;
  /** When the program last started. */
  private since = 0;

  constructor(private readonly host: LinkHost, private readonly deps: LinkDeps) {}

  get state(): LinkState { return this.current; }
  get threadIds(): string[] { return [...this.threads.keys()]; }
  conversation(threadId: string): Conversation | null { return this.threads.get(threadId) ?? null; }
  loaded(threadId: string): boolean { return this.had.has(threadId); }

  /** A new thread in `cwd`, with Codex's own settings for it. Returns its id. */
  async startThread(cwd: string): Promise<Result<string>> {
    this.starts += 1;
    try {
      const c = await this.connect();
      if (!c.ok) return c;
      const r = await c.value.startThread(cwd);
      if (!r.ok) return r;
      if (this.ended) return fail(closedTab);
      const id = r.value.threadId;
      this.threads.set(id, applyEvent(emptyConversation, { kind: 'resumed', turns: r.value.turns }));
      this.had.add(id);
      // Gone meanwhile: resumed on the next program, which a retry starts (`failed`).
      if (c.value === this.client) this.on.set(id, c.value);
      this.changed(id);
      return { ok: true, value: id };
    } finally {
      this.starts -= 1;
      // A thread that didn't start leaves a program with nothing to carry.
      this.stopIfUnused();
    }
  }

  /** A thread the app had (a tab from before): resumed now, or when the program is back. */
  async openThread(threadId: string): Promise<Result<null>> {
    if (this.ended) return fail(closedTab);
    if (!this.threads.has(threadId)) {
      this.threads.set(threadId, emptyConversation);
      this.changed(threadId);
    }
    return this.ready(threadId);
  }

  /** Forgets a thread (Codex keeps it); the program ends with the last one. */
  closeThread(threadId: string): void {
    const c = this.threads.get(threadId);
    if (c === undefined) return;
    this.threads.delete(threadId);
    this.on.delete(threadId);
    this.had.delete(threadId);
    // Left running, its turn would go on unseen, and stop at the first question nobody is shown.
    // The program stays for another tab, or for one starting.
    const turn = runningTurn(c);
    if (turn !== undefined && this.client !== null && (this.threads.size > 0 || this.starts > 0)) void this.client.interrupt(threadId, turn.id);
    this.stopIfUnused();
  }

  /** A prompt: a new turn, or more for the running one. Returns the turn's id. */
  async send(threadId: string, text: string): Promise<Result<string>> {
    const ok = await this.ready(threadId);
    if (!ok.ok) return ok;
    const client = this.client;
    const c = this.threads.get(threadId);
    if (c === undefined) return fail(closedTab);
    if (client === null) return fail('Codex stopped before the prompt went. Send it again.');
    const running = runningTurn(c)?.id ?? null;
    const r = await client.send(threadId, text, running);
    // Codex turned the steer down because the turn ended meanwhile: the prompt starts one.
    // Not when it didn't answer, or went: it may have taken it.
    const ended = runningTurn(this.threads.get(threadId) ?? emptyConversation)?.id !== running;
    if (!r.ok && r.refused && running !== null && ended) return client.send(threadId, text, null);
    return r;
  }

  /** Stops the running turn, if there is one. */
  async interrupt(threadId: string): Promise<Result<null>> {
    const turn = runningTurn(this.threads.get(threadId) ?? emptyConversation);
    if (turn === undefined || this.client === null) return { ok: true, value: null };
    return this.client.interrupt(threadId, turn.id);
  }

  /** Answers the question with `key`: Approve (once) or Deny. False when it isn't waiting any more. */
  answer(threadId: string, key: string, approve: boolean): boolean {
    const c = this.threads.get(threadId);
    const w = c?.waiting.find((x) => x.key === key);
    if (c === undefined || w === undefined || this.client === null) return false;
    if (!this.client.answer(key, approve ? w.approve : w.deny)) return false;
    // Codex says so too (serverRequest/resolved); the tab needn't wait for it.
    this.apply(threadId, [{ kind: 'resolved', key }]);
    return true;
  }

  /**
   * Its host is connected (said on every listing): a program that went with the host starts
   * again. One that failed waits out its time, and a missing one waits for the person (a
   * prompt, or a tab opened, tries again).
   */
  hostUp(): void {
    if (this.current.kind === 'down' && this.downWhy !== 'hostDown') return;
    this.kick();
  }

  /** Ends the program and every thread with it, for good (the host removed, the app quitting). */
  close(): void {
    this.ended = true;
    this.threads.clear();
    this.had.clear();
    this.stop();
  }

  private kick(): void {
    if (this.ended || this.threads.size === 0 || this.client !== null || this.connecting !== null) return;
    void this.connect();
  }

  /** With no tab and none starting: no program, no retry, and nothing kept of the last one's trouble. */
  private stopIfUnused(): void {
    if (this.threads.size === 0 && this.starts === 0) this.stop();
  }

  /** Connected, with this thread resumed on the connection. */
  private async ready(threadId: string): Promise<Result<null>> {
    // Not a program started for a thread no tab has.
    if (!this.threads.has(threadId)) return fail(closedTab);
    const c = await this.connect();
    if (!c.ok) return c;
    if (this.on.get(threadId) === c.value) return { ok: true, value: null };
    let r = this.resuming.get(threadId);
    if (r === undefined) {
      const p = this.resume(c.value, threadId);
      this.resuming.set(threadId, p);
      const done = (): void => { if (this.resuming.get(threadId) === p) this.resuming.delete(threadId); };
      void p.then(done, done);
      r = p;
    }
    return r;
  }

  private async resume(client: CodexClient, threadId: string): Promise<Result<null>> {
    const r = await client.resumeThread(threadId);
    if (!this.threads.has(threadId)) return fail(closedTab);
    if (client.closed) return fail('Codex stopped before the conversation was open. Try again.');
    if (!r.ok) {
      // Said once, not again on every reconnect and prompt.
      const last = this.threads.get(threadId)?.turns.at(-1)?.items.at(-1);
      if (!(last?.kind === 'note' && last.text === r.message)) this.apply(threadId, [{ kind: 'note', turnId: null, text: r.message, error: true }]);
      return r;
    }
    this.on.set(threadId, client);
    // Before it is told: what the record brings isn't news.
    this.had.add(threadId);
    this.apply(threadId, [{ kind: 'resumed', turns: r.value }]);
    return { ok: true, value: null };
  }

  private connect(): Promise<Result<CodexClient>> {
    if (this.client !== null) return Promise.resolve({ ok: true, value: this.client });
    if (this.ended) return Promise.resolve(fail(closedTab));
    if (this.connecting === null) {
      const p: Promise<Result<CodexClient>> = this.start().finally(() => { if (this.connecting === p) this.connecting = null; });
      this.connecting = p;
    }
    return this.connecting;
  }

  private async start(): Promise<Result<CodexClient>> {
    this.cancelRetry?.();
    this.cancelRetry = null;
    const generation = this.generation;
    const stale = (): boolean => this.ended || generation !== this.generation;
    this.setState({ kind: 'starting' });
    // Asked again after each wait: the host may have dropped meanwhile.
    const up = (): boolean => this.host.up;
    if (!up()) return this.failed('hostDown', `${this.host.name} is not connected.`);
    let client: CodexClient;
    try {
      const child = await this.host.startAgent('codex');
      if (stale()) {
        if (child.ok) stopGroup(child.value);
        return fail(closedTab);
      }
      if (!child.ok) return this.failed(up() ? 'failed' : 'hostDown', child.message);
      const r = await CodexClient.connect(child.value, {
        appVersion: this.deps.appVersion, place: this.host.name, log: this.deps.log,
        conversation: (t) => this.threads.get(t) ?? null,
      });
      if (stale()) {
        if (r.ok) r.value.close();
        return fail(closedTab);
      }
      if (!r.ok) {
        const missing = r.message === agentMissingMessage('codex', this.host.name);
        return this.failed(missing ? 'missing' : up() ? 'failed' : 'hostDown', r.message);
      }
      client = r.value;
    } catch (e) {
      if (stale()) return fail(closedTab);
      return this.failed('failed', `Codex couldn't start: ${e instanceof Error ? e.message : String(e)}`);
    }
    this.client = client;
    this.since = this.deps.now();
    client.onEvents = (threadId, events) => { this.received(client, threadId, events); };
    client.onClose = (why) => { this.dropped(client, why); };
    // It may have gone already, before anything was listening.
    if (client.closed) {
      this.dropped(client, client.why ?? 'it ended');
      return fail(this.current.kind === 'down' ? this.current.message : 'Codex stopped.');
    }
    this.downWhy = null;
    this.setState({ kind: 'on', version: client.version });
    // Every open thread is resumed on the new connection, so its turns are there for the tab.
    await Promise.all(this.threadIds.map((id) => this.ready(id)));
    // It may have gone while they were.
    if (client !== this.client) return fail(this.current.kind === 'down' ? this.current.message : closedTab);
    return { ok: true, value: client };
  }

  private received(client: CodexClient, threadId: string, events: readonly ConversationEvent[]): void {
    if (this.threads.has(threadId)) { this.apply(threadId, events); return; }
    // A thread no tab has (one closed while its turn ran): nobody would answer it.
    for (const e of events) {
      if (e.kind !== 'asked') continue;
      this.deps.log(`codex on ${this.host.name}: denied a question from thread ${threadId}, which no tab has`);
      client.answer(e.waiting.key, e.waiting.deny);
    }
  }

  private apply(threadId: string, events: readonly ConversationEvent[]): void {
    const c = this.threads.get(threadId);
    if (c === undefined) return;
    this.threads.set(threadId, applyEvents(c, events));
    this.changed(threadId);
  }

  /** The listeners are the store's: one that throws mustn't stop the link. */
  private changed(threadId: string): void {
    try { this.onChanged(threadId); } catch (e) { this.deps.log(`codex link: ${String(e)}`); }
  }

  private dropped(client: CodexClient, why: string): void {
    if (client !== this.client) return;
    this.client = null;
    this.on.clear();
    if (this.deps.now() - this.since >= steadyMs) this.failures = 0;
    this.deps.log(`codex on ${this.host.name} went: ${why}`);
    // The state first, so a tab told of its cut-off turn already shows why.
    this.failed(this.host.up ? 'failed' : 'hostDown', `Codex stopped: ${why}`);
    for (const id of this.threadIds) this.apply(id, [{ kind: 'dropped' }]);
  }

  private failed(why: LinkFailure, message: string): { ok: false; message: string } {
    if (why === 'failed') this.failures += 1;
    this.downWhy = why;
    // A thread starting counts: it is resumed on the next program.
    const ms = (this.threads.size === 0 && this.starts === 0) || this.ended ? null : retryAfter(why, this.failures);
    this.cancelRetry?.();
    this.cancelRetry = null;
    this.setState({ kind: 'down', message, retrying: ms !== null });
    if (ms !== null) this.cancelRetry = this.deps.later(ms, () => { this.cancelRetry = null; this.kick(); });
    return fail(message);
  }

  private stop(): void {
    this.generation += 1;
    this.cancelRetry?.();
    this.cancelRetry = null;
    const c = this.client;
    this.client = null;
    // A start under way is overtaken: the next one begins afresh.
    this.connecting = null;
    this.on.clear();
    this.resuming.clear();
    c?.close();
    this.failures = 0;
    this.downWhy = null;
    this.setState({ kind: 'off' });
  }

  private setState(s: LinkState): void {
    if (JSON.stringify(s) === JSON.stringify(this.current)) return;
    this.current = s;
    try { this.onState(); } catch (e) { this.deps.log(`codex link: ${String(e)}`); }
  }
}
