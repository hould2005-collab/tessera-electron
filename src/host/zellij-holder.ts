// zellij as the holder of a host's sessions (`SessionHolder`): its path and version, its web
// server and the sign-in to it, the sessions it lists, the agents in their panes, and its
// verbs. It reaches the host only through `ZellijHost`, so it knows nothing of ssh.
//
// Its part of the connect flow (`connect`): the web server, the tunnel, signing in, the first
// list. `Host` runs the probe before it and says when the host is ready after it (`ready`,
// which starts both polls). Every wait is followed by a check that the flow is still the
// newest (`ConnectFlow.live`).

import { listPanesScript, focusScript, markSeenScript, newShellPane, newTabOutput, newTabScript, splitSessions, typeScript, type AgentPane } from '../core/agents';
import { paneFocus, paneRead, paneSend, type Result } from '../core/cli';
import { commandResult, succeeded, summary, transportFailed, type CommandResult } from '../core/command-result';
import { isReady, PollHealth } from '../core/connection';
import { agentsAfterPoll, NewestAnswer, sameAgents, sessionStatus, type NewTab, type Outcome, type PaneWatch, type SessionHolder, type SessionStatus, type TerminalView, type WatchEnd } from '../core/holder';
import { createSession, deleteSession, ensureWebServer, freshToken, killSession, listSessions, revokeToken, shareSession, themeScript, waitForClient } from '../core/host-scripts';
import { agentPoll, agentPollSupported, agentsDue, attachCommand, clientCount, hiddenClientCommand, zellijAttach } from '../core/host-sessions';
import { writeZellijHome, zellijWrapper } from '../core/host-setup';
import { zellijOutdated } from '../core/installs';
import { keysScript, writeScript } from '../core/pane-keys';
import { ScreenFrames, watchExit, watchScript } from '../core/pane-watch';
import { createdToken, listedBy, portInStatus, sessions, type ListedSession } from '../core/parsing';
import type { HostSide, Profile } from '../core/profile';
import { displayPathForName, expand, nameForDisplayPath } from '../core/session-name';
import { shq } from '../core/shell';
import { forwardRefusedMessage, zellijProblem } from '../core/ssh';
import { ShownTabs } from '../core/tabs';
import { changesTab, moveFailed, moveScript, type TerminalMove } from '../core/terminal-moves';
import { sessionURL } from '../core/terminal-page';
import { focusedPaneScript, parseFocusedPane, type FocusedPane } from '../core/transfer';
import { parsePaneSpots, type PaneSpot } from '../core/viewer';
import { parseWebProcess, webChanged, webChangedStatus, webCheck, webEnvironment, webPrelude, webProblem, type WebProcess } from '../core/web-process';
import { pagesNeedReload, type WebCookie } from '../core/web-sign-in';
import type { ConnectFlow, HolderHost, HostRunOptions } from './holder-host';
import { login, webAnswers, type Fetch } from './web-sign-in';

/** The host's own cookie jar: in the app, its partition's (`session.cookies`). */
export interface CookieJar {
  /** Replaces every cookie the jar has with this one. */
  replace(c: WebCookie): Promise<void>;
  clear(): Promise<void>;
}

/** A local port forwarded to the web server's. */
export interface Tunnel {
  port: number;
  /** ssh has said, since the tunnel was asked for, that the host refuses forwarding. */
  refused(): boolean;
}

/** A terminal attached to a session that no one sees. */
export interface StandInClient {
  readonly running: boolean;
  stop(): void;
}

