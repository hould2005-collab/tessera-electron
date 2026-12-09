// hold as the holder of a host's sessions (`SessionHolder`), where `TESSERA_HOLDER=hold`
// switches it on (M7 step 5, commit 3): its binary put on the host once the host is ready, and
// its sessions listed, started and ended. It reaches the host only through `HolderHost`.
//
// What it knows of the host's hold is one of three (`state`): not yet known on this connection
// (`unknown`: not checked yet, or the host didn't answer the check), there and usable
// (`ready`), or not to be had on this connection (`unusable`). Unknown is not unusable: the
// sessions it listed before may well be running, so their list stays, the check is made again
// at each poll, and no session is started meanwhile, in either holder. That can't last for
// good: a check or a list that times out three times in a row (it ran, and hung) makes hold
// unusable until the next connect, with its last list kept.
//
// Its panes are reached through one `hold link` for the host (commit 4), started once hold is
// ready and again whenever it ends while the host stays connected. A terminal's pane is a
// `PaneFeed` on a channel of its own; what was attached is attached again when the link is. A
// verb that writes to a pane (`send`, `keys`, `type`, `write`, a new tab's line) goes through
// the terminal showing that pane, in turn with what is typed there; with none, through the
// pane's headless terminal; with neither, through a channel opened for it, which takes the
// pane for the write and lets it go. Each way the verb is done when hold says it has read that
// far (`toHold.sync`).
//
// Every pane listed has a headless terminal in main (commit 5, `PaneMirror`), attached as a
// standby: hold makes it the pane's driver while no page drives the pane, so it answers the
// program then, and it gives `screen`, `watch` and the verbs' modes.
//
// Every session listed has a channel of the app's own (step 6, commit 3, `SessionChannel`),
// which keeps its layout and hears its panes open, end and go; a pane that opens gets its
// headless terminal at once. A page's session (`session`) is fed the focused pane.
//
// The agents (step 7) are made from what that channel hears of each pane's program (its
// facts, `src/core/hold-agents.ts`), again whenever it hears more.

import { randomBytes } from 'node:crypto';
import type { AgentPane } from '../core/agents';
import { holdAgents } from '../core/hold-agents';
import type { Result } from '../core/cli';
import { succeeded, summary, transportFailed } from '../core/command-result';
import { isReady, PollHealth } from '../core/connection';
import {
  holdChannelClosed, holdGaveUp, holdHangs, holdListAfter, holdNotAnswering, holdOtherProtocol, holdRefused, holdSpeaks, holdWaiting, lateTabMs, notYet, parseHoldList,
  sendParts, sendReturnAfterMs,
  type HoldSession, type HoldVersion,
} from '../core/hold';
import { holdColours, isSync, maxWrite, openedPane, paneOf, refusal, sessionInfo, toHold, type Frame, type HoldColours, type HoldPane } from '../core/hold-frames';
import { paneIn, tabOf, type Area, type PanePlace } from '../core/pane-layout';
import {
  focusedFromForeground, intentDo, moveIntent, pageSpots, placed, placedOver, refusedIntent, sessionChannelTries, triesAfter, type KeptFocus, type LayoutIntent, type PageIntent, type SessionEvent, type SessionHandle,
} from '../core/session-layout';
import { editorCommand, removeScrollbackScript, sessionShell, scrollbackFileScript, scrollbackNotes, scrollbackPath, type ScrollbackAsk, type ScrollbackDone } from '../core/scrollback';
import { termSize } from '../core/page-panes';
import { holdKill, holdLink, holdList, holdNew } from '../core/hold-scripts';
import { moveFailed, type TerminalMove } from '../core/terminal-moves';
import { sameAgents, sessionStatus, type NewTab, type Outcome, type PaneWatch, type SessionHolder, type SessionStatus, type TerminalView, type WatchEnd } from '../core/holder';
import { namedKeyBytes, pasteBytes } from '../core/pane-bytes';
import { otherPane, PaneFeed, type FeedWrite, type PaneEvent } from '../core/pane-feed';
import { goneEnd, watchEveryMs } from '../core/pane-mirror';
import { expand, nameForDisplayPath } from '../core/session-name';
import { shq } from '../core/shell';
import { terminalLook } from '../core/terminal-look';
import type { FocusedPane } from '../core/transfer';
import { utf8Encode } from '../core/utf8';
import type { PaneSpot } from '../core/viewer';
import { ensureHold } from './hold-install';
import { HoldLink } from './hold-link';
import { PageSession, SessionChannel } from './hold-sessions';
import type { HolderHost } from './holder-host';
import { PaneMirror } from './pane-mirror';

export interface HoldOptions {
  /** The folder on this Mac with the app's hold binaries and their manifest. */
  binaries: string;
  /** The host's `uname -sm`, as the probe last said it. */
  system(): string;
  /** The session poll's interval, when a test sets one. */
  pollMs?: number;
  /** How long a verb waits for hold, when a test sets it. */
  jobMs?: number;
  /**
   * False: a headless terminal only for a pane read or watched, not for every pane listed or
   * opened, and a session's channel only for a page that shows it, so a test can look at the
   * verbs' own channels alone.
   */
  mirrorAll?: boolean;
}

export type HoldState = 'unknown' | 'ready' | 'unusable';

/** How long a verb waits for hold to have read what it wrote. */
const jobMs = 10_000;
/** How soon a link that ended is started again: a second, then twice as long each time it ends without having come up, to half a minute. */
const linkAgainMs = 1000, linkAgainMaxMs = 30_000;
/** How long an open of this app's waits for its pane to be heard of. */
const opensKeptMs = 60_000;

/** An open waiting for its pane. One that is told when none comes has a timer of its own, and its channel. */
interface Open {
  session: string;
  at: number;
  then: (p: HoldPane) => void;
  otherwise?: (why: string, known: boolean) => void;
  timer?: NodeJS.Timeout;
  ch?: SessionChannel;
}

/** How `openPane` opens a pane: its command, what is written when it opens, and what is done when it doesn't. */
interface OpenAs {
  run?: (shell: string[]) => string[];
  then?: (pane: number) => LayoutIntent;
  /**
   * The pane won't come: hold refused it, or none came in time (`known`); or the channel closed
   * before hold said, and it may yet run (not `known`).
   */
  otherwise?: (why: string, known: boolean) => void;
}

/** One job on a channel of its own: frames sent, then a mark that says hold has read them. */
interface Job<T> {
  send(frames: readonly Uint8Array[]): void;
  /** Input for a pane's program: from here on, a job that ends early may have written. */
  write(pane: number, bytes: Uint8Array): void;
  /** Done with `value` once hold has read what was sent, unless it refuses something first. */
  mark(value: T): void;
  fail(message: string): void;
  /** The session's other frames, for a job that waits on one. */
  onFrame: ((f: Frame) => void) | null;
  /**
   * The session's frames after the job gave up waiting, for `lateTabMs`: what it asked for may
   * still come, and is its to undo. True when there is nothing more to wait for.
   */
  late: ((f: Frame) => boolean) | null;
  /** Undoes what the job made, when it gives up waiting; what it then tells the caller. */
  abandon: (() => string) | null;
}

