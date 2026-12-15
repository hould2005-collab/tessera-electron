// One agent's program on one host (This Mac or an ssh host): `codex app-server` or `agy acp`,
// carrying the threads (agy: sessions) of every tab of that agent there, and each thread's
// conversation as the app has it. The client (agent-client.ts) speaks the agent's protocol.
//
// It starts the program when a tab needs it and ends it when the last tab closes. When the
// program goes (it exited, the host dropped), each thread's running turn is cut off and what
// waited is lost; then it starts again (src/core/agent-link.ts says when) and opens every
// thread again:
// - Codex's record of a thread is merged with what the app saw (`resumed`).
// - A thread the program couldn't open stays closed on that program, saying why, and is tried
//   again on the next one (agy: a load that timed out is never tried twice on one program).
// - agy replays a session's history, which takes the place of what the app had (`reloaded`).
//   An agy that can't load a session leaves it over: the tab says so, a prompt for it is
//   refused, and the program isn't kept, or started again, for such threads alone. When such
//   an agy goes, its threads are over at once (`AgentClient.lost`): none is started to learn it.
//
// A start can be overtaken: the last tab closed, or the host removed, while it ran. Each stop
// moves `generation` on, and a start from before keeps nothing it made and says nothing.
//
// Where it isn't started again on its own and another program would help (`Stuck`: no program
// before, an agy still at a stopped prompt, a load that timed out), a tab offers Start Again
// (`restart`).
//
// Codex can go back in a thread's record (`AgentClient.history`): a branch is a copy of the
// thread with the turns after one dropped, a new thread for a new tab; editing the last prompt
// drops the last turn. What a turn counts is Codex's own record, never what the app kept.
// Where a drop failed and Codex's record couldn't be read, the tab keeps the turn until the
// record is read (`checked`): the thread's next resume, prompt, branch or edit.

import { agentMissingMessage, agentPrograms } from '../core/agent-launch';
import { branchConversation, evenCut, lateDropped, rewindProblems, sameTurns, turnsAfter } from '../core/conversation-actions';
import { retryAfter, type LinkFailure, type LinkState, type SendOutcome, type Stuck } from '../core/agent-link';
import type { Result } from '../core/cli';
import { agentTitles, applyEvent, applyEvents, emptyConversation, runningTurn, type AgentKind, type Conversation, type ConversationEvent, type Turn } from '../core/conversation';
import { connectAgent, type AgentClient } from './agent-client';
import { stopGroup, type PipedChild } from './process';

/** What the link needs of its host. */
export interface LinkHost {
  /** As the person names it ("This Mac", a host's name). */
  readonly name: string;
  /** Connected: always for This Mac. */
  readonly up: boolean;
  startAgent(kind: AgentKind): Promise<Result<PipedChild>>;
  /** What a start found: the program there (true), or not (false), for the host's menus. */
  agentFound?(kind: AgentKind, found: boolean): void;
}

export interface LinkDeps {
  appVersion: string;
  log: (line: string) => void;
  /** Runs `f` after `ms`, never at once (a start under way must have ended); returns what cancels it. */
  later: (ms: number, f: () => void) => () => void;
  /** The clock, in ms. */
  now: () => number;
  /** For tests: the client's time limits (agent-client.ts). */
  loadMs?: number;
  stopMs?: number;
}

/**
 * How long a program must have run for its going to be new trouble, tried again at once; one
 * that goes sooner is more of the same, and waits longer each time.
 */
export const steadyMs = 60_000;

const fail = (message: string): { ok: false; message: string } => ({ ok: false, message });
const closedTab = 'The conversation is closed.';

export class HostAgentLink {
  /** A thread's conversation changed. */
  onChanged: (threadId: string) => void = () => undefined;
  /** The link's state changed. */
  onState: () => void = () => undefined;

  private client: AgentClient | null = null;
  private connecting: Promise<Result<AgentClient>> | null = null;
  private readonly threads = new Map<string, Conversation>();
  /** The connection each thread was started or resumed on: another must resume it first. */
  private readonly on = new Map<string, AgentClient>();
  private readonly resuming = new Map<string, Promise<Result<null>>>();
  /** Threads whose history is in: resumed once, or started here. */
  private readonly had = new Set<string>();
  /** Each thread's folder: agy loads a session with it. */
  private readonly cwds = new Map<string, string>();
  /** Threads the program can't open again, with what the tab says of it. */
  private readonly over = new Map<string, string>();
  /** Threads whose last drop failed: Codex may have made it all the same. Checked at the next contact (`checked`). */
  private readonly unsure = new Set<string>();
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

