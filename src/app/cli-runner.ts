// Carries out what `tessera` asks: 0.2's CLIRunner. Parsing and targets are in core/cli.ts,
// what a caller may reach in core/scope.ts. It leaves what the person is looking at alone,
// except for `go`, `open` and --go, and answers with problems instead of showing them.
//
// The caller is known by the socket the request came in on, never by what it posts. Every
// argument that names a session, pane or file is checked before anything runs, lists cover only
// the hosts the caller may see, and a `wait` checks again as it goes, so taking full access
// away or removing the host ends it.

import type { AgentPane } from '../core/agents';
import { isTabPane, tabNumberOf, type AgentTab, type TabRef } from '../core/agent-tabs';
import * as C from '../core/cli';
import { conversationJSON, conversationMarkdown } from '../core/conversation-text';
import { isReady } from '../core/connection';
import { commandNote } from '../core/logs';
import { ScreenWait, watchedScreen, type ScreenUntil } from '../core/pane-watch';
import { utf8Encode } from '../core/utf8';
import { callerFor, checkScope, mayReach, pathFor, refusal, removedHost, resolveFor, visibleHosts, type Caller, type ScopeHost } from '../core/scope';
import { displayPathForName, nameForDisplayPath } from '../core/session-name';
import type { SessionItem, SessionRef } from '../core/store-rules';
import { isStream, type Answer, type Asked, type CLIStream } from '../host/command-server';
import { firstPane, type WatchEnd } from '../core/holder';
import type { Host } from '../host/host';
import type { Store } from './store';

export async function runCLI(store: Store, a: Asked): Promise<Answer> {
  const caller = callerFor(a.socket, scopeHosts(store.hosts));
  const reply = caller === null ? C.replyRefused(removedHost) : await answer(new Context(store, a, caller));
  const note = (status: number, body: string) => commandNote(placeName(store, a.socket, caller), a.request.via === a.socket ? null : a.request.via, a.request.args, status, body);
  if (!isStream(reply)) { store.note(note(reply.status, reply.body)); return reply; }
  // A stream is logged as it ends, with how.
  return {
    stream: async (out) => {
      const end = await reply.stream(out);
      store.note(`${note(200, '')}, then exit ${String(end.status)}${end.message === '' ? '' : `: ${end.message}`}`);
      return end;
    },
  };
}

async function answer(c: Context): Promise<Answer> {
  const parsed = C.parseCLI(c.request.args);
  if (!parsed.ok) return C.replyUsage(parsed.message);
  const no = checkScope(c.caller, parsed.value.command, c.cliHosts);
  if (no !== null) return C.replyRefused(no);
  try {
    return await run(parsed.value, c);
  } catch (e) {
    if (e instanceof Refused) return e.reply;
    throw e;
  }
}

const scopeHosts = (hosts: readonly Host[]): ScopeHost[] => hosts.map((h) => ({ id: h.id, local: h.isLocal, fullAccess: h.config.fullAccess }));

/** commands.log's name for the caller: its host, by its socket. */
function placeName(store: Store, socket: string, caller: Caller | null): string {
  const h = caller?.host == null ? undefined : store.hosts[caller.host];
  return h?.name ?? (socket === 'mac' ? 'This Mac' : socket);
}

/** A reply in place of a value, thrown to the top of `run`. */
class Refused extends Error {
  constructor(readonly reply: C.CLIReply) { super(reply.body); }
}
const refuse = (r: C.CLIReply): never => { throw new Refused(r); };

interface Row { ref: SessionRef; h: Host; item: SessionItem }

/** Where the command ran, and the sessions it may name. */
class Context {
  readonly request: C.CLIRequest;
  readonly hosts: readonly Host[];
  /** The host `tessera` ran on; null on this Mac when it isn't one of the hosts. */
  readonly host: Host | null;
  readonly rows: Row[];
  readonly cliHosts: C.CLIHost[];
  readonly cliSessions: C.CLISession[];
  readonly place: C.Place;
  /** The session and pane it ran in, as its script said (`ranIn`). */
  readonly ran: { session: string; pane: string };