/** The app's headless terminal for a pane, with its feed (`mirror`). */
interface Kept {
  session: string;
  pane: number;
  mirror: PaneMirror;
  feed: PaneFeed;
  /** Each told once, when the pane or its session has gone, or the connection with it. */
  ends: Set<(end: WatchEnd) => void>;
  /** The watches on it: told as `ends` are, and 'lost' when the link goes down too. */
  watches: Set<(end: WatchEnd) => void>;
}

const mirrorKey = (session: string, pane: number): string => `${session}\n${String(pane)}`;

export class HoldHolder implements SessionHolder {
  readonly holder = 'hold';
  live: HoldSession[] = [];
  /** By session: made from its channel's word, kept while the channel is away (`agentsNow`). */
  agents: ReadonlyMap<string, readonly AgentPane[]> = new Map();
  state: HoldState = 'unknown';
  /** What the host's `bin/hold` says of itself, once a check has found or written one. */
  version: HoldVersion | null = null;
  /** Why it is unusable, or what the last check that didn't reach the host said; null when ready or not yet checked. */
  problem: string | null = null;
  /** How many times a check wrote the binary since the connection was made: none when the host had this build. */
  writes = 0;
  /** The builds whose write this host turned down, with why: not sent again in this run of the app. */
  private readonly failed = new Map<string, string>();
  /** The check's and the list's timeouts in a row on this connection. */
  private timeouts = 0;
  private pollTimer: NodeJS.Timeout | null = null;
  /** The pages updated again after a session's channel ended (`sessionChannel`). */
  private pagesTimer: NodeJS.Timeout | null = null;
  /** The relay to the host's sessions. */
  private readonly link: HoldLink;
  /** Why the link isn't up, when hold itself is ready. */
  private linkProblem: string | null = null;
  private linkWait = linkAgainMs;
  /** The terminals' panes: attached again whenever the link is. */
  private readonly feeds = new Set<{ session: string; feed: PaneFeed }>();
  /** A headless terminal for every pane listed, shown or not (`mirror`). */
  private readonly mirrors = new Map<string, Kept>();
  /** A channel of the app's own to every session listed, with its layout (`sessionChannel`). */
  private readonly sessions = new Map<string, SessionChannel>();
  /** The pages' sessions (`session`). */
  private readonly pages = new Set<{ session: string; page: PageSession }>();
  /**
   * Sessions whose channel closed this many times in a row before hold said the session: no
   * other is made until the next connect once it is `sessionChannelTries`, as for a headless
   * terminal.
   */
  private readonly sessionTries = new Map<string, number>();
  /** The app's focus in each session, from its last channel: the next one starts from it. */
  private readonly focuses = new Map<string, KeptFocus>();
  /**
   * This app's opens, by tag, waiting for their pane: placed in the layout when the session's
   * channel hears of it. Let go after `opensKeptMs`, as a job's channel is kept a minute.
   */
  private readonly opens = new Map<string, Open>();
  /**
   * Panes whose headless terminal gave up on its channel (a server that kept refusing it or
   * dropping it): the list doesn't make them again until the next connect.
   */
  private readonly gaveUp = new Set<string>();
  /** Night, until the app says Day (`setTheme`). */
  private dark = true;
  /** This connection is still the host's, and ready (`ready`). */
  private connected: () => boolean = () => false;
  /** A new pane's tag says whose it is: every client of the session hears of it, other Macs' apps too. */
  private readonly tagBase = randomBytes(6).toString('hex');
  private tags = 0;

  constructor(private readonly host: HolderHost, private readonly o: HoldOptions) {
    this.link = new HoldLink(host, () => holdLink(host.side), {
      up: () => {
        this.linkProblem = null;
        this.linkWait = linkAgainMs;
        for (const s of this.sessions.values()) s.open();
        // Each attach replays up to a pane's 4 MB: the panes shown first, then the standbys
        // (hidden tabs' and the headless terminals), in the order hold answers.
        const feeds = this.allFeeds();
        for (const f of [...feeds.filter((x) => !x.standsBy), ...feeds.filter((x) => x.standsBy)]) f.linkUp();
        this.updatePages();
      },
      down: (why) => {
        if (this.linkProblem !== why) host.log(`${host.name}: ${why}`);
        this.linkProblem = why;
        for (const f of this.allFeeds()) f.stillWaiting();
        this.blind();
        const connected = this.connected;
        const wait = this.linkWait;
        this.linkWait = Math.min(linkAgainMaxMs, wait * 2);
        void host.sleep(wait).then(() => { if (connected === this.connected) this.startLink(); });
      },
    });
  }

  /** The link runs while hold is ready on a connection that is. */
  private startLink(): void {
    if (this.state === 'ready' && this.connected()) void this.link.start();
  }

  /** The link's process is up and speaks the app's protocol, for the tests. */
  get linkUp(): boolean { return this.link.up; }

  // MARK: Connecting

  /**
   * The host shows as ready: its hold is checked (and written if its build id differs), then
   * listed, and from then on polled. Nothing of the connect waits for it: zellij's sessions
   * show at once, hold's when the check is done. While the host doesn't answer the check, it
   * is made again at each poll. `live`: this connection is still the host's, and ready.
   */
  ready(live: () => boolean): void {
    this.away();
    this.connected = live;
    this.writes = 0;
    const every = this.o.pollMs ?? PollHealth.everyMs;
    const tick = async () => {
      this.pollTimer = null;
      if (!live()) return;
      if (this.state === 'unknown') await this.check(live);
      else await this.refreshSessions();
      // With none to be had there is nothing to poll, until the next connection.
      if (live() && this.state !== 'unusable') this.pollTimer = setTimeout(() => { void tick(); }, every);
    };
    void tick();
  }

  /**
   * The connection is being made again, or closed: the poll stops, and what the host's hold is
   * isn't known until the next check. The list stays as it was: its sessions outlive the app.
   */
  away(): void {
    if (this.pollTimer !== null) clearTimeout(this.pollTimer);
    this.pollTimer = null;
    if (this.pagesTimer !== null) clearTimeout(this.pagesTimer);
    this.pagesTimer = null;
    this.state = 'unknown';
    this.problem = null;
    this.timeouts = 0;
    this.connected = () => false;
    this.linkProblem = null;
    this.linkWait = linkAgainMs;
    // Its channels close with it: the terminals say they wait, and attach again with the next link.
    this.link.stop();
    // The headless ones are made again from the next connection's list; watches end with this one.
    for (const k of [...this.mirrors.values()]) this.letGo(k, 'lost');
    this.gaveUp.clear();
    // So are the sessions' channels; the pages wait for them, and the focus waits for the next.
    for (const s of this.sessions.values()) { this.focuses.set(s.session, s.model.kept()); s.stop(); }
    this.sessions.clear();
    this.sessionTries.clear();
    for (const tag of [...this.opens.keys()]) this.dropOpen(tag, 'the connection went', false);
    this.updatePages();
  }

