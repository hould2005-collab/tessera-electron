// Agent tabs (M5): conversations with Codex or agy that the app draws beside a session's panes.
// They are kept in agent-tabs.json, and each host's are carried by one link to each agent's
// program there (src/host/agent-link.ts). The store shows them, and counts each as an agent for
// attention (src/core/agent-tabs.ts, `tabPane`).

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { isoSeconds } from '../core/logs';
import type { LinkState, SendOutcome } from '../core/agent-link';
import * as A from '../core/agent-tabs';
import type { Result } from '../core/cli';
import { agentTitles, emptyConversation, tabState, type AgentKind, type Conversation, type TabState } from '../core/conversation';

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
  /** `cwd`: the tab's folder, which agy loads a session with. */
  openThread(threadId: string, cwd: string): Promise<Result<null>>;
  closeThread(threadId: string): void;
  send(threadId: string, text: string): Promise<SendOutcome>;
  interrupt(threadId: string): Promise<Result<null>>;
  answer(threadId: string, key: string, approve: boolean): boolean;
  hostUp(): void;
  close(): void;
}

export interface ConversationsDeps {
  /** agent-tabs.json. */
  file: string;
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

const fail = (message: string): { ok: false; message: string } => ({ ok: false, message });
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
    const tab: A.AgentTab = { host, session, kind, number: A.nextNumber(this.all, host, session), threadId: started.value, title: '', folder };
    this.all = A.withTab(this.all, tab);
    this.save();
    this.tabChanged(tab);
    return { ok: true, value: tab };
  }

  /** A prompt for the tab; the first that goes names the tab. */
  async send(ref: A.TabRef, text: string): Promise<string | null> {
    return (await this.prompt(ref, text))?.message ?? null;
  }

  /** As `send`, saying too whether the agent was only busy (nothing sent, nothing wrong). */
  async prompt(ref: A.TabRef, text: string): Promise<{ message: string; busy: boolean } | null> {
    const tab = this.find(ref);
    const link = tab === undefined ? null : this.linkFor(tab.host, tab.kind);
    if (tab === undefined || link === null) return { message: closedTab, busy: false };
    if (text.trim() === '') return null;
    const r = await link.send(tab.threadId, text);
    if (!r.ok) return { message: r.message, busy: r.busy === true };
    const now = this.find(tab);
    if (now?.title === '') this.retitle(now, A.titleFrom(text));
    return null;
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
    if (this.all.tabs.some((t) => t.host === host && t.kind === kind)) this.d.changed();
  }

  private tabChanged(tab: A.AgentTab): void {
    const k = A.tabKey(tab);
    const c = this.conversation(tab);
    this.d.conversationChanged(tab);
    const summary = A.tabSummary(tab, c);
    if (this.summaries.get(k) !== summary) { this.summaries.set(k, summary); this.d.changed(); }
    const state = tabState(c);
    const joined = this.inAttention(tab) && !this.attending.has(k);
    if (joined) this.attending.add(k);
    if (this.states.get(k) !== state || joined) { this.states.set(k, state); this.d.statesChanged(tab.host); }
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
      await mkdir(file.slice(0, file.lastIndexOf('/')), { recursive: true });
      const part = `${file}.${String(process.pid)}.part`;
      await writeFile(part, text);
      await rename(part, file);
    }).catch((e: unknown) => { this.d.log(`couldn't save ${file}: ${String(e)}`); });
  }
}