/** What zellij alone needs of the host, on top of what any holder does. */
export interface ZellijHost extends HolderHost {
  readonly profile: Profile;
  /** What ssh is given ("" has no meaning on This Mac). */
  readonly target: string;
  /** What goes in front of every script on an ssh host ("" on This Mac). */
  readonly prelude: string;
  readonly cookies: CookieJar;
  readonly fetch: Fetch;
  /** The session poll's interval, when a test sets one. */
  readonly pollMs: number | undefined;
  /** The login token's name, kept in the host's entry so a later sign-in can revoke it. */
  readonly tokenName: string | null;
  setTokenName(name: string | null): void;
  /** Forwards a free port of this Mac to `port` on an ssh host. A problem when it couldn't. */
  openTunnel(port: number): Promise<Tunnel | string>;
  /**
   * Runs `command` in a terminal of `cols` by `rows` that no one sees: an sh script on This
   * Mac, a command for the host's shell over ssh, where it holds a session of the connection
   * until stopped. `command` is asked for once the connection has that session. Null when it
   * didn't start.
   */
  startClient(command: () => string, cols: number, rows: number): Promise<StandInClient | null>;
  /** The open pages talk to an old tunnel or with an old cookie: load them again. */
  reloadPages(): void;
}

/** How zellij's part of a flow ended: `over` when the flow was replaced meanwhile. */
export type Connected = { kind: 'connected' } | { kind: 'over' } | { kind: 'failed'; message: string };

/** How many more times `untilEnded` lists the sessions, 200 ms apart, before giving up. */
const endedChecks = 25;

const over = { kind: 'over' } as const;
const failed = (message: string): Connected => ({ kind: 'failed', message });

export class ZellijHolder implements SessionHolder {
  readonly holder = 'zellij';
  /** What runs zellij: the one the probe found, or `bin/zellij` where the profile gives zellij a home of its own. */
  zellijPath = '';
  /** The zellij the probe found. */
  private realZellij = '';
  version = '';
  /** Why this host has no zellij the app can use, or null. */
  zellijProblem: string | null = null;
  private readonly lists = new NewestAnswer();
  live: ListedSession[] = [];
  /** The web server's port as this Mac reaches it: its own on This Mac, the tunnel's over ssh. */
  localPort = 0;
  webPort = 8082;
  /** Coding agents in the running sessions, by session. */
  agents: ReadonlyMap<string, readonly AgentPane[]> = new Map();
  /** Which tabs each session's clients show. */
  private readonly shown = new ShownTabs();
  /** Each session's last terminal move (M7), so they run in turn. */
  private readonly moves = new Map<string, Promise<void>>();
  /** Each session's theme calls, in turn (`setTheme`). */
  private readonly themes = new Map<string, Promise<void>>();
  /** Kept in memory only, for the next sign-in; a new one is made when it stops working. */
  private token: string | null = null;
  private page: { port: number; cookie: string } | null = null;
  /** What the pages load from after this sign-in; they load again once the host is ready. */
  private nextPage: { port: number; cookie: string } | null = null;
  /** The web server this connection's zellij commands are for (web-process.ts). */
  private web: WebProcess | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private agentTimer: NodeJS.Timeout | null = null;
  private readonly spotCache = new Map<string, { at: number; spots: PaneSpot[] }>();

  constructor(private readonly host: ZellijHost) {}

  get baseURL(): string { return `http://127.0.0.1:${String(this.localPort)}`; }
  /** Whether the zellij in use is older than the one the app installs. */
  get outdated(): boolean { return zellijOutdated(this.version); }

  /** The profile's side of this host: Night only where its zellij is older than the app's (`nightOnlyConfig`). */
  private get side(): HostSide { return this.outdated ? { ...this.host.side, nightOnly: true } : this.host.side; }

  // MARK: Connecting

  /** Takes what the probe found of zellij. A problem when the host has none the app can use. */
  probed(kv: Record<string, string>): string | null {
    this.version = kv.version ?? '';
    this.zellijProblem = zellijProblem(kv, this.host.name);
    if (this.zellijProblem !== null) { this.zellijPath = ''; return this.zellijProblem; }
    this.realZellij = kv.zellij ?? '';
    const own = this.host.side.zellijHome === true;
    if (own && this.host.home === '') { this.zellijPath = ''; return `Could not find the home folder on ${this.host.name}.`; }
    this.zellijPath = own ? `${this.host.home}/${zellijWrapper(this.host.side)}` : this.realZellij;
    return null;
  }