  private updatePages(): void { for (const p of this.pages) p.page.update(); }

  /**
   * No screen will come while the link is down: a watch would say nothing, and `wait --quiet`
   * would take that for quiet. Each ends 'lost'; the terminals stay, and attach with the link.
   */
  private blind(): void {
    for (const k of this.mirrors.values()) {
      for (const f of [...k.watches]) f('lost');
    }
  }

  /**
   * A check or a list timed out. True when that was one too many: hold is then unusable until
   * the next connect, said once. Its list stays as it was: the sessions may be running, and a
   * name among them isn't started again.
   */
  private hung(): boolean {
    this.timeouts += 1;
    if (!holdGaveUp(this.timeouts) || this.state === 'unusable') return false;
    this.state = 'unusable';
    this.problem = holdHangs(this.host.name);
    this.host.log(`${this.host.name}: ${this.problem}`);
    // The host then knows this holder has answered, as far as it will.
    this.host.events.listed();
    this.link.stop();
    for (const tag of [...this.opens.keys()]) this.dropOpen(tag, 'hold stopped answering', false);
    for (const f of this.allFeeds()) f.stillWaiting();
    this.blind();
    return true;
  }

  /** One check, with one line in the log for how it ended (a host that keeps not answering says so once). */
  private async check(live: () => boolean): Promise<void> {
    const host = this.host;
    const r = await ensureHold(host, this.o.binaries, this.o.system(), this.failed);
    if (!live()) return;
    if (r.kind !== 'unreached') this.timeouts = 0;
    switch (r.kind) {
      case 'ready':
        this.version = r.version;
        if (r.wrote) this.writes += 1;
        host.log(`${host.name}: ${r.wrote ? `wrote hold ${r.version.build}` : r.note === null ? `hold ${r.version.build} is there` : `${r.note}; keeping hold ${r.version.build}`}`);
        // Listed before it is ready: a session isn't started while what runs there isn't known.
        // A list that failed is the next poll's to make good.
        await this.list();
        if (!live() || this.state !== 'unknown') return;
        this.state = 'ready';
        this.problem = null;
        this.startLink();
        break;
      case 'unusable':
        this.state = 'unusable';
        this.problem = r.message;
        this.version = null;
        host.log(`${host.name}: no hold here: ${r.message}`);
        // Said even when it had none: the host then knows this holder has answered.
        this.live = [];
        this.agents = new Map();
        host.events.listed();
        break;
      case 'unreached':
        if (r.timedOut && this.hung()) break;
        if (this.problem !== r.message) host.log(`${host.name}: hold isn't answering yet: ${r.message}`);
        this.problem = r.message;
        break;
    }
    for (const f of this.allFeeds()) f.stillWaiting();
  }

  // MARK: Sessions

  /**
   * Lists the sessions. False when the host wasn't reached or the list failed: the list then
   * stays as it was. A host with no hold has none, and one not checked yet isn't asked;
   * neither is a failure. A server that didn't answer in time keeps the session it had.
   */
  async refreshSessions(): Promise<boolean> {
    return this.state !== 'ready' || this.list();
  }

  private async list(): Promise<boolean> {
    const r = await this.host.run(holdList(this.host.side), { timeoutMs: 15_000, rerun: true });
    if (r.sessionRefused) return true;
    if (r.timedOut) this.hung();
    if (transportFailed(r) || !succeeded(r)) return false;
    this.timeouts = 0;
    // The connection may have dropped while it ran: the list is still the host's word.
    this.live = holdListAfter(this.live, parseHoldList(r.stdout, Math.floor(this.host.now() / 1000)));
    // Terminals and channels only on a connection that is, and for servers that speak the app's protocol.
    if (this.o.mirrorAll !== false && this.connected()) {
      // The focus of a session that has gone isn't kept.
      for (const name of this.focuses.keys()) if (!this.live.some((s) => s.name === name)) this.focuses.delete(name);
      for (const s of this.live) {
        if (!holdSpeaks(s)) continue;
        this.sessionChannel(s.name);
        for (const pane of s.panes) if (!this.gaveUp.has(mirrorKey(s.name, pane))) this.mirror(s.name, pane);
      }
    }
    // A page waiting for a channel the list didn't make (no other page, or none made for all) makes it now.
    this.updatePages();
    // A session no longer running takes its agents with it: the host tells the change with the list.
    this.agents = this.madeAgents();
    this.host.events.listed();
    return true;
  }

  status(name: string): SessionStatus { return sessionStatus(this.live, name); }

  async startSession(displayPath: string): Promise<Outcome> {
    const host = this.host;
    if (this.state === 'unknown') return holdNotAnswering(host.name);
    if (this.state === 'unusable') return `Couldn't start a session on ${host.name}: ${this.problem ?? 'it has no hold'}`;
    const name = nameForDisplayPath(displayPath);
    const r = await host.run(holdNew(host.side, name, expand(displayPath, host.home)), { timeoutMs: 30_000 });
    if (r.status === 3) return `The folder ${displayPath} no longer exists on ${host.name}.`;
    const listed = await this.refreshSessions();
    if (!succeeded(r)) return `hold did not start the session: ${summary(r)}`;
    // `hold new` ends with 0 only once the server listens and the program runs: it started,
    // whatever the list after it says. A list that failed is the next poll's to make good.
    if (!listed || this.status(name) === 'closed') host.log(`${host.name}: started ${name}, but couldn't list it yet`);
    return null;
  }

  /** Ends the session and its programs. One that had already gone is no problem. */
  async killSession(name: string): Promise<Outcome> {
    // hold waits for the server to go: 2 s to the SIGKILL, and the last output after it.
    const r = await this.host.run(holdKill(this.host.side, name), { timeoutMs: 25_000 });
    const listed = await this.refreshSessions();
    if (succeeded(r) && this.state !== 'ready' && this.status(name) !== 'closed') {
      // No list is made now: the one kept says so itself.
      this.live = this.live.filter((s) => s.name !== name);
      this.agents = this.madeAgents();
      this.host.events.listed();
    }
    return succeeded(r) || (this.state === 'ready' && listed && this.status(name) === 'closed') ? null : summary(r);
  }

  /** The same: hold keeps nothing to resume a session from. */
  deleteSession(name: string): Promise<Outcome> { return this.killSession(name); }

  // MARK: Panes

  /** Why a terminal's pane has no link now. */
  private waiting(): string {
    return holdWaiting({ host: this.host.name, connected: isReady(this.host.state), state: this.state, problem: this.state === 'ready' ? this.linkProblem : this.problem });
  }

  private colours(): HoldColours { return holdColours(this.dark ? terminalLook.theme : terminalLook.light); }

