// Agent tabs (M5): conversations with Codex or agy that the app draws beside a session's panes.
// They are kept in agent-tabs.json, and each host's are carried by one link to each agent's
// program there (src/host/agent-link.ts). The store shows them, and counts each as an agent for
// attention (src/core/agent-tabs.ts, `tabPane`). A prompt sent while a tab's agent works waits
// in the tab's queue here (src/core/prompt-queue.ts), kept until the app quits.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { isoSeconds } from '../core/logs';
import type { LinkState, SendOutcome, Stuck } from '../core/agent-link';
import * as A from '../core/agent-tabs';
import type { Result } from '../core/cli';
import type { AgentPane } from '../core/agents';
import { agentTitles, emptyConversation, runningTurn, type AgentKind, type Conversation, type TabState } from '../core/conversation';
import { branchTitle, editedTitle, rewindRefused } from '../core/conversation-actions';
import * as Q from '../core/prompt-queue';

/** What the tabs need of an agent's link on a host: HostAgentLink, or a test's stand-in. */
export interface AgentLink {
  readonly state: LinkState;
  onChanged: (threadId: string) => void;
  onState: () => void;
  conversation(threadId: string): Conversation | null;
  /** Its history is in: from the agent's record, or it was started here. */
  loaded(threadId: string): boolean;
  /** Why the thread is over (its agent can't open it again), or null. */
  overWhy(threadId: string): string | null;
  startThread(cwd: string): Promise<Result<string>>;
  /** A new thread with this one's turns up to `turnId` (Codex); its id. */
  branchThread(threadId: string, turnId: string): Promise<Result<string>>;
  /** The thread's last turn, `turnId`, dropped from the agent's record and the tab (Codex). `only`: it was the only one. */
  dropLastTurn(threadId: string, turnId: string): Promise<Result<{ only: boolean }>>;
  /** `cwd`: the tab's folder, which agy loads a session with. */
  openThread(threadId: string, cwd: string): Promise<Result<null>>;
  closeThread(threadId: string): void;
  send(threadId: string, text: string): Promise<SendOutcome>;
  interrupt(threadId: string): Promise<Result<null>>;
  answer(threadId: string, key: string, approve: boolean): boolean;
  /** Why the thread won't go on by itself where starting the program again would help, or null. */
  stuck(threadId: string): Stuck | null;
  /** Start Again: the program ended and started afresh, its threads opened again. */
  restart(): void;
  hostUp(): void;
  close(): void;
}

export interface ConversationsDeps {
  /** agent-tabs.json. */
  file: string;
  /** Told before each write of the file (`DataStamp.saving`). */
  saving?: () => void;
  /** A link to the agent's program on the host; null when there's no such host. */
  link: (host: string, kind: AgentKind) => AgentLink | null;
  log: (line: string) => void;
  /** What the sidebar shows of the tabs changed: one came or went, its title, state or link. */
  changed: () => void;
  /** A tab's conversation changed: for the view that shows it. */
  conversationChanged: (tab: A.TabRef) => void;
  /** A tab of the host may have changed state, for attention. */
  statesChanged: (host: string) => void;
  /** The clock, in ms: for the name a file it can't read is kept under. */
  now: () => number;
}

/** A tab's queue, and what it waits on (src/core/prompt-queue.ts). */
interface TabQueue {
  /** Replaced, never changed in place: the page's rows are made again only when it is. */
  items: readonly Q.Queued[];
  /** The turn it waits on. */
  watch: string | null;
  /** A prompt on its way: sent (null) until the agent answers, then the turn it made, until that is seen. */
  going: { turnId: string | null } | null;
  /** The turn stopped so the first could go (Send Now, Antigravity). */
  afterStop: string | null;
  /** Why the last of it to go didn't. */
  problem: string | null;
  /** The agent may have taken the first (`unsure`): nothing goes on its own until the person says. */
  paused: boolean;
  /**
   * A branch being made, or the last turn being dropped for an edit: prompts wait, and no
   * other branch or edit starts, so the turns counted don't change. Not working, as nothing runs.
   */
  rewinding: boolean;
  view: Q.QueueView;
  viewOf: readonly Q.Queued[] | null;
}