  /** The zellij the probe found ('' before, or when there is none). */
  get found(): string { return this.realZellij; }

  /** Writes `bin/zellij` and `bin/shell` first, where zellij has a home of its own: the web server is the first thing that runs it. */
  private get ownHome(): string {
    return this.host.side.zellijHome === true ? writeZellijHome(this.side, this.host.home, this.realZellij) : '';
  }

  /** The web server, the tunnel to it, signing in, and the first list of the sessions. */
  async connect(flow: ConnectFlow): Promise<Connected> {
    const host = this.host;
    if (!flow.step('Starting the zellij web server')) return over;
    // Safe to send again: it starts the server only when none answers.
    let web = await host.run(this.ownHome + ensureWebServer(this.side, this.zellijPath, this.web), { timeoutMs: 25_000, rerun: true });
    if (!flow.live()) return over;
    let server = parseWebProcess(web.stdout);
    if (server === null) return failed(succeeded(web) ? "Could not read the zellij web server's environment." : summary(web));
    const problem = webProblem(server, host.profile, host.isLocal, portInStatus(web.stdout) ?? 8082);
    if (problem !== null) return failed(problem);
    if (!server.canReuse) {
      // Not sent again: it stops a server, and would then find the new one.
      web = await host.run(this.ownHome + ensureWebServer(this.side, this.zellijPath, server, true), { timeoutMs: 35_000 });
      if (!flow.live()) return over;
      server = parseWebProcess(web.stdout);
      if (server?.canReuse !== true) return failed(succeeded(web) ? "The zellij web server didn't start with Tessera's config." : summary(web));
    }
    this.web = server;
    this.webPort = portInStatus(web.stdout) ?? 8082;

    let tunnel: Tunnel | null = null;
    if (host.isLocal) {
      this.localPort = this.webPort;
    } else {
      if (!flow.step('Opening the tunnel')) return over;
      const opened = await host.openTunnel(this.webPort);
      if (!flow.live()) return over;
      if (typeof opened === 'string') return failed(opened);
      tunnel = opened;
      this.localPort = opened.port;
    }

    if (!flow.step('Signing in')) return over;
    const refused = await this.signIn(() => flow.live(), tunnel);
    if (!flow.live()) return over;
    if (refused !== null) return failed(refused);

    // Listed before it shows as ready, so the host never shows an empty list first, and before
    // its pages load again: a page of a session that has ended would start it again.
    const listed = await this.refreshSessions();
    if (!flow.live()) return over;
    if (!listed) return failed("Could not list the sessions of the zellij web server.");
    return { kind: 'connected' };
  }

  /**
   * The host shows as ready: its pages load again if the sign-in changed what they load from,
   * and both polls start. `live`: this connection is still the host's, and ready.
   */
  ready(live: () => boolean): void {
    if (this.nextPage !== null && pagesNeedReload(this.page, this.nextPage)) {
      this.page = this.nextPage;
      this.host.reloadPages();
    }
    this.startPolling(live);
    this.startWatchingAgents(live);
  }

  /**
   * Exchanges the login token for a cookie and puts it in the host's jar. The token is made
   * again when there is none, or when the server says it was revoked (401).
   */
  private async signIn(live: () => boolean, tunnel: Tunnel | null): Promise<string | null> {
    const host = this.host;
    for (let attempt = 0; attempt < 2; attempt++) {
      if (this.token === null || attempt > 0) {
        const r = await this.runZellij(freshToken(this.zellijPath, host.tokenName), { timeoutMs: 20_000 });
        if (!live()) return null;
        const created = createdToken(`${r.stdout}\n${r.stderr}`);
        if (created === null) {
          host.setTokenName(null);
          return `Could not create a zellij login token: ${summary(r)}`;
        }
        this.token = created.token;
        host.setTokenName(created.name);
      }
      const answer = await login(host.fetch, this.baseURL, this.token, host.now());
      if (!live()) return null;
      switch (answer.kind) {
        case 'newToken': continue;
        case 'failed': return answer.message;
        case 'unreachable': {
          if (tunnel === null) return answer.message;
          // The master writes the refusal as the tunnel's connection closes; give it a moment.
          await host.sleep(300);
          return tunnel.refused() ? forwardRefusedMessage(host.name) : answer.message;
        }
        case 'ok': {
          await host.cookies.replace(answer.cookie);
          this.nextPage = { port: this.localPort, cookie: answer.cookie.value };
          return null;
        }
      }
    }
    return 'zellij web rejected a freshly created login token.';
  }