  /**
   * A page's view of a session: the layout and the app's focus, and its panes fed to it once it
   * is `ready`, again as replays each time the link comes back: the shown tab's at their size
   * there, the others as standbys, so a tab is shown without a replay.
   */
  session(session: string, event: (e: SessionEvent) => void): SessionHandle {
    const entry: { session: string; page: PageSession } = {
      session,
      page: new PageSession({
        channel: () => this.sessionChannel(session),
        noChannel: () => this.noSessionChannel(session),
        waiting: () => this.notSpoken(session) ?? this.waiting(),
        feed: (pane, ev, standby) => {
          const feed = this.channelFeed(session, { ...(pane === null ? {} : { pane }), standby }, ev);
          const fed = { session, feed };
          this.feeds.add(fed);
          return { feed, stop: () => { feed.stop(); this.feeds.delete(fed); } };
        },
        intent: (i, area) => this.pageIntent(session, i, area),
        scrollback: (pane, ask, area) => this.pageScrollback(session, pane, ask, area),
        // Its session may have ended with it: the list says so now, not at the next poll.
        gone: () => { void this.refreshSessions(); },
        stopped: () => { this.pages.delete(entry); this.agentsNow(true); },
      }, event),
    };
    this.pages.add(entry);
    // Its tab is now on screen (`shownTabs`).
    this.agentsNow(true);
    return entry.page;
  }

  /**
   * The agents, made again: each running session's from its channel once hold has said the
   * session and its layout there; one whose channel hasn't (the link down) keeps what it had.
   * Told when they changed; else, for `shown` (what is on screen may have: the focus, a page),
   * told as a poll that found nothing new, so what is on screen is cleared, as zellij's poll does.
   */
  private agentsNow(shown: boolean): void {
    const next = this.madeAgents();
    if (!sameAgents(this.agents, next)) {
      this.agents = next;
      this.host.events.agentsChanged();
    } else if (shown) {
      this.host.events.agentsPolled();
    }
  }

  private madeAgents(): Map<string, readonly AgentPane[]> {
    const next = new Map<string, readonly AgentPane[]>();
    for (const s of this.live) {
      if (s.exited) continue;
      const m = this.sessions.get(s.name)?.model;
      const agents = m?.ready === true ? holdAgents(s.name, m.panes, m.layout, m.focus) : this.agents.get(s.name) ?? [];
      if (agents.length > 0) next.set(s.name, agents);
    }
    return next;
  }

  /**
   * The session's channel, made and attached if it has none, while the connection is ready;
   * null while it isn't.
   */
  private sessionChannel(session: string): SessionChannel | null {
    const had = this.sessions.get(session);
    if (had !== undefined) return had;
    if (!this.connected() || this.state !== 'ready' || this.noSessionChannel(session) || this.notSpoken(session) !== null) return null;
    const ch: SessionChannel = new SessionChannel(session, {
      attach: (name, ends) => this.link.attach(name, ends),
      send: (channel, frames) => { this.link.send(channel, frames); },
      detach: (channel) => { this.link.detach(channel); },
      now: () => this.host.now(),
      changed: () => {
        for (const p of this.pages) if (p.session === session) p.page.update();
        this.agentsNow(true);
      },
      facts: () => { this.agentsNow(false); },
      opened: (p) => {
        // Answered by the app's terminal from its first question, not by hold's few answers.
        if (this.o.mirrorAll !== false && !p.ended) this.mirror(session, p.id);
        const open = this.opens.get(p.tag);
        if (open?.session === session) { this.deleteOpen(p.tag); open.then(p); }
        this.forgetOpens();
      },
      refused: (what, why, tag) => {
        if (this.opens.get(tag)?.session === session) this.dropOpen(tag, why);
        this.host.log(`${this.host.name}: ${session}: hold refused ${what}: ${why}`);
      },
      ended: (why, said) => {
        if (this.sessions.get(session) === ch) this.sessions.delete(session);
        // Its session gone, no pane will come; the channel closed otherwise, one may yet run.
        for (const [tag, o] of this.opens) if (o.session === session) this.dropOpen(tag, why, why === 'no session');
        this.sessionTries.set(session, triesAfter(said, this.sessionTries.get(session) ?? 0));
        if (why === 'no session') {
          this.focuses.delete(session);
          for (const p of this.pages) if (p.session === session) p.page.sessionGone();
        } else {
          this.focuses.set(session, ch.model.kept());
          // Its pages make another, while it may be tried: a moment later, so a server that
          // says the session and closes isn't asked again as fast as the link goes.
          this.pagesTimer ??= setTimeout(() => { this.pagesTimer = null; this.updatePages(); }, linkAgainMs);
        }
        void this.refreshSessions();
      },
    }, this.focuses.get(session));
    this.sessions.set(session, ch);
    ch.open();
    return ch;
  }

  /** The session's channel was tried as often as it may be, until the next connect. */
  private noSessionChannel(session: string): boolean { return (this.sessionTries.get(session) ?? 0) >= sessionChannelTries; }

  /** Why the session isn't opened, when its server speaks a protocol outside the app's window; null otherwise. */
  private notSpoken(session: string): string | null {
    const s = this.live.find((x) => x.name === session);
    return s === undefined || holdSpeaks(s) ? null : holdOtherProtocol(s, this.host.name);
  }

  /** Opens whose pane never came (its 'N' lost with the link, or heard by no session's channel). */
  private forgetOpens(): void {
    const now = this.host.now();
    for (const [tag, o] of this.opens) if (now - o.at > opensKeptMs) this.dropOpen(tag, 'no pane came', this.sameChannel(o));
  }

  /** A feed on a channel of its own to `session`, opened when its terminal is ready and again with each link. */
  private channelFeed(session: string, o: { pane?: number; standby?: boolean }, event: (e: PaneEvent) => void): PaneFeed {
    let channel: number | null = null;
    const feed: PaneFeed = new PaneFeed({
      open: () => {
        channel = this.link.attach(session, { frame: (f) => { feed.frame(f); }, closed: (why) => { channel = null; feed.closed(why); } });
        return channel !== null;
      },
      close: () => {
        if (channel !== null) this.link.detach(channel);
        channel = null;
      },
      send: (frames) => { if (channel !== null) this.link.send(channel, frames); },
      event,
    }, { colours: () => this.colours(), waiting: () => this.waiting(), ...o });
    return feed;
  }

  private allFeeds(): PaneFeed[] {
    return [...[...this.feeds].map((f) => f.feed), ...[...this.mirrors.values()].map((k) => k.feed)];
  }

  // MARK: The headless terminals