const fail = (message: string): { ok: false; message: string } => ({ ok: false, message });
/** Prompts wait: one is on its way, or a branch or an edit is being made. */
const waits = (q: TabQueue): boolean => q.going !== null || q.rewinding;
const closedTab = 'That tab is closed.';
const linkKey = (host: string, kind: AgentKind): string => `${host}\n${kind}`;

export class Conversations {
  private all: A.AgentTabs = A.noAgentTabs();
  private readonly links = new Map<string, AgentLink>();
  /** Each tab's summary and state as last told, so only a change is passed on. */
  private readonly summaries = new Map<string, string>();
  private readonly states = new Map<string, TabState>();
  /** The tabs attention has been told of (`inAttention`), so it hears when one joins. */
  private readonly attending = new Set<string>();
  /** Each tab's queue, while it has one or a prompt on its way. */
  private readonly queues = new Map<string, TabQueue>();
  private queuedIds = 0;
  private saving: Promise<void> = Promise.resolve();
  private stopped = false;
  /** The file couldn't be read or put aside: it isn't written over. */
  private frozen = false;

  constructor(private readonly d: ConversationsDeps) {}

  /**
   * Reads the tabs kept from before, drops those of hosts that are gone, and opens the rest.
   * Returns a problem for the person when the file couldn't be read.
   */
  async load(hosts: readonly string[]): Promise<string | null> {
    let text: string | null = null;
    try {
      text = await readFile(this.d.file, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') {
        this.frozen = true;
        this.d.log(`couldn't read ${this.d.file}: ${String(e)}; it isn't written this time`);
        return 'Tessera couldn’t read its agent tabs, so it starts with none, and leaves the file as it is.';
      }
    }
    let problem: string | null = null;
    let kept = text === null ? A.noAgentTabs() : A.parseAgentTabs(text);
    if (kept === null) {
      // Not one this app reads (another version's?): kept aside rather than written over.
      const stamp = isoSeconds(new Date(this.d.now())).replaceAll(':', '-');
      const aside = `${this.d.file.replace(/\.json$/, '')} ${stamp} unreadable.json`;
      const moved = await rename(this.d.file, aside).then(() => true, (e: unknown) => { this.d.log(`couldn't keep ${this.d.file} aside: ${String(e)}`); return false; });
      this.frozen = !moved;
      this.d.log(`couldn't read ${this.d.file}${moved ? `; kept as ${aside}` : ''}`);
      problem = moved
        ? `Tessera couldn’t read its agent tabs, so it starts with none. The file is kept as “${aside.slice(aside.lastIndexOf('/') + 1)}”.`
        : 'Tessera couldn’t read its agent tabs, so it starts with none, and leaves the file as it is.';
      kept = A.noAgentTabs();
    }
    this.all = A.forHosts(kept, hosts);
    if (this.all !== kept) this.save();
    for (const t of this.all.tabs) this.open(t);
    return problem;
  }

  get tabs(): readonly A.AgentTab[] { return this.all.tabs; }

  tabsOf(host: string, session: string): A.AgentTab[] {
    return this.all.tabs.filter((t) => t.host === host && t.session === session);
  }

  find(ref: A.TabRef): A.AgentTab | undefined { return this.all.tabs.find((t) => A.sameTab(t, ref)); }

  /** The tab's conversation as the app has it (empty until its link has it). */
  conversation(tab: A.AgentTab): Conversation {
    return this.links.get(linkKey(tab.host, tab.kind))?.conversation(tab.threadId) ?? emptyConversation;
  }

  /** Why the tab's conversation is over, or null: nothing more will come of it. */
  over(tab: A.AgentTab): string | null {
    return this.links.get(linkKey(tab.host, tab.kind))?.overWhy(tab.threadId) ?? null;
  }

  linkState(tab: A.AgentTab): LinkState {
    return this.links.get(linkKey(tab.host, tab.kind))?.state ?? { kind: 'off' };
  }

  /** Why the tab's agent won't go on by itself, where Start Again would help, or null. */
  stuck(tab: A.AgentTab): Stuck | null {
    return this.links.get(linkKey(tab.host, tab.kind))?.stuck(tab.threadId) ?? null;
  }

  /**
   * The other tabs a new program for the tab would open again (its host's, of its agent, not
   * over), and how many of them are working.
   */
  sharing(tab: A.AgentTab): { others: number; running: number } {
    const link = this.links.get(linkKey(tab.host, tab.kind));
    const others = this.all.tabs.filter((t) => t.host === tab.host && t.kind === tab.kind && !A.sameTab(t, tab) && link?.overWhy(t.threadId) == null);
    return { others: others.length, running: others.filter((t) => runningTurn(this.conversation(t)) !== undefined).length };
  }