  /** Revokes the login token, for good (the host is removed, or the app quits). */
  async signOut(): Promise<void> {
    const z = this.zellijPath, tokenName = this.host.tokenName, web = this.web;
    // The token is in the web server's data folder. Not revoked there, its name is kept, for
    // the next sign-in to revoke.
    if (z !== '' && tokenName !== null && web !== null) {
      await this.host.run(`(\n${webEnvironment(web)}${revokeToken(z, tokenName)}\n)`, { timeoutMs: 3000 });
      this.host.setTokenName(null);
    }
    this.token = null;
  }

  /** The web server is still the one this connection's commands are for, and answers. */
  async alive(): Promise<boolean> {
    const web = this.web;
    if (web === null || !succeeded(await this.host.run(webCheck(web), { timeoutMs: 4000, rerun: true }))) return false;
    return webAnswers(this.host.fetch, this.baseURL);
  }

  /**
   * Runs a zellij command in the web server's environment, so it sees the sessions the server
   * shows (web-process.ts). When the server has gone, the command ends without running and the
   * host connects again, to whatever server is there now.
   */
  async runZellij(script: string, o: HostRunOptions & { direct?: boolean } = {}): Promise<CommandResult> {
    const web = this.web;
    if (web === null) return commandResult({ status: webChangedStatus, stderr: 'The zellij web server is not ready.' });
    const command = webPrelude(web) + script;
    const r = await (o.direct === true ? this.host.runDirect(command, o) : this.host.run(command, o));
    if (webChanged(r) && this.web === web && isReady(this.host.state)) {
      this.host.log(`${this.host.name}: the zellij web server changed`);
      this.host.reconnect();
    }
    return r;
  }

  // MARK: Sessions

  private startPolling(live: () => boolean): void {
    const health = new PollHealth();
    const every = this.host.pollMs ?? PollHealth.everyMs;
    const tick = async () => {
      this.pollTimer = null;
      if (!live()) return;
      const { checkWeb } = health.next();
      const listed = await this.refreshSessions();
      if (!live()) return;
      const web = checkWeb ? await this.alive() : null;
      if (!live()) return;
      if (health.record(listed, web)) { this.host.reconnect(); return; }
      this.pollTimer = setTimeout(() => { void tick(); }, every);
    };
    this.stopPolls();
    this.pollTimer = setTimeout(() => { void tick(); }, every);
  }

  /** Both polls stop: the connection is being made again, or closed. */
  stopPolls(): void {
    if (this.pollTimer !== null) clearTimeout(this.pollTimer);
    if (this.agentTimer !== null) clearTimeout(this.agentTimer);
    this.pollTimer = null;
    this.agentTimer = null;
  }

  /**
   * Lists the sessions. False when the host wasn't reached, a timeout included: 0.2 took a
   * list that timed out on This Mac for an empty one.
   */
  async refreshSessions(): Promise<boolean> {
    if (this.zellijPath === '') return false;
    const asked = this.lists.ask();
    const r = await this.runZellij(listSessions(this.zellijPath), { timeoutMs: 15_000, rerun: true });
    // No session free on the connection this time: the connection is fine, the list unknown.
    if (r.sessionRefused) return true;
    // The host wasn't reached, or the web server has gone (the list script itself ends with 0).
    if (transportFailed(r) || !succeeded(r)) return false;
    // A list that came back after a later one: the store would take a session that ran again
    // for one that ended, and drop its new page.
    if (!this.lists.take(asked)) return true;
    this.live = listedBy(this.holder, sessions(r.stdout));
    this.host.events.listed();
    return true;
  }