  /**
   * The app's headless terminal for a pane (`PaneMirror`), made if there is none: attached as a
   * standby, so it drives the pane only while nothing else does, and then answers the program.
   * It goes with its pane or session, or with the connection (`away`).
   */
  private mirror(session: string, pane: number): Kept {
    const key = mirrorKey(session, pane);
    const had = this.mirrors.get(key);
    if (had !== undefined) return had;
    let feed: PaneFeed | null = null;
    const mirror = new PaneMirror({
      answer: (bytes) => { feed?.type(bytes, true); },
      drawn: (bytes) => { feed?.drawn(bytes); },
      colours: () => this.colours(),
    });
    feed = this.channelFeed(session, { pane, standby: true }, (e) => {
      mirror.event(e);
      if (e.kind === 'gone') void this.mirrorGone(kept);
    });
    const kept: Kept = { session, pane, mirror, feed, ends: new Set(), watches: new Set() };
    this.mirrors.set(key, kept);
    feed.ready(80, 24);
    return kept;
  }

  /**
   * Its feed has given up: its pane went, or its session, or its channel kept closing. A watch
   * on it says which, once the list has said.
   */
  private async mirrorGone(k: Kept): Promise<void> {
    const key = mirrorKey(k.session, k.pane);
    if (this.mirrors.get(key) !== k) return;
    this.mirrors.delete(key);
    // Before the list, which would make it again.
    this.gaveUp.add(key);
    const connected = this.connected;
    await this.refreshSessions();
    // The connection went meanwhile, so `away` didn't see this one: the list is no word on it.
    if (connected !== this.connected || !connected()) { this.letGo(k, 'lost'); return; }
    const listed = this.live.find((s) => s.name === k.session);
    const paneListed = listed?.panes.includes(k.pane) === true;
    if (!paneListed) this.gaveUp.delete(key);
    this.letGo(k, goneEnd(listed !== undefined, paneListed));
  }

  private letGo(k: Kept, end: WatchEnd): void {
    if (this.mirrors.get(mirrorKey(k.session, k.pane)) === k) this.mirrors.delete(mirrorKey(k.session, k.pane));
    k.feed.stop();
    k.mirror.dispose();
    for (const f of [...k.ends, ...k.watches]) f(end);
    k.ends.clear();
    k.watches.clear();
  }

  /**
   * Resolves once the headless terminal has the pane's screen ('live'), its pane has gone, or
   * `ms` has passed.
   */
  private shownBy(k: Kept, ms: number): Promise<'live' | 'gone' | 'timeout'> {
    if (k.mirror.view.live) return Promise.resolve('live');
    return new Promise((resolve) => {
      const over = (r: 'live' | 'gone' | 'timeout') => { clearTimeout(timer); off(); k.ends.delete(gone); resolve(r); };
      const gone = () => { over('gone'); };
      const timer = setTimeout(() => { over('timeout'); }, ms);
      const off = k.mirror.onChange(() => { if (k.mirror.view.live) over('live'); });
      k.ends.add(gone);
    });
  }

  /** What the program asked of a terminal, for the app's writes: the headless terminal's, else the page's, else nothing. */
  private modes(session: string, pane: number): { appCursor: boolean; bracketed: boolean; kitty: boolean } {
    const m = this.mirrors.get(mirrorKey(session, pane))?.mirror;
    if (m?.view.live === true) return m.modes;
    const f = this.shown(session, pane);
    return { appCursor: f?.appCursor ?? false, bracketed: f?.bracketed ?? false, kitty: false };
  }

  /** The feed of a terminal that shows this pane. */
  private shown(session: string, pane: number): PaneFeed | undefined {
    return [...this.feeds].find((f) => f.session === session && f.feed.pane === pane)?.feed;
  }

  /** A write through the terminal that shows the pane, or will once its session has said which it shows. */
  private through(session: string, pane: number, bytes: Uint8Array): FeedWrite | null {
    for (const f of this.feeds) {
      const w = f.session === session ? f.feed.write(bytes, pane) : null;
      if (w !== null) return w;
    }
    // With no page on it, the headless terminal's: it takes the pane, and keeps it to answer.
    return this.mirrors.get(mirrorKey(session, pane))?.feed.write(bytes, pane) ?? null;
  }

  /**
   * One job on a channel of its own: `begin` is given the session's panes and sends its
   * frames; the job is done when hold has read them (`mark`), fails when hold refuses one, the
   * channel closes, or nothing answers in time. The channel is let go either way.
   */
  private job<T>(session: string, pane: number, begin: (j: Job<T>, panes: readonly HoldPane[]) => void): Promise<Result<T>> {
    // A server of another protocol is told nothing (a new tab included), as the page and writes aren't.
    const other = this.notSpoken(session);
    if (other !== null) return Promise.resolve({ ok: false, message: other });
    return new Promise((resolve) => {
      let channel: number | null = null;
      let over = false, wrote = false;
      let marked: { value: T } | null = null;
      let late: NodeJS.Timeout | null = null;
      const free = () => {
        if (late !== null) clearTimeout(late);
        late = null;
        if (channel !== null) this.link.detach(channel);
        channel = null;
      };
      const done = (r: Result<T>, keep = false) => {
        if (over) return;
        over = true;
        clearTimeout(timer);
        if (keep && channel !== null) late = setTimeout(free, lateTabMs);
        else free();
        resolve(r);
      };
      const fail = (message: string) => { done({ ok: false, message }); };
      const timer = setTimeout(() => {
        done({ ok: false, message: job.abandon?.() ?? holdChannelClosed('timeout', session, this.host.name, wrote) }, job.late !== null);
      }, this.o.jobMs ?? jobMs);
      const job: Job<T> = {
        send: (frames) => { if (channel !== null) this.link.send(channel, frames); },
        write: (to, bytes) => { wrote = true; job.send([toHold.take(to), ...toHold.input(to, bytes)]); },
        // Answered in turn, and to this channel only: by then hold has read, and refused or taken, what came before.
        mark: (value) => { marked = { value }; job.send([toHold.sync()]); },
        fail,
        onFrame: null,
        late: null,
        abandon: null,
      };
      channel = this.link.attach(session, {
        frame: (f) => {
          if (over) {
            if (job.late?.(f) === true) free();
            return;
          }
          if (isSync(f)) {
            if (marked !== null) done({ ok: true, value: marked.value });
            return;
          }
          switch (f.type) {
            case 'S': {
              const info = sessionInfo(f.payload);
              if (info === null) fail(`hold on ${this.host.name} sent a session that can't be read.`);
              else begin(job, info.panes);
              break;
            }
            case 'E': { const r = refusal(f.payload); fail(holdRefused(r.what, r.why, session, pane)); break; }
            case 'e': { const r = refusal(paneOf(f.payload)?.body ?? f.payload); fail(holdRefused(r.what, r.why, session, pane)); break; }
            default: job.onFrame?.(f);
          }
        },
        closed: (why) => {
          channel = null;
          free();
          fail(holdChannelClosed(why, session, this.host.name, wrote));
        },
      });
      if (channel === null) fail(this.waiting());
    });
  }