  /**
   * Start Again, from a stuck tab: its host's program for its agent ends and starts afresh,
   * every tab on it reloaded. Nothing for a tab that isn't stuck.
   */
  startAgain(ref: A.TabRef): string | null {
    const tab = this.find(ref);
    if (tab === undefined) return closedTab;
    const link = this.links.get(linkKey(tab.host, tab.kind));
    if (link === undefined || link.stuck(tab.threadId) === null) return null;
    this.d.log(`${agentTitles[tab.kind]} on ${tab.host} started again from tab ${A.tabSuffix(tab.kind, tab.number)} of ${tab.session}`);
    link.restart();
    return null;
  }

  /**
   * Whether attention counts the tab. Not until its history is in, so what it did before the
   * app started isn't news; nor once the app is quitting.
   */
  inAttention(tab: A.AgentTab): boolean {
    return !this.stopped && this.links.get(linkKey(tab.host, tab.kind))?.loaded(tab.threadId) === true;
  }

  /** A new tab in the session, its agent working in `folder`. Returns it, or why not. */
  async newTab(host: string, session: string, kind: AgentKind, folder: string): Promise<Result<A.AgentTab>> {
    const link = this.linkFor(host, kind);
    if (link === null) return fail(`There's no host ${host}.`);
    const started = await link.startThread(folder);
    if (!started.ok) return started;
    // The host may have gone while it started.
    if (this.links.get(linkKey(host, kind)) !== link) { link.closeThread(started.value); return fail('The host was removed.'); }
    return { ok: true, value: this.added({ host, session, kind, threadId: started.value, title: '', folder }) };
  }

  /**
   * Branch (Codex): a new tab in the tab's session with its conversation up to the turn, its
   * agent working in the same folder. Returns it, or why not.
   */
  async branch(ref: A.TabRef, turnId: string): Promise<Result<A.AgentTab>> {
    const tab = this.find(ref);
    const link = tab === undefined ? null : this.linkFor(tab.host, tab.kind);
    if (tab === undefined || link === null) return fail(closedTab);
    const q = this.queueFor(tab);
    const why = rewindRefused(tab.kind, this.conversation(tab), waits(q));
    if (why !== null) { this.tabChanged(tab); return fail(why); }
    const before = new Set(q.items.map((i) => i.id));
    q.rewinding = true;
    this.tabChanged(tab);
    let r: Result<string>;
    try {
      r = await link.branchThread(tab.threadId, turnId);
    } finally {
      // Made, failed or thrown: the queue goes on.
      if (this.queues.get(A.tabKey(tab)) === q) {
        q.rewinding = false;
        this.release(tab, link, q, before);
        this.tabChanged(tab);
      }
    }
    if (!r.ok) return r;
    if (this.links.get(linkKey(tab.host, tab.kind)) !== link) { link.closeThread(r.value); return fail('The host was removed.'); }
    const title = branchTitle(this.find(tab)?.title ?? tab.title);
    return { ok: true, value: this.added({ host: tab.host, session: tab.session, kind: tab.kind, threadId: r.value, title, folder: tab.folder }) };
  }

  /** A tab for a thread started or branched: the session's next number, kept, and told. */
  private added(t: Omit<A.AgentTab, 'number'>): A.AgentTab {
    const tab: A.AgentTab = { ...t, number: A.nextNumber(this.all, t.host, t.session) };
    this.all = A.withTab(this.all, tab);
    this.save();
    this.tabChanged(tab);
    return tab;
  }