  constructor(readonly store: Store, readonly asked: Asked, readonly caller: Caller) {
    this.request = asked.request;
    this.hosts = [...store.hosts];
    this.host = caller.host === null ? null : this.hosts[caller.host] ?? null;
    // In the sidebar's order: favourites first.
    const items = new Map(this.hosts.map((h) => [h.id, { h, byName: new Map(store.items(h).map((it) => [it.name, it])) }]));
    this.rows = store.allRefs().flatMap((ref) => {
      const x = items.get(ref.host);
      const item = x?.byName.get(ref.name);
      return x === undefined || item === undefined ? [] : [{ ref, h: x.h, item }];
    });
    this.cliHosts = this.hosts.map((h) => ({ name: h.name, home: h.home }));
    this.cliSessions = this.rows.map((r) => ({ host: this.hosts.indexOf(r.h), name: r.ref.name }));
    const live = this.host?.live ?? [];
    this.ran = C.ranIn(this.request, (name) => live.find((x) => x.name === name && !x.exited)?.holder ?? null);
    this.place = C.place(caller.host, this.ran.session, this.request.cwd === '' ? null : this.request.cwd);
  }

  get cwd(): string | null { return this.place.cwd; }

  /** The session it ran in, when Tessera knows it. */
  get session(): string | null {
    const s = this.place.session;
    return s !== null && this.cliSessions.some((x) => x.name === s && x.host === this.place.host) ? s : null;
  }

  visible(h: Host): boolean { return visibleHosts(this.caller, this.hosts.length).includes(this.hosts.indexOf(h)); }

  id(ref: SessionRef, pane: number | null = null, tab: C.TabName | null = null): string {
    const i = this.hosts.findIndex((h) => h.id === ref.host);
    const h = this.cliHosts[i];
    return h === undefined ? ref.name : C.targetID(h, ref.name, pane, tab);
  }

  /** An agent tab's id: "server:~/x@codex-2". */
  tabID(t: AgentTab): string { return this.id({ host: t.host, name: t.session }, null, { kind: t.kind, number: t.number }); }

  resolve(text: string): { ref: SessionRef; h: Host; pane: number | null; tab: C.TabName | null } {
    const r = resolveFor(this.caller, text, this.cliHosts, this.cliSessions, this.place);
    if (!r.ok) return refuse(C.replyNotFound(r.message));
    const row = this.rows[r.value.session];
    const h = row === undefined ? undefined : this.store.host(row.ref.host);
    if (row === undefined || h === undefined) return refuse(C.replyNotFound('That host is gone.'));
    return { ref: row.ref, h, pane: r.value.pane, tab: r.value.tab };
  }

  /** The agent tab a target names (M5); a pane, or none, is refused. */
  tab(text: string): { ref: SessionRef; h: Host; tab: AgentTab } {
    const { ref, h, pane, tab } = this.resolve(text);
    if (tab === null) return refuse(C.replyUsage(`${this.id(ref, pane)} isn't a conversation: their ids end in @codex-N or @agy-N (\`tessera agents\` lists them).`));
    return { ref, h, tab: this.tabNamed(ref, tab) };
  }

  tabNamed(ref: SessionRef, name: C.TabName): AgentTab {
    const t = this.store.conversations.find({ host: ref.host, session: ref.name, number: name.number });
    if (t?.kind !== name.kind) return refuse(C.replyNotFound(`${this.id(ref, null, name)} isn't a conversation Tessera has.`));
    return t;
  }

  /** The pane a target means: the one it names, else its session's only agent. */
  pane(text: string): { ref: SessionRef; h: Host; pane: number } {
    const { ref, h, pane, tab } = this.resolve(text);
    if (tab !== null) refuse(C.replyUsage(`${this.id(ref, null, tab)} is a conversation, not a pane: send, read, wait, approve, deny and interrupt take it.`));
    if (!isReady(h.state)) refuse(C.replyFailed(`${h.name} isn't connected.`));
    if (h.status(ref.name) !== 'running') refuse(C.replyFailed(`${this.id(ref)} isn't running.`));
    if (pane !== null) return { ref, h, pane };
    const agents = h.agents.get(ref.name) ?? [];
    const only = agents.length === 1 ? agents[0] : undefined;
    if (only !== undefined) return { ref, h, pane: only.paneID };
    if (agents.length === 0) return refuse(C.replyNotFound(`${this.id(ref)} has no agent: name a pane, as in ${this.id(ref, firstPane(h.holderOf(ref.name)))}.`));
    const ids = agents.map((x) => this.id(ref, x.paneID)).join(', ');
    return refuse(C.replyNotFound(`${this.id(ref)} has ${String(agents.length)} agents: ${ids}. Say which.`));
  }