  /** As the person names the agent ("Codex", "agy"), and as its program is typed. */
  private readonly title: string;
  private readonly command: string;
  /** What a start overtaken by Start Again says to what waited on it. */
  private readonly restarted: string;

  constructor(private readonly host: LinkHost, private readonly kind: AgentKind, private readonly deps: LinkDeps) {
    this.title = agentTitles[kind];
    this.command = agentPrograms[kind].command;
    this.restarted = `${this.title} was started again. Try again.`;
  }

  get state(): LinkState { return this.current; }
  get threadIds(): string[] { return [...this.threads.keys()]; }
  conversation(threadId: string): Conversation | null { return this.threads.get(threadId) ?? null; }
  loaded(threadId: string): boolean { return this.had.has(threadId); }
  /** Why the thread is over (the program can't open it again), or null. */
  overWhy(threadId: string): string | null { return this.over.get(threadId) ?? null; }

  /** A new thread in `cwd`, with the agent's own settings for it. Returns its id. */
  async startThread(cwd: string): Promise<Result<string>> {
    this.starts += 1;
    try {
      const c = await this.connect();
      if (!c.ok) return c;
      const r = await c.value.startThread(cwd);
      if (!r.ok) return r;
      if (this.ended) return fail(closedTab);
      const id = r.value.threadId;
      // Taken as that tab's, two tabs would share one conversation.
      if (this.threads.has(id)) return fail(`${this.title} gave a new conversation the id of one that is open.`);
      this.threads.set(id, applyEvent(emptyConversation, { kind: 'resumed', turns: r.value.turns }));
      this.had.add(id);
      this.cwds.set(id, cwd);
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

  /**
   * A new thread with this one's turns up to `turnId`, from Codex's copy of it (`thread/fork`),
   * the turns after dropped (`thread/rollback`): the files stay as they are. Only while no
   * turn runs, and only when the copy, before and after the drop, has the turns counted
   * (`sameTurns`). Returns its id.
   */
  async branchThread(threadId: string, turnId: string): Promise<Result<string>> {
    this.starts += 1;
    try {
      const ok = await this.ready(threadId);
      if (!ok.ok) return ok;
      const client = this.client;
      const from = this.threads.get(threadId);
      if (from === undefined) return fail(closedTab);
      if (client?.history == null) return fail(client === null ? `${this.title} stopped. Try again.` : rewindProblems.cannot(this.kind));
      if (runningTurn(from) !== undefined) return fail(rewindProblems.busy(this.kind));
      const record = await client.history.read(threadId);
      if (!record.ok) return record;
      this.checked(threadId, record.value);
      const after = turnsAfter(record.value, turnId);
      if (after === null) return fail(rewindProblems.noTurn(this.kind));
      const kept = record.value.slice(0, record.value.length - after);
      if (!evenCut(record.value.slice(kept.length))) return fail(rewindProblems.uneven);
      const copy = await client.history.fork(threadId);
      if (!copy.ok) return copy;
      const id = copy.value.threadId;
      // Taken as the branch's, two tabs would share one conversation.
      if (this.threads.has(id) || id === threadId) return fail(`${this.title} gave the branch the id of a conversation that is open.`);
      // A turn started or edited meanwhile would be in the copy, and the wrong ones dropped.
      if (!sameTurns(record.value, copy.value.turns)) return fail(rewindProblems.copyDiffers(this.kind));
      let turns = copy.value.turns;
      if (after > 0) {
        const r = await client.history.rollback(id, after);
        if (!r.ok) return r;
        turns = r.value;
        if (!sameTurns(kept, turns)) return fail(rewindProblems.copyDiffers(this.kind));
      }
      if (this.ended) return fail(closedTab);
      this.threads.set(id, branchConversation(this.threads.get(threadId) ?? from, turns));
      this.had.add(id);
      this.cwds.set(id, this.cwds.get(threadId) ?? '');
      // Gone meanwhile: resumed on the next program, which a retry starts (`failed`).
      if (client === this.client) this.on.set(id, client);
      this.changed(id);
      return { ok: true, value: id };
    } finally {
      this.starts -= 1;
      this.stopIfUnused();
    }
  }

  /**
   * Drops the thread's last turn, `turnId`, from Codex's record (`thread/rollback`) and from
   * the tab: its prompt, edited, goes next. Only when it is the last in Codex's record too,
   * holds one prompt (`evenCut`), and no turn runs. `only`: it was the thread's only turn.
   */
  async dropLastTurn(threadId: string, turnId: string): Promise<Result<{ only: boolean }>> {
    const ok = await this.ready(threadId);
    if (!ok.ok) return ok;
    const client = this.client;
    const c = this.threads.get(threadId);
    if (c === undefined) return fail(closedTab);
    const history = client?.history;
    if (history == null) return fail(client === null ? `${this.title} stopped. Try again.` : rewindProblems.cannot(this.kind));
    if (runningTurn(c) !== undefined) return fail(rewindProblems.busy(this.kind));
    const record = await history.read(threadId);
    if (!record.ok) return record;
    this.checked(threadId, record.value);
    const after = turnsAfter(record.value, turnId);
    if (after === null) return fail(rewindProblems.noTurn(this.kind));
    if (after > 0 || this.threads.get(threadId)?.turns.at(-1)?.id !== turnId) return fail(rewindProblems.notLast);
    if (!evenCut(record.value.slice(-1))) return fail(rewindProblems.uneven);
    const r = await history.rollback(threadId, 1);
    if (r.ok) {
      this.apply(threadId, [{ kind: 'rolledBack', turnId }]);
      return { ok: true, value: { only: record.value.length === 1 } };
    }
    // Codex may have dropped it all the same, its answer lost or yet to come: its record says.
    // The tab changes only on that: unread (the program gone), it keeps the turn. Either way
    // it is read again at the next contact, for a drop that comes late.
    this.unsure.add(threadId);
    const now = await history.read(threadId);
    if (!now.ok) return fail(rewindProblems.unsure);
    if (!now.value.some((t) => t.id === turnId)) this.checked(threadId, now.value);
    return r;
  }

  /**
   * Codex's record of the thread, read: a tab that ends with turns it lacks follows it
   * (`lateDropped`), so a drop whose answer was lost or late isn't shown, or refused as
   * unknown, for good. Not while a turn runs: one begun since the read isn't in it.
   */
  private checked(threadId: string, record: readonly Turn[]): void {
    const c = this.threads.get(threadId);
    if (c === undefined || runningTurn(c) !== undefined) return;
    this.unsure.delete(threadId);
    const from = lateDropped(c.turns, record);
    if (from !== null) this.apply(threadId, [{ kind: 'rolledBack', turnId: from }]);
  }

  /** A thread whose drop failed (`unsure`), checked against Codex's record now; as it was when that can't be read. */
  private async check(threadId: string): Promise<void> {
    const history = this.client?.history;
    const c = this.threads.get(threadId);
    if (!this.unsure.has(threadId) || history == null || c === undefined || runningTurn(c) !== undefined) return;
    const record = await history.read(threadId);
    if (record.ok) this.checked(threadId, record.value);
  }

  /** A thread the app had (a tab from before), in its folder: resumed now, or when the program is back. */
  async openThread(threadId: string, cwd: string): Promise<Result<null>> {
    if (this.ended) return fail(closedTab);
    if (!this.threads.has(threadId)) {
      this.threads.set(threadId, emptyConversation);
      this.cwds.set(threadId, cwd);
      this.changed(threadId);
    }
    return this.ready(threadId);
  }

  /** Forgets a thread (the agent keeps it); the program ends with the last one. */
  closeThread(threadId: string): void {
    const c = this.threads.get(threadId);
    if (c === undefined) return;
    this.threads.delete(threadId);
    this.on.delete(threadId);
    this.had.delete(threadId);
    this.cwds.delete(threadId);
    this.over.delete(threadId);
    this.unsure.delete(threadId);
    // Left running, its turn would go on unseen, and stop at the first question nobody is shown.
    // The program stays for another tab, or for one starting.
    const turn = runningTurn(c);
    if (turn !== undefined && this.client !== null && (this.threads.size > 0 || this.starts > 0)) void this.client.interrupt(threadId, turn.id);
    this.client?.closeThread(threadId);
    this.stopIfUnused();
  }

  /**
   * A prompt: a new turn, or, while one runs, more for it where the agent takes that (Codex);
   * agy's client refuses it then. Returns the turn's id.
   */
  async send(threadId: string, text: string): Promise<SendOutcome> {
    const ok = await this.ready(threadId);
    if (!ok.ok) return ok;
    // Before a turn follows it: whether a drop that failed went through.
    await this.check(threadId);
    const client = this.client;
    const c = this.threads.get(threadId);
    if (c === undefined) return fail(closedTab);
    if (client === null) return fail(`${this.title} stopped before the prompt went. Send it again.`);
    const running = runningTurn(c)?.id ?? null;
    const r = await client.send(threadId, text, running);
    // The agent turned it down because the turn ended meanwhile: the prompt starts one.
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
    // Codex says so too (serverRequest/resolved), agy doesn't; the tab needn't wait for it.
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
    this.cwds.clear();
    this.over.clear();
    this.stop();
  }

  /** Why the thread won't go on by itself where another program would help, or null (`Stuck`). */
  stuck(threadId: string): Stuck | null {
    if (!this.threads.has(threadId) || this.over.has(threadId)) return null;
    if (this.current.kind === 'down' && this.downWhy === 'missing') return 'missing';
    return this.client?.stuck(threadId) ?? null;
  }

  /**
   * Start Again: the program ended and started afresh, every thread opened again on it. What
   * ran on it is cut off and what waited lost, as when it goes; an agy that can't load
   * sessions leaves them over.
   */
  restart(): void {
    // A start under way is already a new program; overtaken, its waiters would hear the tab closed.
    if (this.ended || !this.wanted || (this.client === null && this.connecting !== null)) return;
    const c = this.client;
    // A retry's start, or a load under way on `c`, is overtaken, and what it made ended.
    this.generation += 1;
    this.cancelRetry?.();
    this.cancelRetry = null;
    this.client = null;
    this.connecting = null;
    this.on.clear();
    this.resuming.clear();
    this.failures = 0;
    this.downWhy = null;
    if (c !== null) {
      this.deps.log(`${this.command} on ${this.host.name}: started again by the person`);
      c.close();
      if (c.lost !== null) for (const id of this.threadIds) this.over.set(id, c.lost);
      for (const id of this.threadIds) {
        this.apply(id, [{ kind: 'dropped' }]);
        const over = this.over.get(id);
        if (over !== undefined) this.say(id, over);
      }
    }
    this.kick();
    // Every thread over (an agy that can't load them): nothing to start.
    this.stopIfUnused();
  }

  /** Whether a tab's thread still needs the program: not one that is over. */
  private get wanted(): boolean { return this.threads.size > this.over.size; }

  private kick(): void {
    if (this.ended || !this.wanted || this.client !== null || this.connecting !== null) return;
    void this.connect();
  }

  /** With no tab that needs it and none starting: no program, no retry, and nothing kept of the last one's trouble. */
  private stopIfUnused(): void {
    if (!this.wanted && this.starts === 0) this.stop();
  }

  /** Connected, with this thread resumed on the connection. */
  private async ready(threadId: string): Promise<Result<null>> {
    // Not a program started for a thread no tab has.
    if (!this.threads.has(threadId)) return fail(closedTab);
    const over = this.over.get(threadId);
    if (over !== undefined) return fail(over);
    const c = await this.connect();
    // The start may have found the thread over, and stopped for it.
    if (!c.ok) return fail(this.over.get(threadId) ?? c.message);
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

  private async resume(client: AgentClient, threadId: string): Promise<Result<null>> {
    const r = await client.resumeThread(threadId, this.cwds.get(threadId) ?? '');
    if (!this.threads.has(threadId)) return fail(closedTab);
    if (client.closed) return fail(`${this.title} stopped before the conversation was open. Try again.`);
    if (!r.ok) {
      if (r.ended === true) this.over.set(threadId, r.message);
      // Told even when the note is already there (a second load that timed out): the tab may
      // be stuck again (`stuck`), with nothing else to say so.
      if (!this.say(threadId, r.message)) this.changed(threadId);
      // The last thread it was kept for may just have ended.
      if (r.ended === true) this.stopIfUnused();
      return fail(r.message);
    }
    this.on.set(threadId, client);
    // Before it is told: what the record brings isn't news.
    this.had.add(threadId);
    this.apply(threadId, [{ kind: client.replays ? 'reloaded' : 'resumed', turns: r.value }]);
    // A merge keeps the app's turns Codex hasn't: one a failed drop left is checked here.
    if (this.unsure.has(threadId)) this.checked(threadId, r.value);
    return { ok: true, value: null };
  }

  /** A note of trouble at the thread's end, once: not again on every reconnect and prompt. False: it was there. */
  private say(threadId: string, message: string): boolean {
    const last = this.threads.get(threadId)?.turns.at(-1)?.items.at(-1);
    if (last?.kind === 'note' && last.text === message) return false;
    this.apply(threadId, [{ kind: 'note', turnId: null, text: message, error: true }]);
    return true;
  }

  private connect(): Promise<Result<AgentClient>> {
    if (this.client !== null) return Promise.resolve({ ok: true, value: this.client });
    if (this.ended) return Promise.resolve(fail(closedTab));
    if (this.connecting === null) {
      const p: Promise<Result<AgentClient>> = this.start().finally(() => { if (this.connecting === p) this.connecting = null; });
      this.connecting = p;
    }
    return this.connecting;
  }

  private async start(): Promise<Result<AgentClient>> {
    this.cancelRetry?.();
    this.cancelRetry = null;
    const generation = this.generation;
    const stale = (): boolean => this.ended || generation !== this.generation;
    this.setState({ kind: 'starting' });
    // Asked again after each wait: the host may have dropped meanwhile.
    const up = (): boolean => this.host.up;
    if (!up()) return this.failed('hostDown', `${this.host.name} is not connected.`);
    let client: AgentClient;
    try {
      const child = await this.host.startAgent(this.kind);
      if (stale()) {
        if (child.ok) stopGroup(child.value);
        return fail(closedTab);
      }
      if (!child.ok) return this.failed(up() ? 'failed' : 'hostDown', child.message);
      const r = await connectAgent(this.kind, child.value, {
        appVersion: this.deps.appVersion, place: this.host.name, log: this.deps.log,
        conversation: (t) => this.threads.get(t) ?? null, loadMs: this.deps.loadMs, stopMs: this.deps.stopMs,
      });
      if (stale()) {
        if (r.ok) r.value.close();
        return fail(closedTab);
      }
      if (!r.ok) {
        const missing = r.message === agentMissingMessage(this.kind, this.host.name);
        if (missing) this.host.agentFound?.(this.kind, false);
        return this.failed(missing ? 'missing' : up() ? 'failed' : 'hostDown', r.message, missing ? null : r.lastWords ?? null);
      }
      client = r.value;
      this.host.agentFound?.(this.kind, true);
    } catch (e) {
      if (stale()) return fail(closedTab);
      return this.failed('failed', `${this.title} couldn't start: ${e instanceof Error ? e.message : String(e)}`);
    }
    this.client = client;
    this.since = this.deps.now();
    client.onEvents = (threadId, events) => { this.received(client, threadId, events); };
    client.onClose = (why) => { this.dropped(client, why); };
    // It may have gone already, before anything was listening.
    if (client.closed) {
      this.dropped(client, client.why ?? 'it ended');
      return fail(this.current.kind === 'down' ? this.current.message : `${this.title} stopped.`);
    }
    this.downWhy = null;
    this.setState({ kind: 'on', version: client.version });
    // Every open thread is resumed on the new connection, so its turns are there for the tab.
    await Promise.all(this.threadIds.map((id) => this.ready(id)));
    // It may have gone while they were, or been started again (`restart`).
    if (client !== this.client) return fail(this.current.kind === 'down' ? this.current.message : this.wanted ? this.restarted : closedTab);
    return { ok: true, value: client };
  }

  private received(client: AgentClient, threadId: string, events: readonly ConversationEvent[]): void {
    if (this.threads.has(threadId)) { this.apply(threadId, events); return; }
    // A thread no tab has (one closed while its turn ran): nobody would answer it.
    for (const e of events) {
      if (e.kind !== 'asked') continue;
      this.deps.log(`${this.command} on ${this.host.name}: denied a question from thread ${threadId}, which no tab has`);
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
    try { this.onChanged(threadId); } catch (e) { this.deps.log(`${this.command} link: ${String(e)}`); }
  }

  private dropped(client: AgentClient, why: string): void {
    if (client !== this.client) return;
    this.client = null;
    this.on.clear();
    if (this.deps.now() - this.since >= steadyMs) this.failures = 0;
    this.deps.log(`${this.command} on ${this.host.name} went: ${why}`);
    // Threads it took with it are over before anything is tried again: no program is started
    // only to learn that. One starting still gets its retry.
    if (client.lost !== null) for (const id of this.threadIds) this.over.set(id, client.lost);
    // The state first, so a tab told of its cut-off turn already shows why.
    this.failed(this.host.up ? 'failed' : 'hostDown', `${this.title} stopped: ${why}`, client.lastWords);
    for (const id of this.threadIds) {
      this.apply(id, [{ kind: 'dropped' }]);
      const over = this.over.get(id);
      if (over !== undefined) this.say(id, over);
    }
    this.stopIfUnused();
  }

  private failed(why: LinkFailure, message: string, words: string | null = null): { ok: false; message: string } {
    if (why === 'failed') this.failures += 1;
    this.downWhy = why;
    // A thread starting counts: it is resumed on the next program.
    const ms = (!this.wanted && this.starts === 0) || this.ended ? null : retryAfter(why, this.failures);
    this.cancelRetry?.();
    this.cancelRetry = null;
    this.setState({ kind: 'down', message, retrying: ms !== null, words });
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
    try { this.onState(); } catch (e) { this.deps.log(`${this.command} link: ${String(e)}`); }
  }
}