  /**
   * The last turn's prompt, edited, in its place (Codex): the turn dropped from the agent's
   * record and the tab, then the text sent. Meanwhile another prompt waits in the queue, as one
   * sent while a prompt is on its way does. Returns why it didn't go, or null.
   */
  async editLast(ref: A.TabRef, turnId: string, text: string): Promise<string | null> {
    const tab = this.find(ref);
    const link = tab === undefined ? null : this.linkFor(tab.host, tab.kind);
    if (tab === undefined || link === null) return closedTab;
    if (text.trim() === '') return null;
    const q = this.queueFor(tab);
    const why = rewindRefused(tab.kind, this.conversation(tab), waits(q));
    if (why !== null) { this.tabChanged(tab); return why; }
    const before = new Set(q.items.map((i) => i.id));
    q.rewinding = true;
    q.problem = null;
    this.tabChanged(tab);
    let r: Result<{ only: boolean }> | undefined;
    try {
      r = await link.dropLastTurn(tab.threadId, turnId);
    } finally {
      // Thrown: the queue goes on, as after a drop that failed.
      if (r === undefined && this.queues.get(A.tabKey(tab)) === q) {
        q.rewinding = false;
        this.release(tab, link, q, before);
        this.tabChanged(tab);
      }
    }
    // The tab closed meanwhile.
    if (this.queues.get(A.tabKey(tab)) !== q) return r.ok ? closedTab : r.message;
    q.rewinding = false;
    if (!r.ok) {
      this.release(tab, link, q, before);
      this.tabChanged(tab);
      return r.message;
    }
    const sending = this.go(tab, link, q, this.queued(text), 'prompt');
    // The thread's only prompt names the tab, as its first did (a branch still marked as one).
    const now = this.find(tab);
    if (r.value.only && now !== undefined) this.retitle(now, editedTitle(now.title, text));
    return this.started(tab, sending);
  }

  /**
   * A prompt for the tab: now, or into its queue while a turn runs (`promptWaits`); one the
   * agent was too busy for waits there too. The first that goes names the tab. Returns why it
   * didn't go and isn't queued, or null.
   */
  async send(ref: A.TabRef, text: string): Promise<string | null> {
    const tab = this.find(ref);
    const link = tab === undefined ? null : this.linkFor(tab.host, tab.kind);
    if (tab === undefined || link === null) return closedTab;
    if (text.trim() === '') return null;
    const q = this.queueFor(tab);
    if (Q.promptWaits(this.conversation(tab), waits(q))) return this.enqueue(tab, q, text, false);
    return this.started(tab, this.go(tab, link, q, this.queued(text), 'prompt'));
  }

  /**
   * A prompt that doesn't wait for the turn (`tessera send --now`): Codex takes it into the
   * running turn; Antigravity's turn is stopped, and it goes once that is over.
   */
  async sendNow(ref: A.TabRef, text: string): Promise<string | null> {
    const tab = this.find(ref);
    const link = tab === undefined ? null : this.linkFor(tab.host, tab.kind);
    if (tab === undefined || link === null) return closedTab;
    if (text.trim() === '') return null;
    const q = this.queueFor(tab);
    const running = runningTurn(this.conversation(tab));
    // A prompt on its way has no turn to steer or stop yet: this one goes next.
    if (waits(q) && running === undefined) return this.enqueue(tab, q, text, true);
    if (tab.kind === 'codex' || running === undefined) return this.started(tab, this.go(tab, link, q, this.queued(text), 'prompt'));
    const full = this.enqueue(tab, q, text, true);
    // A stop already asked for sends the first, which this now is.
    return full ?? (q.afterStop === null ? this.stopFor(tab, link, q, running.id) : null);
  }

  /** What the page shows of the tab's queue: the same object until it changes. */
  queueView(tab: A.AgentTab): Q.QueueView { return this.queues.get(A.tabKey(tab))?.view ?? Q.noQueue; }

  /** Takes a prompt out of the tab's queue (Edit, Remove): its text, or null when it isn't there any more. */
  unqueue(ref: A.TabRef, id: number): string | null {
    const tab = this.find(ref);
    const q = tab === undefined ? undefined : this.queues.get(A.tabKey(tab));
    const item = q?.items.find((i) => i.id === id);
    if (tab === undefined || q === undefined || item === undefined) return null;
    // The stop asked for was for this one: another isn't sent in its place, and the queue holds after it.
    if (q.items[0] === item) q.afterStop = null;
    q.items = q.items.filter((i) => i !== item);
    q.problem = null;
    q.paused = false;
    this.tabChanged(tab);
    return item.text;
  }