  /** Starts a session for a folder that has none. Returns a problem, or null. */
  async startSession(displayPath: string): Promise<Outcome> {
    const name = nameForDisplayPath(displayPath);
    const r = await this.runZellij(createSession(this.side, this.zellijPath, name, expand(displayPath, this.host.home)), { timeoutMs: 30_000 });
    if (r.status === 3) return `The folder ${displayPath} no longer exists on ${this.host.name}.`;
    await this.refreshSessions();
    return this.live.some((s) => s.name === name) ? null : `zellij did not start the session: ${summary(r)}`;
  }

  async killSession(name: string): Promise<Outcome> {
    const r = await this.runZellij(killSession(this.zellijPath, name));
    if (!succeeded(r)) { await this.refreshSessions(); return summary(r); }
    await this.untilEnded(name);
    return null;
  }

  async deleteSession(name: string): Promise<Outcome> {
    const r = await this.runZellij(deleteSession(this.zellijPath, name));
    if (!succeeded(r)) { await this.refreshSessions(); return summary(r); }
    await this.untilEnded(name);
    return null;
  }

  /**
   * zellij lists a session it has just ended as running for a moment longer. Meanwhile the app
   * would show its terminal again, and that page would make zellij's web server start it again.
   */
  private async untilEnded(name: string): Promise<void> {
    for (let i = 0; ; i++) {
      if (!(await this.refreshSessions()) || this.status(name) !== 'running' || i >= endedChecks) return;
      await new Promise((r) => setTimeout(r, 200));
    }
  }

  status(name: string): SessionStatus { return sessionStatus(this.live, name); }

  // MARK: Agents

  /**
   * Asks zellij what every pane of the running sessions is doing: those with an agent every
   * 2 s, the others every 10 (to notice an agent starting there).
   */
  private startWatchingAgents(live: () => boolean): void {
    if (!agentPollSupported(this.version)) return;
    let tick = 0;
    const step = async () => {
      this.agentTimer = null;
      if (!live()) return;
      const running = this.live.filter((s) => !s.exited).map((s) => s.name);
      const due = agentsDue(tick, running, (s) => (this.agents.get(s)?.length ?? 0) > 0);
      if (due.length > 0 && this.zellijPath !== '') {
        const asked = this.host.now();
        const r = await this.runZellij(listPanesScript(this.zellijPath, due), { timeoutMs: 15_000, rerun: true });
        if (!live()) return;
        const parts = splitSessions(r.stdout);
        const next = agentsAfterPoll(this.agents, running, parts);
        this.shown.polled(asked, running, parts);
        if (sameAgents(next, this.agents)) {
          this.host.events.agentsPolled();
        } else {
          this.agents = next;
          this.host.events.agentsChanged();
        }
      }
      tick += 1;
      this.agentTimer = setTimeout(() => { void step(); }, agentPoll.everyMs);
    };
    void step();
  }

  /** The app is about to show `tab` in the session's terminal (attention counts it at once). */
  willShow(session: string, tab: number): void { this.shown.willShow(session, tab, this.host.now()); }

  shownTabs(session: string): ReadonlySet<number> | undefined { return this.shown.tabs(session); }

  /** Shows the agent's tab and pane in its session (once a terminal is attached) and marks it seen. */
  async focus(session: string, tab: number, pane: number): Promise<void> {
    this.shown.switchBegan(session);
    await this.runZellij(focusScript(this.zellijPath, session, tab, pane), { timeoutMs: 20_000 });
    this.shown.switchEnded(session, this.host.now());
  }