  /**
   * Bytes to a pane's program, as they are. Through the page that shows the pane, else the
   * app's headless terminal for it, which takes the pane and keeps it; with neither able to
   * carry it (behind, or none yet), on a channel that takes the pane for the write and lets it
   * go, after which hold gives the pane back to the headless terminal.
   */
  async writeBytes(session: string, pane: number, bytes: Uint8Array): Promise<Outcome> {
    if (bytes.length === 0) return null;
    // Whole or not at all: hold takes 1 MB waiting and drops what comes past it.
    if (bytes.length > maxWrite) return holdRefused('input', 'too long', session, pane);
    const listed = this.live.find((x) => x.name === session);
    if (listed !== undefined && !holdSpeaks(listed)) return holdOtherProtocol(listed, this.host.name);
    const through = this.through(session, pane, bytes);
    if (through !== null) {
      // A job on a channel of its own would take the pane from the terminal, for good.
      let timer: NodeJS.Timeout | undefined;
      const end = await Promise.race([through.end, new Promise<'timeout'>((r) => { timer = setTimeout(() => { r('timeout'); }, this.o.jobMs ?? jobMs); })]);
      clearTimeout(timer);
      if (end === null) return null;
      // One that still waited for a replay is taken back: the caller is told it wasn't written, and it isn't, later.
      if (end === 'timeout') return holdChannelClosed('timeout', session, this.host.name, !through.cancel());
      if (end === 'lost') return holdChannelClosed('link', session, this.host.name, true);
      if (end !== otherPane) return holdRefused('input', end, session, pane);
    }
    const r = await this.job<null>(session, pane, (j, panes) => {
      const p = panes.find((x) => x.id === pane);
      if (p === undefined) { j.fail(holdRefused('input', 'no pane', session, pane)); return; }
      if (p.ended) { j.fail(holdRefused('input', 'ended', session, pane)); return; }
      j.write(pane, bytes);
      j.mark(null);
    });
    return r.ok ? null : r.message;
  }

  typeText(session: string, pane: number, text: string): Promise<Outcome> { return this.writeBytes(session, pane, utf8Encode(text)); }

  /**
   * Keys by zellij's names, as a terminal writes them: the arrows, and kitty's form, as the
   * program asked the app's headless terminal for the pane (`modes`).
   */
  keys(session: string, pane: number, keys: readonly string[]): Promise<Outcome> {
    const modes = this.modes(session, pane);
    let out = '';
    for (const k of keys) {
      const bytes = namedKeyBytes(k, modes);
      if (bytes === null) return Promise.resolve(`“${k}” can't be written to a program in this kind of session.`);
      out += bytes;
    }
    return this.writeBytes(session, pane, utf8Encode(out));
  }

  /**
   * As a paste, then Return unless `enter` is false. Between the bracketed-paste marks when the
   * program asked the app's headless terminal for the pane for them (`modes`).
   */
  async send(session: string, pane: number, text: string, enter: boolean): Promise<Outcome> {
    const bracketed = this.modes(session, pane).bracketed;
    const parts = sendParts(text, enter, bracketed);
    if (parts.paste !== null) {
      const pasted = await this.writeBytes(session, pane, utf8Encode(pasteBytes(parts.paste, bracketed)));
      if (pasted !== null || !parts.enter) return pasted;
      // A Return right on the heels of a paste can be taken as part of it.
      await this.host.sleep(sendReturnAfterMs);
    }
    return parts.enter ? this.writeBytes(session, pane, utf8Encode('\r')) : null;
  }

  /** The tag of this app's nth new pane. */
  tabTag(n: number): string { return `tab-${this.tagBase}-${String(n)}`; }

  /**
   * A new pane running what the session's first pane runs (its shell), in the tab's folder,
   * with the tab's line typed into it: a tab of its own, shown when `tab.shown` (the page of
   * commit 3 shows the focused pane).
   */
  async newTab(session: string, tab: NewTab): Promise<Result<number>> {
    const other = this.notSpoken(session);
    if (other !== null) return { ok: false, message: other };
    const tag = this.tabTag(++this.tags);
    // The session's channel writes it into the layout when it hears of it, whichever channel hears first.
    // The session's channel writes it into the layout when it hears of it: in 'n', or in 'S' for
    // a channel made now, for a session just started that the list hasn't had yet.
    if (this.o.mirrorAll !== false) this.sessionChannel(session);
    if (this.sessions.has(session)) {
      this.forgetOpens();
      this.opens.set(tag, { session, at: this.host.now(), then: (p) => { this.sessions.get(session)?.model.intent(placed(p.id, tab.shown, tab.name), true); } });
    }
    const r = await this.job<number>(session, 0, (j, panes) => {
      const first = panes[0];
      if (first === undefined || first.command.length === 0) { j.fail(`${session} has no pane to take its shell from.`); return; }
      const mine = (f: Frame) => {
        const p = f.type === 'n' ? paneOf(f.payload) : null;
        const opened = p === null ? null : openedPane(p.body);
        return opened?.tag === tag ? opened : null;
      };
      j.onFrame = (f) => {
        const opened = mine(f);
        if (opened === null) return;
        j.late = null;
        // The caller is told it failed, so the pane goes too, before the channel: nobody would know of it.
        j.abandon = () => {
          j.send([toHold.close(opened.id)]);
          return `${holdChannelClosed('timeout', session, this.host.name)} Its pane was closed.`;
        };
        j.write(opened.id, utf8Encode(`${tab.line}\r`));
        j.mark(opened.id);
      };
      // The caller was told it failed: a pane that opens after that would run with nobody knowing of it.
      j.late = (f) => {
        const opened = mine(f);
        if (opened !== null) j.send([toHold.close(opened.id)]);
        return opened !== null || (f.type === 'E' && refusal(f.payload).tag === tag);
      };
      j.send([toHold.open({ tag, place: { tab: true }, cmd: first.command, dir: tab.folder ?? '', cols: first.cols, rows: first.rows })]);
    });
    if (!r.ok) {
      if (this.opens.get(tag)?.session === session) this.deleteOpen(tag);
      return { ok: false, message: `Could not start ${tab.what}: ${r.message}` };
    }
    // Its program's first questions are answered by the app's terminal, not hold's few answers.
    if (this.o.mirrorAll !== false) this.mirror(session, r.value);
    return r;
  }

  // MARK: Tabs and focus

  /**
   * The tab the app shows of a session: its focus's, while a page shows the session (focus is
   * the app's, not each window's); none while none does; undefined until hold has said the layout.
   */
  shownTabs(session: string): ReadonlySet<number> | undefined {
    const m = this.sessions.get(session)?.model;
    if (m?.ready !== true) return undefined;
    const f = m.focus;
    return new Set(f !== null && [...this.pages].some((p) => p.session === session) ? [f.tab] : []);
  }

  willShow(session: string, tab: number): void {
    this.sessionChannel(session)?.want((l) => {
      const t = l.tabs.find((x) => x.id === tab);
      return t === undefined ? null : { tab, pane: paneIn(t, this.sessions.get(session)?.model.lastIn(tab)) };
    });
  }