  /**
   * Send Now on a queued prompt: Codex takes it into the running turn, or starts one; a running
   * Antigravity turn is stopped first. Nothing while one is on its way. Returns a problem the
   * queue's line doesn't say.
   */
  async sendQueuedNow(ref: A.TabRef, id: number): Promise<string | null> {
    const tab = this.find(ref);
    const link = tab === undefined ? null : this.linkFor(tab.host, tab.kind);
    const q = tab === undefined ? undefined : this.queues.get(A.tabKey(tab));
    const item = q?.items.find((i) => i.id === id);
    if (tab === undefined || link === null || q === undefined || item === undefined) return null;
    if (waits(q) || q.afterStop !== null) return null;
    q.paused = false;
    const running = runningTurn(this.conversation(tab));
    if (tab.kind !== 'codex' && running !== undefined) {
      q.items = [item, ...q.items.filter((i) => i !== item)];
      return this.stopFor(tab, link, q, running.id);
    }
    q.items = q.items.filter((i) => i !== item);
    return this.started(tab, this.go(tab, link, q, item, 'queue'));
  }

  /** The tab as attention sees it: working while a prompt of its queue is on its way. */
  pane(tab: A.AgentTab): AgentPane {
    return A.tabPane(tab, this.conversation(tab), this.going(tab));
  }

  async interrupt(ref: A.TabRef): Promise<string | null> {
    const tab = this.find(ref);
    const link = tab === undefined ? null : this.linkFor(tab.host, tab.kind);
    if (tab === undefined || link === null) return null;
    const r = await link.interrupt(tab.threadId);
    return r.ok ? null : r.message;
  }

  /** Approve (once) or Deny the question with `key`; a problem when it no longer waits. */
  answer(ref: A.TabRef, key: string, approve: boolean): string | null {
    const tab = this.find(ref);
    if (tab === undefined) return closedTab;
    const ok = this.linkFor(tab.host, tab.kind)?.answer(tab.threadId, key, approve) ?? false;
    return ok ? null : 'That question isn’t waiting any more.';
  }

  /** Closes the tab; the agent keeps the conversation. */
  close(ref: A.TabRef): void {
    const tab = this.find(ref);
    if (tab === undefined) return;
    this.all = A.withoutTab(this.all, tab);
    this.save();
    this.forgetTab(tab);
    this.d.changed();
    this.d.statesChanged(tab.host);
  }

  /** A session deleted or forgotten in the app takes its tabs. */
  sessionGone(host: string, session: string): void {
    const gone = this.tabsOf(host, session);
    if (gone.length === 0) return;
    this.all = A.withoutSession(this.all, host, session);
    this.save();
    for (const t of gone) this.forgetTab(t);
    this.d.changed();
    this.d.statesChanged(host);
  }

  /** The host listed its sessions: tabs of a session with no row (`rows`) have nowhere to show, and go. */
  sessionsListed(host: string, rows: ReadonlySet<string>): void {
    for (const s of A.sessionsGone(this.all, host, rows)) this.sessionGone(host, s);
  }

  /** A host removed takes its tabs, and ends its agents' programs. */
  hostGone(host: string): void {
    for (const [k, l] of this.links) {
      if (!k.startsWith(`${host}\n`)) continue;
      l.close();
      this.links.delete(k);
    }
    const gone = this.all.tabs.filter((t) => t.host === host);
    const was = this.all;
    this.all = A.withoutHost(this.all, host);
    if (gone.length > 0 || Object.keys(was.next).length !== Object.keys(this.all.next).length) this.save();
    for (const t of gone) this.forget(t);
    if (gone.length > 0) this.d.changed();
  }

  /** The host is connected (again): its agents' programs start for their tabs. Cheap when nothing is needed. */
  hostUp(host: string): void {
    for (const [k, l] of this.links) if (k.startsWith(`${host}\n`)) l.hostUp();
  }

  /** Quitting: every program ends; the tabs stay in the file. */
  async stop(): Promise<void> {
    this.stopped = true;
    for (const l of this.links.values()) l.close();
    this.links.clear();
    await this.saving;
  }

  async flushed(): Promise<void> { await this.saving; }

  private open(tab: A.AgentTab): void {
    const link = this.linkFor(tab.host, tab.kind);
    if (link === null) return;
    // Known from the start, as it is now: what it does next is news, what it did before isn't.
    this.tabChanged(tab);
    void link.openThread(tab.threadId, tab.folder).then((r) => {
      if (!r.ok) this.d.log(`${agentTitles[tab.kind]} tab ${A.tabSuffix(tab.kind, tab.number)} of ${tab.session}: ${r.message}`);
    });
  }