  /**
   * One of the terminal's own moves in `session` (M7): a zellij tab or pane. A new tab or pane
   * starts in the session's folder. A tab switch is told to the agent poll as `focus` tells it.
   * Answers a problem.
   */
  async terminalMove(session: string, move: TerminalMove): Promise<Outcome> {
    const last = this.moves.get(session) ?? Promise.resolve();
    // One at a time, in the order pressed: two quick ⇧⌘] are two tabs on, in turn.
    const run = last.then(() => this.runMove(session, move));
    const kept = run.then(() => undefined, () => undefined);
    this.moves.set(session, kept);
    void kept.then(() => { if (this.moves.get(session) === kept) this.moves.delete(session); });
    return run;
  }

  /** A move of the session's is pressed or running. */
  moveBusy(session: string): boolean { return this.moves.has(session); }

  private async runMove(session: string, move: TerminalMove): Promise<Outcome> {
    const display = displayPathForName(session);
    const folder = display === null ? null : expand(display, this.host.home);
    const tab = changesTab(move);
    if (tab) {
      this.shown.switchBegan(session);
      this.shown.willShowUnknown(session, this.host.now());
    }
    try {
      // The wait for the terminal is up to 40 tries of a zellij command: as `focus` gives it.
      const r = await this.runZellij(moveScript(this.zellijPath, session, move, folder), { timeoutMs: 20_000 });
      return succeeded(r) ? null : moveFailed(session, summary(r));
    } finally {
      if (tab) this.shown.switchEnded(session, this.host.now());
    }
  }

  /**
   * Day or Night in a session's zellij, after any still on its way there: the last asked wins.
   * Whether it switched.
   */
  setTheme(session: string, dark: boolean): Promise<boolean> {
    const last = this.themes.get(session) ?? Promise.resolve();
    const run = last.then(async () => {
      const r = await this.runZellij(themeScript(this.zellijPath, session, dark), { timeoutMs: 20_000, rerun: true });
      // Says nothing when it switched; otherwise why not (a session whose config pins one theme).
      const ok = succeeded(r) && r.stdout.trim() === '';
      if (!ok) this.host.log(`${this.host.name}: the theme of ${session}: ${summary(r)}`);
      return ok;
    });
    const kept = run.then(() => undefined, () => undefined);
    this.themes.set(session, kept);
    void kept.then(() => { if (this.themes.get(session) === kept) this.themes.delete(session); });
    return run.catch(() => false);
  }

  async markSeen(session: string, pane: number): Promise<void> {
    await this.runZellij(markSeenScript(this.zellijPath, session, pane), { timeoutMs: 10_000 });
  }

  /** A new tab called `name`, in `folder`, whose shell is given `line`. */
  async newTab(session: string, { name, folder, line, what, shown }: NewTab): Promise<Result<number>> {
    // A tab opened by the stand-in client isn't the one the terminal shows once it attaches: it
    // shows the first. So a session being shown is given time for its terminal to attach.
    if (shown) await this.runZellij(`${waitForClient(this.zellijPath, session)}true`, { timeoutMs: 15_000 });
    const opened = await this.withClient(session, () => this.runZellij(newTabScript(this.zellijPath, session, name, folder), { timeoutMs: 15_000 }));
    if (!opened.ok) return opened;
    const r = opened.value;
    const { before, after } = newTabOutput(r.stdout);
    let pane = r.status === 3 ? null : newShellPane(name, before, after);
    // A slow host may not list the new tab yet.
    for (let i = 0; pane === null && r.status !== 3 && i < 5; i++) {
      await this.host.sleep(500);
      const l = await this.runZellij(listPanesScript(this.zellijPath, [session]), { timeoutMs: 10_000 });
      pane = newShellPane(name, before, splitSessions(l.stdout)[0]?.json ?? '');
    }
    if (pane === null) return { ok: false, message: `Could not open a new tab in ${session}: ${summary(r)}` };
    const typed = await this.runZellij(typeScript(this.zellijPath, session, pane, `${line}\r`), { timeoutMs: 10_000 });
    return succeeded(typed) ? { ok: true, value: pane } : { ok: false, message: `Could not start ${what}: ${summary(typed)}` };
  }