  /** What an argument stands for: "-" is what was piped in. */
  text(s: string): string { return s === '-' ? (this.request.stdin ?? '') : s; }

  /**
   * The host a path names ("server:~/x"), else the one `tessera` ran on, else (This Mac with no
   * entry) the first connected; with the folder relative paths start from.
   */
  hostAndPath(arg: string): { h: Host | null; path: string; base: string | null } {
    const first = this.hosts.findIndex((h) => isReady(h.state));
    const r = pathFor(this.caller, arg, this.cliHosts, first < 0 ? null : first);
    if (!r.ok) return refuse(C.replyRefused(r.message));
    const h = r.value.host === null ? null : this.hosts[r.value.host] ?? null;
    return { h, path: r.value.path, base: r.value.relative ? this.cwd : null };
  }

  ready(h: Host | null, what: string): Host {
    if (h === null) return refuse(C.replyFailed(`No host to ${what} on.`));
    if (!isReady(h.state)) refuse(C.replyFailed(`${h.name} isn't connected.`));
    return h;
  }

  /**
   * Why the caller may no longer reach `h` (full access taken away, the host or the caller's
   * own host removed), or null. Asked again while a request goes on.
   */
  stillAllowed(h: Host): string | null {
    const hosts = this.store.hosts;
    const now = callerFor(this.asked.socket, scopeHosts(hosts));
    if (now === null) return removedHost;
    const i = hosts.indexOf(h);
    if (i < 0) return 'That host is gone.';
    if (mayReach(now, i)) return null;
    const own = now.host === null ? undefined : hosts[now.host];
    return own === undefined ? removedHost : refusal(own.name);
  }
}