  private linkFor(host: string, kind: AgentKind): AgentLink | null {
    const k = linkKey(host, kind);
    const had = this.links.get(k);
    if (had !== undefined) return had;
    if (this.stopped) return null;
    const l = this.d.link(host, kind);
    if (l === null) return null;
    l.onChanged = (threadId) => { this.threadChanged(host, kind, threadId); };
    l.onState = () => { this.linkChanged(host, kind); };
    this.links.set(k, l);
    return l;
  }

  private threadChanged(host: string, kind: AgentKind, threadId: string): void {
    for (const t of this.all.tabs) if (t.host === host && t.kind === kind && t.threadId === threadId) this.tabChanged(t);
  }

  /** A link's state shows on each of its tabs. */
  private linkChanged(host: string, kind: AgentKind): void {
    const tabs = this.all.tabs.filter((t) => t.host === host && t.kind === kind);
    if (tabs.length > 0) this.d.changed();
    // A turn its program made but never told of won't come now: the queue isn't left waiting for it.
    for (const t of tabs) {
      const q = this.queues.get(A.tabKey(t));
      if (q?.going?.turnId === undefined || q.going.turnId === null) continue;
      q.going = null;
      this.tabChanged(t);
    }
  }

  private tabChanged(tab: A.AgentTab): void {
    const k = A.tabKey(tab);
    const c = this.conversation(tab);
    const q = this.queues.get(k);
    if (q !== undefined) this.queueOn(tab, q, c);
    this.d.conversationChanged(tab);
    const going = this.going(tab);
    const summary = A.tabSummary(tab, c, going, this.stuck(tab));
    if (this.summaries.get(k) !== summary) { this.summaries.set(k, summary); this.d.changed(); }
    const state = Q.queuedState(c, going);
    const joined = this.inAttention(tab) && !this.attending.has(k);
    if (joined) this.attending.add(k);
    if (this.states.get(k) !== state || joined) { this.states.set(k, state); this.d.statesChanged(tab.host); }
  }

  private going(tab: A.AgentTab): boolean { return (this.queues.get(A.tabKey(tab))?.going ?? null) !== null; }

  private queueFor(tab: A.AgentTab): TabQueue {
    const k = A.tabKey(tab);
    const had = this.queues.get(k);
    if (had !== undefined) return had;
    const q: TabQueue = { items: [], watch: null, going: null, afterStop: null, problem: null, paused: false, rewinding: false, view: Q.noQueue, viewOf: null };
    this.queues.set(k, q);
    return q;
  }

  private queued(text: string): Q.Queued { this.queuedIds += 1; return { id: this.queuedIds, text }; }

  /** Into the queue, at its end or (`first`) its start; a problem when it is full. */
  private enqueue(tab: A.AgentTab, q: TabQueue, text: string, first: boolean): string | null {
    if (q.items.length >= Q.maxQueued) return Q.queueFull;
    const item = this.queued(text);
    q.items = first ? [item, ...q.items] : [...q.items, item];
    this.tabChanged(tab);
    return null;
  }

  /** A send begun (`go`, its prompt on its way already): told, then awaited. */
  private async started(tab: A.AgentTab, sending: Promise<string | null>): Promise<string | null> {
    this.tabChanged(tab);
    return sending;
  }

  /**
   * Sends a prompt, as on its way until the agent answers. One from the queue that doesn't go
   * is put back first, and the queue holds, saying why; so is a prompt the agent was busy for.
   * Returns why any other didn't go.
   */
  private async go(tab: A.AgentTab, link: AgentLink, q: TabQueue, item: Q.Queued, from: 'queue' | 'prompt'): Promise<string | null> {
    q.going = { turnId: null };
    q.problem = null;
    const r = await link.send(tab.threadId, item.text);
    const k = A.tabKey(tab);
    // The tab closed meanwhile: nothing to put back into.
    if (this.queues.get(k) !== q) return r.ok ? null : r.message;
    q.going = r.ok ? { turnId: r.value } : null;
    const keep = !r.ok && (from === 'queue' || r.busy === true);
    if (keep) {
      q.items = from === 'queue' ? [item, ...q.items] : [...q.items, item];
      // Sent again on its own, one the agent took would run twice.
      q.paused = r.unsure === true;
      q.problem = q.paused ? Q.maybeTaken(r.message) : r.message;
    }
    const now = this.find(tab);
    if (r.ok && now?.title === '') this.retitle(now, A.titleFrom(item.text));
    else if (now !== undefined) this.tabChanged(now);
    return r.ok || keep ? null : r.message;
  }