  /** Shows the pane, and marks it seen, as zellij's focus does. */
  focus(session: string, tab: number, pane: number): Promise<void> {
    this.sessionChannel(session)?.want(() => ({ tab, pane }));
    this.looked(session, pane);
    return Promise.resolve();
  }

  focusPane(session: string, pane: number): Promise<void> {
    this.sessionChannel(session)?.want((l) => {
      const t = tabOf(l, pane);
      return t === undefined ? null : { tab: t.id, pane };
    });
    return Promise.resolve();
  }

  /** Where the page's panes are, in its cells, with the folders their programs are in (`F`, kept 3 s). */
  async paneSpots(session: string): Promise<PaneSpot[]> {
    const ch = this.sessions.get(session);
    const m = ch?.model;
    const area = [...this.pages].find((p) => p.session === session)?.page.area ?? null;
    if (ch === undefined || m?.ready !== true || area === null) return [];
    // A pane whose program has ended isn't in what 'F' says: asked of hold only for a running one.
    const focused = m.focus === null ? undefined : m.panes.get(m.focus.pane);
    const front = await ch.foregrounds(focused?.ended === false ? { pane: focused.id } : {});
    return pageSpots(m.layout, m.focus, area, (pane) => {
      const f = front?.find((x) => x.id === pane)?.folder ?? '';
      return f !== '' ? f : (m.panes.get(pane)?.folder ?? null);
    });
  }

  /** The pane the app's page shows, with what runs in front in it (`F`). The focus is the app's own: no cursor is needed to tell it. */
  async focusedPane(session: string, _cursor?: { x: number; y: number } | null): Promise<FocusedPane | null> {
    const ch = this.sessions.get(session);
    const m = ch?.model;
    const f = m?.ready === true ? m.focus : null;
    const pane = f === null ? undefined : m?.panes.get(f.pane);
    if (ch === undefined || pane === undefined) return null;
    // Asked now: a file dropped goes where the program is, not where it was a moment ago.
    const front = await ch.foregrounds({ fresh: true });
    return focusedFromForeground(pane, front?.find((x) => x.id === pane.id));
  }

  /** hold notes when, in the pane's facts: a finish, a notice or the bell before it is no longer news, on any Mac. */
  markSeen(session: string, pane: number): Promise<void> {
    this.looked(session, pane);
    return Promise.resolve();
  }

  /** 'm', to a server that keeps facts: one older than step 7 would refuse it. */
  private looked(session: string, pane: number): void {
    const ch = this.sessions.get(session);
    if (ch?.model.panes.get(pane)?.attention != null) ch.send([toHold.looked(pane)]);
  }

  // MARK: The page's intents

  /** A ⌘ move, on the page that shows the session: what it asks is the page's intent. */
  terminalMove(session: string, move: TerminalMove): Promise<Outcome> {
    const page = [...this.pages].find((p) => p.session === session)?.page;
    const why = page === undefined ? 'no page' : page.intent(moveIntent(move));
    return Promise.resolve(why === null ? null : moveFailed(session, refusedIntent(why).reason));
  }
  moveBusy(): boolean { return false; }

  /**
   * Something the person asked of the session's tabs and panes, on the layout the app shows:
   * why it was refused (logged too), or null.
   */
  private pageIntent(session: string, i: PageIntent, area: Area): string | null {
    const ch = this.sessions.get(session);
    const m = ch?.model;
    if (ch === undefined || m?.ready !== true) return 'no layout yet';
    const d = intentDo(i, m.layout, m.focus, area, (t) => m.lastIn(t));
    const refused = (why: string) => { this.host.log(`${this.host.name}: ${session}: ${i.kind} refused: ${why}`); return why; };
    switch (d.do) {
      case 'layout': {
        const c = m.intent(d.intent);
        return c.ok ? null : refused(c.why);
      }
      case 'focus': m.setFocus(d.focus); return null;
      case 'open': void this.openPane(ch, d.place, d.size); return null;
      case 'close': ch.send([toHold.close(d.pane)]); return null;
      case 'none': return d.why === '' ? null : refused(d.why);
    }
  }

  /**
   * A new pane where `place` says, running what the session's shell runs (its first pane's
   * command, an editor's pane passed over), or `run`, a command made from it, in the folder the
   * focused pane's program is in. It is written into the layout once the session's channel
   * hears of it: focused, or as `then` says. `otherwise`, when hold refuses it or no pane comes
   * within `opensKeptMs`. Whether it was asked of hold.
   */
  private async openPane(ch: SessionChannel, place: PanePlace, size: Area, o: OpenAs = {}): Promise<string | null> {
    const m = ch.model;
    const shell = sessionShell([...m.panes.values()]);
    if (shell === null) { this.host.log(`${this.host.name}: ${ch.session} has no pane to take its shell from`); return 'the session has no pane to take its shell from'; }
    const from = m.focus?.pane;
    // Asked now: the person may have changed folder a moment ago.
    const front = from === undefined ? null : await ch.foregrounds({ fresh: true });
    const dir = front?.find((x) => x.id === from)?.folder ?? '';
    const tag = this.tabTag(++this.tags);
    const session = ch.session;
    const then = o.then ?? ((pane: number) => placed(pane, true));
    this.forgetOpens();
    const open: Open = { session, at: this.host.now(), then: (p) => { this.sessions.get(session)?.model.intent(then(p.id), true); } };
    if (o.otherwise !== undefined) {
      open.otherwise = o.otherwise;
      open.ch = ch;
      // Told in time even when nothing else opens to let it go (`forgetOpens`).
      open.timer = setTimeout(() => { this.dropOpen(tag, 'no pane came', this.sameChannel(open)); }, opensKeptMs);
    }
    this.opens.set(tag, open);
    // The channel closed while 'F' was asked: nothing is opened, and nothing waits for it.
    if (!ch.send([toHold.open({ tag, place, cmd: o.run?.(shell) ?? shell, dir, cols: size.cols, rows: size.rows })])) {
      this.deleteOpen(tag);
      this.host.log(`${this.host.name}: ${session}: no pane opened: the session's channel closed`);
      return 'the session\'s channel closed';
    }
    return null;
  }

  private deleteOpen(tag: string): Open | undefined {
    const o = this.opens.get(tag);
    if (o === undefined) return undefined;
    if (o.timer !== undefined) clearTimeout(o.timer);
    this.opens.delete(tag);
    return o;
  }

  /** Whether an open's session still has the channel it was asked on: if not, its pane may have opened unheard. */
  private sameChannel(o: Open): boolean { return o.ch === undefined || this.sessions.get(o.session) === o.ch; }

  /** An open waiting for its pane is let go: told why, when it asked to be. */
  private dropOpen(tag: string, why: string, known = true): void {
    this.deleteOpen(tag)?.otherwise?.(why, known);
  }