async function run(inv: C.CLIInvocation, c: Context): Promise<Answer> {
  const m = c.store;
  const json = inv.json;
  const cmd = inv.command;
  switch (cmd.kind) {
    case 'help':
      return C.replyOK(C.helpText(cmd.command));

    case 'context': {
      const entry = c.place.host === null ? undefined : c.cliHosts[c.place.host];
      const session = c.session;
      const pane = C.swiftInt(c.ran.pane);
      const ctx: C.Context = {
        host: c.host?.name ?? null,
        session: entry !== undefined && session !== null ? C.targetID(entry, session) : null,
        pane: entry !== undefined && session !== null && pane !== null ? C.targetID(entry, session, pane) : null,
        cwd: c.cwd, app: m.appName, access: c.caller.full ? 'all hosts' : 'this host',
      };
      return C.replyOK(json ? C.prettyJSON(ctx) : C.contextText(ctx));
    }

    case 'sessions': {
      const rows: C.SessionRow[] = c.rows.filter((r) => c.visible(r.h)).map(({ ref, h, item }) => ({
        id: c.id(ref), host: h.name, folder: item.displayPath,
        status: isReady(h.state) ? item.status : 'offline',
        agents: (h.agents.get(ref.name) ?? []).map((a) => ({ pane: a.paneID, agent: a.agent, state: C.stateName(m.agentView(h, a).state) })),
      }));
      return C.replyOK(json ? C.prettyJSON(rows) : C.sessionsText(rows));
    }

    case 'agents': {
      const row = (a: AgentPane, h: Host, id: string, agent: string): C.AgentRow => {
        const v = m.agentView(h, a);
        return { id, agent, state: C.stateName(v.state), waiting: v.waiting, since: C.iso(v.since), label: a.label, message: a.message };
      };
      const tabRow = (t: AgentTab, h: Host): C.AgentRow => row(m.conversations.pane(t), h, c.tabID(t), t.kind);
      const rows: C.AgentRow[] = [];
      if (cmd.waiting) {
        // Panes and conversations together, most urgent first.
        for (const [a, h] of m.waitingAgents()) {
          if (!c.visible(h)) continue;
          const t = isTabPane(a.paneID) ? m.conversations.find({ host: h.id, session: a.session, number: tabNumberOf(a.paneID) }) : undefined;
          rows.push(t !== undefined ? tabRow(t, h) : row(a, h, c.id({ host: h.id, name: a.session }, a.paneID), a.agent));
        }
      } else {
        // In the sidebar's order: each session's panes, then its conversations (which need no running session).
        const panes = m.allAgents();
        for (const r of c.rows) {
          if (!c.visible(r.h)) continue;
          for (const [a, h] of panes) if (h === r.h && a.session === r.ref.name) rows.push(row(a, h, c.id(r.ref, a.paneID), a.agent));
          for (const t of m.conversations.tabsOf(r.h.id, r.ref.name)) rows.push(tabRow(t, r.h));
        }
      }
      return C.replyOK(json ? C.prettyJSON(rows) : C.agentsText(rows, m.now()));
    }

    case 'go': {
      const { ref, h, pane, tab } = c.resolve(cmd.target);
      if (tab !== null) { m.showTab(ref, c.tabNamed(ref, tab).number); return C.replyOK(); }
      const problem = await m.startQuietly(ref);
      if (problem !== null) return C.replyFailed(problem);
      const a = pane === null ? undefined : h.agents.get(ref.name)?.find((x) => x.paneID === pane);
      if (a !== undefined) {
        m.focus(a, h);
      } else {
        m.showTerminal(ref);
        if (pane !== null) await h.focusPane(ref.name, pane);
      }
      return C.replyOK();
    }

    case 'open': {
      const { h: found, path, base } = c.hostAndPath(cmd.target);
      const h = c.ready(found, 'open it');
      const problem = await m.openFile(path, h, base, h === c.host ? c.session : null);
      return problem === null ? C.replyOK() : C.replyFailed(problem);
    }

    case 'new': {
      const { h: found, path, base } = c.hostAndPath(cmd.folder);
      const h = c.ready(found, 'start it');
      const r = await h.resolveFolder(C.absolutePath(path, h.home, base));
      if (!r.ok) return C.replyFailed(r.message);
      const ref = { host: h.id, name: nameForDisplayPath(r.value) };
      m.remember(r.value, h.id, cmd.go);
      if (cmd.agent !== null) {
        // A conversation needs the folder's row, not its session running.
        const t = await m.addConversation(ref, cmd.agent, { show: cmd.go });
        return t.ok ? C.replyOK(c.id(ref, null, { kind: cmd.agent, number: t.value })) : C.replyFailed(t.message);
      }
      const problem = await m.startQuietly(ref);
      if (problem !== null) return C.replyFailed(problem);
      if (cmd.go) m.showTerminal(ref);
      return C.replyOK(c.id(ref));
    }

    case 'tab': {
      let ref: SessionRef, h: Host;
      if (cmd.in !== null) {
        const named = c.resolve(cmd.in);
        if (named.tab !== null) return C.replyUsage("tessera tab: that's a conversation; --in takes a session.");
        ({ ref, h } = named);
      } else {
        const session = c.session;
        if (c.host === null || session === null) return C.replyUsage("tessera tab: this terminal isn't in a session Tessera shows; name one with --in.");
        ref = { host: c.host.id, name: session };
        h = c.host;
      }
      c.ready(h, 'start it');
      const agent = cmd.agent ?? m.agentForTab(h);
      if (agent === null) return C.replyFailed(`No agent is installed on ${h.name}.`);
      // An agent starting another doesn't change which one ⌘T starts.
      const r = await m.addAgentTab(ref, agent, { prompt: cmd.prompt === null ? null : c.text(cmd.prompt), remember: false, show: cmd.go });
      return r.ok ? C.replyOK(c.id(ref, r.value)) : C.replyFailed(r.message);
    }

    case 'send': {
      if (c.resolve(cmd.target).tab !== null) {
        const { tab } = c.tab(cmd.target);
        if (!cmd.enter) return C.replyUsage("tessera send: --no-enter is for panes; a conversation's prompt always goes.");
        const text = c.text(cmd.text);
        if (text.trim() === '') return C.replyUsage('tessera send: nothing to send.');
        const problem = await (cmd.now ? m.conversations.sendNow(tab, text) : m.conversations.send(tab, text));
        return problem === null ? C.replyOK() : C.replyFailed(problem);
      }
      if (cmd.now) return C.replyUsage("tessera send: --now is for a conversation's prompt.");
      const { ref, h, pane } = c.pane(cmd.target);
      const problem = await h.send(ref.name, pane, c.text(cmd.text), cmd.enter);
      return problem === null ? C.replyOK() : C.replyFailed(problem);
    }

    case 'read': {
      if (c.resolve(cmd.target).tab !== null) {
        const { tab } = c.tab(cmd.target);
        if (cmd.lines !== null || cmd.full || cmd.ansi) return C.replyUsage('tessera read: --lines, --full and --ansi are for panes.');
        const conv = m.conversations.conversation(tab);
        return C.replyOK(json ? C.prettyJSON(conversationJSON(conv)) : conversationMarkdown(conv, tab.kind, { id: c.tabID(tab) }));
      }
      if (json) return C.replyUsage('tessera read: --json is for conversations.');
      const { ref, h, pane } = c.pane(cmd.target);
      const r = await h.screen(ref.name, pane, { full: cmd.full, ansi: cmd.ansi });
      return r.ok ? C.replyOK(C.screen(r.value, cmd.lines)) : C.replyFailed(r.message);
    }

    case 'wait': {
      if (c.resolve(cmd.target).tab !== null) {
        const { h, tab } = c.tab(cmd.target);
        if (cmd.until.kind !== 'agent') return C.replyUsage('tessera wait: --quiet and --match are for panes.');
        return waitForTab(c, h, tab, cmd.timeout);
      }
      const { ref, h, pane } = c.pane(cmd.target);
      const until = cmd.until;
      if (until.kind === 'agent') return waitForAgent(c, h, ref, pane, cmd.timeout);
      return waitForScreen(c, h, ref, pane, until, cmd.timeout);
    }

    case 'keys': {
      const { ref, h, pane } = c.pane(cmd.target);
      const problem = await h.keys(ref.name, pane, cmd.keys);
      return problem === null ? C.replyOK() : C.replyFailed(problem);
    }

    case 'type': {
      const { ref, h, pane } = c.pane(cmd.target);
      const problem = await h.typeText(ref.name, pane, c.text(cmd.text));
      return problem === null ? C.replyOK() : C.replyFailed(problem);
    }

    case 'write': {
      const { ref, h, pane } = c.pane(cmd.target);
      const bytes = cmd.data === '-' ? (c.request.stdinBytes ?? utf8Encode(c.request.stdin ?? '')) : utf8Encode(cmd.data);
      const problem = await h.writeBytes(ref.name, pane, bytes);
      return problem === null ? C.replyOK() : C.replyFailed(problem);
    }

    case 'watch': {
      const { ref, h, pane } = c.pane(cmd.target);
      return watchPane(c, h, ref, pane, cmd.ansi);
    }

    case 'seen': {
      if (cmd.target === null) { m.markAllSeen(c.hosts.filter((h) => c.visible(h))); return C.replyOK(); }
      const { ref, h, pane, tab } = c.resolve(cmd.target);
      if (tab !== null) { m.markAgentSeen(h, m.conversations.pane(c.tabNamed(ref, tab))); return C.replyOK(); }
      const agents = (h.agents.get(ref.name) ?? []).filter((a) => pane === null || a.paneID === pane);
      if (agents.length === 0) return C.replyNotFound(`${c.id(ref, pane)} has no agent.`);
      for (const a of agents) m.markAgentSeen(h, a);
      return C.replyOK();
    }

    case 'answer': {
      const { tab } = c.tab(cmd.target);
      const problem = m.conversations.answer(tab, cmd.key, cmd.approve);
      return problem === null ? C.replyOK() : C.replyFailed(problem);
    }

    case 'interrupt': {
      const { tab } = c.tab(cmd.target);
      const problem = await m.conversations.interrupt(tab);
      return problem === null ? C.replyOK() : C.replyFailed(problem);
    }

    case 'quit': case 'delete': {
      const deleting = cmd.kind === 'delete';
      const { ref, h, pane, tab } = c.resolve(cmd.session);
      if (pane !== null || tab !== null) return C.replyUsage(`tessera ${cmd.kind}: that's ${tab !== null ? 'a conversation' : 'a pane'}; it takes a session.`);
      if (!isReady(h.state)) return C.replyFailed(`${h.name} isn't connected.`);
      if (h.status(ref.name) === 'closed') {
        const path = displayPathForName(ref.name);
        if (!deleting || path === null) return C.replyFailed(`${c.id(ref)} isn't running.`);
        // Nothing runs there: only the remembered folder is left to forget.
        m.forget(path, h.id);
        return C.replyOK();
      }
      const problem = deleting ? await m.deleteSession(ref) : await m.quitSession(ref);
      return problem === null ? C.replyOK() : C.replyFailed(problem);
    }
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Waits on the agent polls the host already runs (every 2 seconds) until `AgentWait` says it
 * is over, the time is up, the caller has gone, or it may no longer reach the host.
 */
async function waitForAgent(c: Context, h: Host, ref: SessionRef, pane: number, timeout: number): Promise<C.CLIReply> {
  const m = c.store;
  const id = c.id(ref, pane);
  const current = (): AgentPane | undefined => h.agents.get(ref.name)?.find((x) => x.paneID === pane);
  const start = m.now();
  const watch = new C.AgentWait(start, current()?.state ?? null);
  for (;;) {
    const no = c.stillAllowed(h);
    if (no !== null) return C.replyRefused(no);
    const a = current();
    const outcome = watch.step(a?.state ?? null, a?.changedAt ?? null, m.now());
    if (outcome !== null) {
      switch (outcome.kind) {
        case 'state': return C.replyOK(C.waitLine(id, outcome.state, a?.message ?? ''));
        case 'gone': return C.replyFailed(`${id} isn't an agent any more.`);
        case 'notAgent': return C.replyFailed(`${id} isn't an agent Tessera knows of.`);
      }
    }
    if (m.now() - start >= timeout * 1000) {
      return C.replyTimedOut(`${id} is still ${a === undefined ? 'not an agent' : C.stateName(a.state)} after ${String(timeout)}s.`);
    }
    if (c.asked.gone()) return C.replyFailed('Nobody is waiting any more.');
    if (c.asked.closing()) return C.replyFailed('Tessera is quitting.');
    await sleep(500);
  }
}

/**
 * `wait` on a conversation: until its turn ends or it needs the person, as for a pane. Its
 * state is the conversation's own; a turn that started and ended between two looks counts as
 * new, since what the conversation ends with changed. One that is over (its agent can't open
 * it again) fails at once: nothing more will come of it.
 */
async function waitForTab(c: Context, h: Host, ref: TabRef, timeout: number): Promise<C.CLIReply> {
  const m = c.store;
  const first = m.conversations.find(ref);
  const id = first === undefined ? '' : c.tabID(first);
  const now = (): { pane: AgentPane; mark: string } | undefined => {
    const t = m.conversations.find(ref);
    if (t === undefined) return undefined;
    const conv = m.conversations.conversation(t);
    const last = conv.turns.at(-1);
    return { pane: m.conversations.pane(t), mark: JSON.stringify([last?.id ?? null, last?.state ?? null, conv.waiting.map((w) => w.key)]) };
  };
  // Measured from its history once that is in (after a start or a reconnect): an old turn
  // the record brings back isn't one that just ended.
  const loaded = (): boolean => { const t = m.conversations.find(ref); return t !== undefined && m.conversations.inAttention(t); };
  const start = m.now();
  let begun: ReturnType<typeof now> = undefined;
  let watch: C.AgentWait | null = null;
  for (;;) {
    const no = c.stillAllowed(h);
    if (no !== null) return C.replyRefused(no);
    const a = now();
    if (watch === null && (a === undefined || loaded())) { begun = a; watch = new C.AgentWait(m.now(), a?.pane.state ?? null); }
    const outcome = watch === null ? null : watch.step(a?.pane.state ?? null, a !== undefined && a.mark !== begun?.mark ? m.now() : null, m.now());
    if (outcome !== null) {
      switch (outcome.kind) {
        case 'state': return C.replyOK(C.waitLine(id, outcome.state, a?.pane.message ?? ''));
        case 'gone': return C.replyFailed(`${id} was closed.`);
        case 'notAgent': return C.replyFailed(`${id} isn't a conversation Tessera has.`);
      }
    }
    const t = m.conversations.find(ref);
    const over = t === undefined ? null : m.conversations.over(t);
    if (over !== null) return C.replyFailed(over);
    // The state `agents` gives it: one already seen reads idle there, not done.
    if (m.now() - start >= timeout * 1000) return C.replyTimedOut(`${id} is still ${C.stateName(a === undefined ? 'idle' : m.agentView(h, a.pane).state)} after ${String(timeout)}s.`);
    if (c.asked.gone()) return C.replyFailed('Nobody is waiting any more.');
    if (c.asked.closing()) return C.replyFailed('Tessera is quitting.');
    await sleep(500);
  }
}

/** Why a watch on a pane ended, in the words `watch` and `wait` use. */
function watchEnded(end: WatchEnd, id: string, session: string, h: Host): string {
  switch (end) {
    case 'paneGone': return `${id} closed.`;
    case 'sessionGone': return `${session} ended.`;
    case 'stopped': return 'Stopped.';
    case 'lost': return `Lost the connection to ${h.name}.`;
  }
}

/**
 * `watch`: each screen as it changes, until the pane goes, the caller stops, or it may no
 * longer reach the host. The watch starts before anything streams, so a host with too many
 * watches is answered as any other problem.
 */
function watchPane(c: Context, h: Host, ref: SessionRef, pane: number, ansi: boolean): C.CLIReply | CLIStream {
  const m = c.store;
  const id = c.id(ref, pane);
  const screens: string[] = [];
  const w = h.watch(ref.name, pane, ansi, (dump) => { screens.push(dump); });
  if (!w.ok) return C.replyFailed(w.message);
  const watch: { ended: WatchEnd | null } = { ended: null };
  void w.value.done.then((e) => { watch.ended = e; });
  return {
    stream: async (out) => {
      try {
        for (;;) {
          for (const dump of screens.splice(0)) await out.write(watchedScreen(id, dump, m.now()));
          if (c.asked.gone()) return { status: 1, message: 'Nobody is watching any more.' };
          if (c.asked.closing()) return { status: 1, message: 'Tessera is quitting.' };
          const no = c.stillAllowed(h);
          if (no !== null) return { status: 1, message: no };
          const ended = watch.ended;
          if (ended !== null && screens.length === 0) return { status: ended === 'lost' ? 1 : 0, message: watchEnded(ended, id, c.id(ref), h) };
          await sleep(100);
        }
      } finally {
        w.value.stop();
      }
    },
  };
}

/** `wait --quiet` and `--match`: on the same watch loop. */
async function waitForScreen(c: Context, h: Host, ref: SessionRef, pane: number, until: ScreenUntil, timeout: number): Promise<C.CLIReply> {
  const m = c.store;
  const id = c.id(ref, pane);
  const screens: string[] = [];
  const w = h.watch(ref.name, pane, false, (dump) => { screens.push(dump); });
  if (!w.ok) return C.replyFailed(w.message);
  const watch: { ended: WatchEnd | null } = { ended: null };
  void w.value.done.then((e) => { watch.ended = e; });
  const start = m.now();
  const wait = new ScreenWait(until, start);
  let seen = false;
  try {
    for (;;) {
      for (const dump of screens.splice(0)) {
        seen = true;
        const line = wait.screen(dump, m.now());
        if (line !== null) return C.replyOK(line);
      }
      // Quiet counts only once the first screen has come: before it, nothing is known.
      if (seen && wait.quiet(m.now())) return C.replyOK(id);
      const ended = watch.ended;
      if (ended !== null && screens.length === 0) return C.replyFailed(watchEnded(ended, id, c.id(ref), h));
      const no = c.stillAllowed(h);
      if (no !== null) return C.replyRefused(no);
      if (m.now() - start >= timeout * 1000) {
        return C.replyTimedOut(until.kind === 'quiet'
          ? `${id} was still changing after ${String(timeout)}s.`
          : `No line of ${id} had “${until.text}” after ${String(timeout)}s.`);
      }
      if (c.asked.gone()) return C.replyFailed('Nobody is waiting any more.');
      if (c.asked.closing()) return C.replyFailed('Tessera is quitting.');
      await sleep(100);
    }
  } finally {
    w.value.stop();
  }
}