  /**
   * A branch or an edit's drop over: a prompt sent meanwhile waited only for it, and goes now,
   * as it would have then; the queue goes on after its turn. One queued before stays as it was.
   */
  private release(tab: A.AgentTab, link: AgentLink, q: TabQueue, before: ReadonlySet<number>): void {
    const first = q.items.find((i) => !before.has(i.id));
    if (first === undefined || q.paused || runningTurn(this.conversation(tab)) !== undefined) return;
    q.items = q.items.filter((i) => i !== first);
    void this.go(tab, link, q, first, 'queue');
  }

  /** Stops Antigravity's running turn, for the queue's first to go once it has (`afterStop`). */
  private async stopFor(tab: A.AgentTab, link: AgentLink, q: TabQueue, turnId: string): Promise<string | null> {
    q.afterStop = turnId;
    q.watch = turnId;
    q.problem = null;
    this.tabChanged(tab);
    const r = await link.interrupt(tab.threadId);
    if (r.ok || q.afterStop !== turnId) return null;
    q.afterStop = null;
    const now = this.find(tab);
    if (now !== undefined) this.tabChanged(now);
    return r.message;
  }

  /** The queue as the conversation now stands: what it waits on, the first sent when that is over, and the page's view. */
  private queueOn(tab: A.AgentTab, q: TabQueue, c: Conversation): void {
    const seen = q.going?.turnId;
    if (seen !== undefined && seen !== null && c.turns.some((t) => t.id === seen)) q.going = null;
    const step = Q.queueStep(c, q.watch, q.afterStop, waits(q));
    if (q.afterStop !== null && step.watch !== q.afterStop) q.afterStop = null;
    // A turn waited on is over: what went wrong while it ran is no longer why the queue waits.
    if (q.watch !== null && step.watch !== q.watch && !q.paused) q.problem = null;
    q.watch = step.watch;
    const link = this.links.get(linkKey(tab.host, tab.kind));
    const first = q.items[0];
    if (step.send && !q.paused && first !== undefined && link !== undefined) {
      q.items = q.items.slice(1);
      void this.go(tab, link, q, first, 'queue');
    }
    if (q.items.length === 0 && !waits(q) && q.afterStop === null) { this.queues.delete(A.tabKey(tab)); return; }
    const held = q.items.length > 0 && (q.paused || (q.watch === null && !waits(q) && q.afterStop === null));
    const note = Q.queueNote(c, tab.kind, { held, afterStop: q.afterStop !== null, problem: q.problem });
    const sending = waits(q) || q.afterStop !== null;
    const rows = q.viewOf === q.items ? q.view.rows : q.items.map((i) => ({ id: i.id, text: Q.queuePreview(i.text) }));
    if (rows !== q.view.rows || note !== q.view.note || sending !== q.view.sending) q.view = { rows, note, sending };
    q.viewOf = q.items;
  }

  private retitle(tab: A.AgentTab, title: string): void {
    this.all = { ...this.all, tabs: this.all.tabs.map((t) => (A.sameTab(t, tab) ? { ...t, title } : t)) };
    this.save();
    const now = this.find(tab);
    if (now !== undefined) this.tabChanged(now);
  }

  /** The tab's thread is let go; its program ends with the last one. */
  private forgetTab(tab: A.AgentTab): void {
    this.links.get(linkKey(tab.host, tab.kind))?.closeThread(tab.threadId);
    this.forget(tab);
  }

  private forget(tab: A.AgentTab): void {
    this.queues.delete(A.tabKey(tab));
    this.summaries.delete(A.tabKey(tab));
    this.states.delete(A.tabKey(tab));
    this.attending.delete(A.tabKey(tab));
  }

  /** Writes agent-tabs.json (in order, whole: a new file renamed over the old). */
  private save(): void {
    if (this.frozen) return;
    const text = A.agentTabsText(this.all);
    const file = this.d.file;
    this.saving = this.saving.then(async () => {
      this.d.saving?.();
      await mkdir(file.slice(0, file.lastIndexOf('/')), { recursive: true });
      const part = `${file}.${String(process.pid)}.part`;
      await writeFile(part, text);
      await rename(part, file);
    }).catch((e: unknown) => { this.d.log(`couldn't save ${file}: ${String(e)}`); });
  }
}