  // MARK: Panes, for the tessera command

  /** Types `text` into a pane: pasted, then Return unless `enter` is false. */
  async send(session: string, pane: number, text: string, enter: boolean): Promise<Outcome> {
    const r = await this.runZellij(paneSend(this.zellijPath, session, pane, text, enter), { timeoutMs: 15_000 });
    return succeeded(r) ? null : `Couldn't type into pane ${String(pane)} of ${session}: ${summary(r)}`;
  }

  /** What a pane shows, with its scrollback when `full`, its colours and styles when `ansi`. */
  async screen(session: string, pane: number, { full, ansi }: { full: boolean; ansi: boolean }): Promise<Result<string>> {
    const r = await this.runZellij(paneRead(this.zellijPath, session, pane, full, ansi), { timeoutMs: 20_000, rerun: true, direct: true });
    return succeeded(r) ? { ok: true, value: r.stdout } : { ok: false, message: `Couldn't read pane ${String(pane)} of ${session}: ${summary(r)}` };
  }

  /** Presses keys (zellij's names, from `zellijKey`) in a pane. */
  async keys(session: string, pane: number, keys: readonly string[]): Promise<Outcome> {
    const r = await this.runZellij(keysScript(this.zellijPath, session, pane, keys), { timeoutMs: 15_000 });
    return succeeded(r) ? null : `Couldn't press keys in pane ${String(pane)} of ${session}: ${summary(r)}`;
  }

  /** Types text into a pane, character by character, with no Return. */
  async typeText(session: string, pane: number, text: string): Promise<Outcome> {
    const r = await this.runZellij(typeScript(this.zellijPath, session, pane, text), { timeoutMs: 15_000 });
    return succeeded(r) ? null : `Couldn't type into pane ${String(pane)} of ${session}: ${summary(r)}`;
  }

  /** Writes bytes to a pane as they are. */
  async writeBytes(session: string, pane: number, bytes: Uint8Array): Promise<Outcome> {
    const r = await this.runZellij(writeScript(this.zellijPath, session, pane, bytes), { timeoutMs: 30_000, direct: true });
    return succeeded(r) ? null : `Couldn't write to pane ${String(pane)} of ${session}: ${summary(r)}`;
  }

  /** A pane's screen each time it changes, until the pane or its session goes or `stop`. */
  watch(session: string, pane: number, ansi: boolean, onScreen: (dump: string) => void): Result<PaneWatch> {
    const frames = new ScreenFrames();
    let stopped = false;
    let ended: (end: WatchEnd) => void = () => undefined;
    const done = new Promise<WatchEnd>((resolve) => { ended = resolve; });
    const stream = this.host.stream(() => {
      const web = this.web;
      if (web === null) return { ok: false, message: `${this.host.name} is not connected.` };
      return { ok: true, value: webPrelude(web) + watchScript(this.zellijPath, session, pane, ansi) };
    }, {
      data: (bytes) => { for (const f of frames.push(bytes)) onScreen(f); },
      end: (code) => { ended(stopped ? 'stopped' : code === watchExit.paneGone ? 'paneGone' : code === watchExit.sessionGone ? 'sessionGone' : 'lost'); },
    });
    if (!stream.ok) return stream;
    return { ok: true, value: { done, stop: () => { if (stopped) return; stopped = true; stream.value.stop(); } } };
  }

  async focusPane(session: string, pane: number): Promise<void> {
    await this.runZellij(paneFocus(this.zellijPath, session, pane), { timeoutMs: 20_000 });
  }

  // MARK: Clients

  /** How many terminals are attached to a session (null when it can't be told). */
  async clientCount(session: string): Promise<number | null> {
    const r = await this.runZellij(`${shq(this.zellijPath)} --session ${shq(session)} action list-clients 2>/dev/null`, { timeoutMs: 10_000, rerun: true });
    return succeeded(r) ? clientCount(r.stdout) : null;
  }