  /**
   * Scroll mode's `e` and `c` on a pane, from its headless terminal. `c`: its last command's
   * output. `e`: its main screen's lines in a file on the host, opened in the person's editor in
   * a pane split from it and zoomed over the tab (focused only if the person is still on the
   * pane); when the editor ends, the pane closes and the file goes. Said once hold has opened
   * the pane or refused it.
   */
  private async pageScrollback(session: string, pane: number, ask: ScrollbackAsk, area: Area): Promise<ScrollbackDone> {
    const say = (note: string): ScrollbackDone => ({ copy: null, note });
    const no = this.unread(session);
    if (no !== null) return say(no);
    const k = this.mirror(session, pane);
    if (await this.shownBy(k, this.o.jobMs ?? jobMs) !== 'live') return say(this.linkProblem ?? holdRefused('', 'no pane', session, pane));
    if (ask === 'copy') {
      const r = k.mirror.lastOutput();
      if ('none' in r) return say(scrollbackNotes[r.none]);
      return r.text === '' ? say(scrollbackNotes.printedNothing) : { copy: r.text, note: scrollbackNotes.copied };
    }
    const remove = (path: string) => { void this.host.runDirect(removeScrollbackScript(path), { timeoutMs: 30_000 }).catch(() => undefined); };
    const w = await this.host.runDirect(scrollbackFileScript(), { timeoutMs: 60_000, input: `${k.mirror.scrollbackText()}\n` });
    const path = scrollbackPath(w.stdout);
    if (w.status !== 0 || path === null) {
      // Cut off half written: what was written goes.
      if (path !== null) remove(path);
      this.host.log(`${this.host.name}: ${session}: the scrollback wasn't written: ${w.stderr.trim() || summary(w)}`);
      return say(scrollbackNotes.notWritten(this.host.name));
    }
    const ch = this.sessions.get(session);
    type Answer = { opened: true } | { opened: false; why: string; known: boolean };
    let answered: (a: Answer) => void = () => undefined;
    const answer = new Promise<Answer>((resolve) => { answered = resolve; });
    const notAsked = ch === undefined ? 'the session\'s channel closed' : await this.openPane(ch, { of: pane, dir: 'down' }, termSize(area), {
      run: (shell) => editorCommand(shell, path),
      // Over the tab while the person is still on the pane; beside it, unfocused, if they went on.
      then: (id) => { answered({ opened: true }); return this.sessions.get(session)?.model.focus?.pane === pane ? placedOver(id) : placed(id, false); },
      otherwise: (why, known) => { answered({ opened: false, why, known }); },
    });
    const a: Answer = notAsked === null ? await answer : { opened: false, why: notAsked, known: true };
    if (a.opened) return { copy: null, note: null };
    // Its pane may yet run the editor on it: the file stays for its trap (BACKLOG).
    if (!a.known) return say(scrollbackNotes.notOpened(a.why));
    remove(path);
    this.host.log(`${this.host.name}: ${session}: the editor's pane wasn't opened: ${a.why}`);
    return say(scrollbackNotes.notOpened(a.why));
  }

  // MARK: Reading a pane

  /** What a pane shows, from the app's headless terminal for it; its scrollback when `full`, its colours when `ansi`. */
  async screen(session: string, pane: number, o: { full: boolean; ansi: boolean }): Promise<Result<string>> {
    const no = this.unread(session);
    if (no !== null) return { ok: false, message: no };
    const k = this.mirror(session, pane);
    switch (await this.shownBy(k, this.o.jobMs ?? jobMs)) {
      case 'live': return { ok: true, value: k.mirror.screen(o) };
      case 'gone': return { ok: false, message: this.status(session) === 'closed' ? holdChannelClosed('no session', session, this.host.name) : holdRefused('', 'no pane', session, pane) };
      case 'timeout': return { ok: false, message: this.linkProblem ?? holdChannelClosed('timeout', session, this.host.name) };
    }
  }

  /**
   * Why a pane can't be read now: the host isn't connected, its hold isn't ready, the session
   * isn't there, or its server speaks another protocol; null when it can.
   */
  private unread(session: string): string | null {
    if (this.state !== 'ready' || !this.connected()) return this.waiting();
    const s = this.live.find((x) => x.name === session);
    if (s === undefined || this.status(session) === 'closed') return holdChannelClosed('no session', session, this.host.name);
    return holdSpeaks(s) ? null : holdOtherProtocol(s, this.host.name);
  }

  /**
   * Each screen as it changes, from the app's headless terminal for the pane: read at most every
   * `watchEveryMs` while it changes, and said when it differs from the last said.
   */
  watch(session: string, pane: number, ansi: boolean, onScreen: (dump: string) => void): Result<PaneWatch> {
    // One begun with the link down would say nothing until the link is back.
    const no = this.unread(session) ?? this.linkProblem;
    if (no !== null) return { ok: false, message: no };
    const k = this.mirror(session, pane);
    let timer: NodeJS.Timeout | null = null, last: string | null = null, over = false;
    let ended: (end: WatchEnd) => void = () => undefined;
    const done = new Promise<WatchEnd>((resolve) => { ended = resolve; });
    const look = () => {
      timer = null;
      if (over || !k.mirror.view.live) return;
      const s = k.mirror.screen({ full: false, ansi });
      if (s === last) return;
      last = s;
      onScreen(s);
    };
    const off = k.mirror.onChange(() => { if (timer === null && !over) timer = setTimeout(look, watchEveryMs); });
    const finish = (end: WatchEnd) => {
      if (over) return;
      over = true;
      if (timer !== null) clearTimeout(timer);
      off();
      k.watches.delete(finish);
      ended(end);
    };
    k.watches.add(finish);
    // The screen as it is, at once, as zellij's loop gave it.
    if (k.mirror.view.live) timer = setTimeout(look, 0);
    return { ok: true, value: { done, stop: () => { finish('stopped'); } } };
  }
  /** The app's own page, fed by `panes`. Never null: the page says itself when there is no link. */
  view(): TerminalView | null { return { kind: 'panes' }; }
  /** A line that says so, since it is typed into a terminal. */
  attachCommand(): string { return `echo ${shq(notYet('Opening it in a terminal'))}`; }

  // MARK: Its terminals

  /** The connections to its server, as last listed: the app's link (commit 4), not terminals of other programs. */
  clientCount(session: string): Promise<number | null> {
    return Promise.resolve(this.live.find((s) => s.name === session)?.clients ?? null);
  }
  /** Nothing to turn on: a hold session is the app's to show. */
  shareSession(): Promise<Outcome> { return Promise.resolve(null); }
  /**
   * Nothing to switch where it is drawn: the app's own page follows Day and Night by itself.
   * hold is given the colours, which it answers a program with while the app is away. They
   * are the app's, not a session's: every session the app has a channel to is told.
   */
  setTheme(_session: string, dark: boolean): Promise<boolean> {
    if (dark !== this.dark) {
      this.dark = dark;
      for (const f of this.feeds) f.feed.colours();
    }
    return Promise.resolve(true);
  }
}