  /**
   * Turns web sharing on for a session started elsewhere with sharing off, so the app can show
   * it. A hidden client of the app's terminal size is attached meanwhile if none is, so the
   * session isn't resized twice.
   */
  async shareSession(session: string, cols: number, rows: number): Promise<Outcome> {
    if (this.zellijPath === '') return `${this.host.name} is not connected.`;
    const shared = await this.withClient(session, () => this.runZellij(shareSession(this.zellijPath, session), { timeoutMs: 20_000 }), cols, rows);
    if (!shared.ok) return shared.message;
    return succeeded(shared.value) ? null : `Couldn't turn web sharing on for ${session}: ${summary(shared.value)}`;
  }

  /**
   * Runs `body` while a client is attached to the session: zellij carries out some actions only
   * for a session that has one. When none is, a hidden client is, for as long as `body` runs.
   */
  async withClient<T>(session: string, body: () => Promise<T>, cols = 160, rows = 48): Promise<Result<T>> {
    const host = this.host;
    const attached = await this.clientCount(session);
    if (attached === null) return { ok: false, message: `Couldn't reach ${session} on ${host.name}.` };
    let hidden: StandInClient | null = null;
    try {
      if (attached === 0) {
        const web = this.web;
        if (web === null) return { ok: false, message: `${host.name} is not connected.` };
        hidden = await host.startClient(() => host.isLocal
          ? webPrelude(web) + zellijAttach(this.zellijPath, session)
          : hiddenClientCommand(this.zellijPath, session, host.prelude + webPrelude(web)), cols, rows);
        if (hidden === null) return { ok: false, message: `Couldn't start a client for ${session}.` };
        let joined = false;
        for (let i = 0; i < 40 && !joined; i++) {
          await new Promise((r) => setTimeout(r, 250));
          joined = ((await this.clientCount(session)) ?? 0) > 0;
          if (!hidden.running) break;
        }
        if (!joined) return { ok: false, message: `Couldn't attach a client to ${session}.` };
      }
      return { ok: true, value: await body() };
    } finally {
      hidden?.stop();
    }
  }

  /** What to type in a terminal on this Mac to attach to a session of this host. */
  attachCommand(session: string): string {
    const host = this.host;
    return attachCommand({
      local: host.isLocal, zellijPath: this.zellijPath, target: host.target,
      socketDir: host.isLocal ? host.profile.zellijSocketDir : null, prelude: host.prelude,
      environment: this.web === null ? '' : webEnvironment(this.web),
    }, session);
  }

  // MARK: Where its panes are

  /** Where the panes of a session are, and their folders; kept for 3 s. */
  async paneSpots(session: string): Promise<PaneSpot[]> {
    const kept = this.spotCache.get(session);
    if (kept !== undefined && this.host.now() - kept.at < 3000) return kept.spots;
    const r = await this.runZellij(`${shq(this.zellijPath)} --session ${shq(session)} action list-panes --json --all 2>/dev/null`, { timeoutMs: 10_000, rerun: true });
    const spots = parsePaneSpots(r.stdout);
    this.spotCache.set(session, { at: this.host.now(), spots });
    return spots;
  }

  async focusedPane(session: string, cursor: { x: number; y: number } | null): Promise<FocusedPane | null> {
    // By `run`, not `runZellij`, as before the split: a web server that has gone doesn't make
    // this one connect again.
    const r = await this.host.run(focusedPaneScript(this.zellijPath, session), { timeoutMs: 10_000 });
    return parseFocusedPane(r.stdout, session, cursor);
  }

  /** zellij's page for the session, through the web server's port on this Mac. */
  view(session: string): TerminalView | null {
    if (!isReady(this.host.state) || this.localPort === 0) return null;
    return { kind: 'page', port: this.localPort, url: sessionURL(this.localPort, session) };
  }
}
