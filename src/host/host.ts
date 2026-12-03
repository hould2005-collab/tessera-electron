// One per host entry: its connection, the commands run on it, signing in to its web server,
// and the session poll. It talks to the store only through `HostDeps` and `HostEvents`, so a
// test runs it against This Mac or a Docker host with nothing else of the app.
//
// The connect flow: the ssh master (not on This Mac), the probe, the web server, the tunnel,
// signing in; then the sessions are listed and polled. Every wait in it is followed by a check
// that the flow is still the newest (`Connection`), so a flow that was replaced stops there.

import { listPanesScript, focusScript, markSeenScript, newShellPane, newTabOutput, newTabScript, parsePanes, splitSessions, typeScript, type AgentPane } from '../core/agents';
import { paneFocus, paneRead, paneSend, startLine, via, type Result } from '../core/cli';
import { commandResult, mayHaveRunMessage, sendAgain, sessionWasRefused, succeeded, summary, transportFailed, type CommandResult } from '../core/command-result';
import { editorFolder, editorFrom, editorLine, editorName, editorProbe, editorTabName } from '../core/editor-tab';
import { afterWake, Connection, isReady, PollHealth, type HostState } from '../core/connection';
import { isLocal, sshTarget, type HostConfig } from '../core/host-config';
import { cp, open, realpath } from 'node:fs/promises';
import { createSession, deleteSession, ensureWebServer, freshToken, hostZellijEnvironment, killSession, listFolders, listSessions, probe, resolveFolder, revokeToken, shareSession, themeScript, waitForClient } from '../core/host-scripts';
import { agentPoll, agentPollSupported, agentsDue, attachCommand, clientCount, hiddenClientCommand, zellijAttach } from '../core/host-sessions';
import { agentInstalled, zellijOutdated } from '../core/installs';
import { agentLaunch, agentPrograms, agentTools, parseAgentTools } from '../core/agent-launch';
import type { AgentKind } from '../core/conversation';
import { installAgent, prepareSocket, socketPath, zellijTarget, zellijVersion, type Agent, type ToolState } from '../core/host-setup';
import { installEntry } from '../core/logs';
import { lastPathComponent, standardizingPath } from '../core/ns-path';
import { linesScript } from '../core/path-preview';
import { pathHits, pathTries, type PathHit, type ScreenRow } from '../core/paths-on-screen';
import { abbreviate, displayPathForName, expand, nameForDisplayPath, problemWithDisplayPath } from '../core/session-name';
import { ShownTabs } from '../core/tabs';
import { changesTab, moveFailed, moveScript, type TerminalMove } from '../core/terminal-moves';
import { createdToken, keyValues, portInStatus, sessions, type ListedSession } from '../core/parsing';
import type { HostSide, Profile } from '../core/profile';
import { controlPath } from '../core/socket-paths';
import { forwardRefused, forwardRefusedMessage, SessionBudget, sessionLimits, sshArgs, zellijProblem, type SessionUse, type SSHSetup } from '../core/ssh';
import { fillSetupPrompt } from '../core/setup-prompt';
import { shq } from '../core/shell';
import { catScript, channelLoop, placeScript, sizeInBytes, sizeScript, tarScript, type Place } from '../core/transfer';
import { editScript, existScript, isWithin, listScript, parsePaneSpots, parseList, parseStat, readScript, readWithinScript, statScript, type FileInfo, type PaneSpot } from '../core/viewer';
import { parseWebProcess, webChanged, webChangedStatus, webCheck, webEnvironment, webPrelude, webProblem, type WebProcess } from '../core/web-process';
import { fetchProblem, pagesNeedReload, type WebCookie } from '../core/web-sign-in';
import { ShellChannel } from './channel';
import { HiddenClient } from './hidden-client';
import { installZellij, runOnce } from './installs';
import type { LogFile } from './logs';
import { macRelay, type Relay } from './relay';
import { fetchInto, sendItems, type PasteItem, type Progress, type Spawn, type TransferJob } from './transfers';
import { defaultTimeoutMs, run, start, stopGroup, type PipedChild } from './process';
import type { ChildProcess } from 'node:child_process';
import { keysScript, writeScript } from '../core/pane-keys';
import { ScreenFrames, watchExit, watchScript } from '../core/pane-watch';
import { SSHMaster, sshPath } from './ssh-master';
import { login, webAnswers, type Fetch } from './web-sign-in';

/** The host's own cookie jar: in the app, its partition's (`session.cookies`). */
export interface CookieJar {
  /** Replaces every cookie the jar has with this one. */
  replace(c: WebCookie): Promise<void>;
  clear(): Promise<void>;
}

export interface HostTiming {
  /** The session poll (PollHealth.everyMs). Tests make it shorter. */
  pollMs: number;
}

/** What a host needs from the app. */
export interface HostDeps {
  profile: Profile;
  side: HostSide;
  /** The environment for every command on this Mac: `localEnvironment` with the profile's socket folder. */
  env: Record<string, string>;
  /** The test profile's own ssh files, or null. */
  isolated: SSHSetup['isolated'];
  cookies: CookieJar;
  fetch: Fetch;
  /** A free port on 127.0.0.1, for the tunnel. */
  freePort(): Promise<number>;
  now(): number;
  log(line: string): void;
  installLog: LogFile;
  /** For the zellij release (the relay): in the app Electron's `net.fetch`, so the system proxy holds. */
  downloads: Fetch;
  timing?: Partial<HostTiming>;
  /**
   * The socket on this Mac this host's `tessera` reaches, once the app listens there; null when
   * it can't. ssh hosts only: the host's own socket is forwarded to it.
   */
  commandSocket?: () => Promise<string | null>;
  /** A line for commands.log. */
  note?: (line: string) => void;
}

/** How a watch on a pane ended. */
export type WatchEnd = 'paneGone' | 'sessionGone' | 'stopped' | 'lost';

export interface PaneWatch {
  stop(): void;
  readonly done: Promise<WatchEnd>;
}

/** What a host tells the store. */
export interface HostEvents {
  /** Its state changed, or what the probe found. */
  changed(h: Host): void;
  /** The sessions were listed (every poll). */
  listed(h: Host): void;
  /** Its entry changed (the login token's name), to be saved. */
  configChanged(h: Host): void;
  /** Its open pages talk to an old tunnel or with an old cookie: load them again. */
  reloadPages(h: Host): void;
  /** The agents changed; `before` is what they were. */
  agentsChanged(h: Host, before: ReadonlyMap<string, readonly AgentPane[]>): void;
  /** The agent poll answered with nothing new: the person may still have looked (attention's sweep). */
  agentsPolled(h: Host): void;
}

export interface HostRunOptions {
  timeoutMs?: number;
  input?: Uint8Array | string;
  /**
   * It is safe to run twice (a read, a poll), so when a channel is lost after it was sent it is
   * sent again. Otherwise it fails with "it may have run".
   */
  rerun?: boolean;
}

/** How many more times `untilEnded` lists the sessions, 200 ms apart, before giving up. */
const endedChecks = 25;

export class Host {
  readonly id: string;
  home = '';
  zellijPath = '';
  version = '';
  /** `uname -sm` of the host, e.g. "Linux x86_64". */
  system = '';
  /** The zsh this host's sessions run ("" when it has none). */
  zsh = '';
  /** Why this host has no zellij the app can use, or null. */
  zellijProblem: string | null = null;
  live: ListedSession[] = [];
  localPort = 0;
  webPort = 8082;
  /** Coding agents in the running sessions, by session. */
  agents: ReadonlyMap<string, readonly AgentPane[]> = new Map();
  /** Which tabs each session's clients show. */
  readonly shown = new ShownTabs();
  /** Each session's last terminal move (M7), so they run in turn. */
  private readonly moves = new Map<string, Promise<void>>();
  /** Each session's theme calls, in turn (`setTheme`). */
  private readonly themes = new Map<string, Promise<void>>();
  /** Which agents the host's shell finds. Empty until checked. */
  tools: Readonly<Record<string, ToolState>> = {};
  /** Whether each conversation agent's program would start here, as last reported (`parseAgentTools`). */
  launches: Readonly<Record<string, boolean>> = {};
  /** The editor its sessions' shell has (`$EDITOR`, else `$VISUAL`, else vi). null until asked. */
  editor: string | null = null;
  /** What the app is installing there now ("zellij 0.46.1 (sending it from this Mac)"). */
  installing: string | null = null;

  private cfg: HostConfig;
  private readonly connection = new Connection();
  private readonly master: SSHMaster | null;
  private readonly setup: SSHSetup;
  /** Goes in front of every script on an ssh host (the profile's zellij socket folder there). */
  private readonly prelude: string;
  private channels: ShellChannel[] = [];
  /** Channels closed whose process hasn't ended yet: their sessions are still sshd's. */
  private closing = 0;
  private readonly budget = new SessionBudget();
  private readonly waiting: (() => void)[] = [];
  /** Kept in memory only, for the next sign-in; a new one is made when it stops working. */
  private token: string | null = null;
  private page: { port: number; cookie: string } | null = null;
  /** What the pages load from after this sign-in; they load again once the host is ready. */
  private nextPage: { port: number; cookie: string } | null = null;
  /** The web server this connection's zellij commands are for (web-process.ts). */
  private web: WebProcess | null = null;
  private readyFlow = 0;
  private pollTimer: NodeJS.Timeout | null = null;
  private agentTimer: NodeJS.Timeout | null = null;
  private readonly timers = new Set<NodeJS.Timeout>();
  private stopped = false;
  private readonly spotCache = new Map<string, { at: number; spots: PaneSpot[] }>();
  /** The host's end of `tessera`'s socket while it is forwarded. */
  private forwarded: string | null = null;
  private readonly watchers = new Set<ChildProcess>();
  /** The agents' programs running for this host's agent tabs. */
  private readonly agentPrograms = new Set<ChildProcess>();

  constructor(config: HostConfig, private readonly deps: HostDeps, private readonly events: HostEvents) {
    this.cfg = config;
    this.id = config.id;
    this.setup = { target: sshTarget(config), controlPath: controlPath(deps.profile, config.id), isolated: deps.isolated };
    this.prelude = isLocal(config) ? '' : hostZellijEnvironment(deps.profile);
    this.master = isLocal(config) ? null : new SSHMaster(this.setup, deps.env);
    this.master?.onExit(() => { this.dropped(); });
  }

  get config(): HostConfig { return this.cfg; }
  get name(): string { return this.cfg.name; }
  get isLocal(): boolean { return isLocal(this.cfg); }
  get target(): string { return this.setup.target; }
  get state(): HostState { return this.connection.state; }
  get baseURL(): string { return `http://127.0.0.1:${String(this.localPort)}`; }

  /** Full access for `tessera` on this host: the person turns it on or off. */
  setFullAccess(on: boolean): void {
    if (this.cfg.fullAccess === on) return;
    this.cfg = { ...this.cfg, fullAccess: on };
    this.events.configChanged(this);
  }

  /** The shell setup prompt for this host, from a template. */
  setupPrompt(template: string): string {
    return fillSetupPrompt(template, { host: this.name, ssh: this.isLocal ? null : this.target, system: this.system, zsh: this.zsh }, `${this.deps.profile.hostFolder}/config.kdl`);
  }

  // MARK: Connecting

  connect(): void {
    if (this.stopped) return;
    const flow = this.connection.begin(this.firstStep());
    this.events.changed(this);
    void this.flow(flow);
  }

  /** The Mac woke or its network changed. A failed host tries again at once. */
  wake(): void {
    switch (afterWake(this.state)) {
      case 'check': void this.check(); break;
      case 'connect': this.connect(); break;
      case 'nothing': break;
    }
  }

  /** Whether the connection and the web server still answer; reconnects if not. */
  async check(): Promise<void> {
    if (!isReady(this.state)) return;
    const flow = this.readyFlow;
    const ok = (this.master === null || await this.master.check()) && await this.webAlive();
    if (!ok && this.connection.live(flow) && isReady(this.state)) this.connect();
  }

  /** Revokes the login token and closes the connection, for good (removed, or the app quits). */
  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    this.connection.stop();
    this.clearPoll();
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    const z = this.zellijPath, tokenName = this.cfg.tokenName, web = this.web;
    // The token is in the web server's data folder. Not revoked there, its name is kept, for
    // the next sign-in to revoke.
    if (z !== '' && tokenName !== null && web !== null) {
      await this.run(`(\n${webEnvironment(web)}${revokeToken(z, tokenName)}\n)`, { timeoutMs: 3000 });
      this.setTokenName(null);
    }
    // Rule 5: the socket is there only while connected. sshd leaves the file when the forward ends.
    if (this.forwarded !== null) await this.run(`rm -f ${shq(this.forwarded)}`, { timeoutMs: 3000 });
    this.forwarded = null;
    for (const w of this.watchers) stopGroup(w);
    for (const a of this.agentPrograms) stopGroup(a);
    this.token = null;
    this.closeChannels();
    await this.master?.stop();
    this.events.changed(this);
  }

  private firstStep(): string { return this.isLocal ? 'Starting' : `Connecting to ${this.target}`; }

  private step(flow: number, step: string): boolean {
    if (!this.connection.step(flow, step)) return false;
    this.events.changed(this);
    return true;
  }

  private async flow(flow: number): Promise<void> {
    const live = () => this.connection.live(flow) && !this.stopped;
    this.clearPoll();
    let mark = 0;
    if (this.master !== null) {
      this.closeChannels();
      const problem = await this.master.start();
      if (!live()) return;
      if (problem !== null) { this.fail(flow, problem); return; }
    }

    if (!this.step(flow, 'Looking for zellij')) return;
    const found = await this.run(probe, { timeoutMs: 25_000, rerun: true });
    if (!live()) return;
    const kv = keyValues(found.stdout);
    if (!succeeded(found) && Object.keys(kv).length === 0) { this.fail(flow, `Could not run commands: ${summary(found)}`); return; }
    this.home = kv.home ?? this.home;
    this.system = kv.system ?? this.system;
    this.zsh = kv.zsh ?? '';
    this.version = kv.version ?? '';
    this.zellijProblem = zellijProblem(kv, this.name);
    if (this.zellijProblem !== null) { this.zellijPath = ''; this.fail(flow, this.zellijProblem); return; }
    this.zellijPath = kv.zellij ?? '';

    if (!this.step(flow, 'Starting the zellij web server')) return;
    // Safe to send again: it starts the server only when none answers.
    let web = await this.run(ensureWebServer(this.side, this.zellijPath, this.web), { timeoutMs: 25_000, rerun: true });
    if (!live()) return;
    let server = parseWebProcess(web.stdout);
    if (server === null) { this.fail(flow, succeeded(web) ? "Could not read the zellij web server's environment." : summary(web)); return; }
    const problem = webProblem(server, this.deps.profile, this.isLocal, portInStatus(web.stdout) ?? 8082);
    if (problem !== null) { this.fail(flow, problem); return; }
    if (!server.canReuse) {
      // Not sent again: it stops a server, and would then find the new one.
      web = await this.run(ensureWebServer(this.side, this.zellijPath, server, true), { timeoutMs: 35_000 });
      if (!live()) return;
      server = parseWebProcess(web.stdout);
      if (server?.canReuse !== true) { this.fail(flow, succeeded(web) ? "The zellij web server didn't start with Tessera's config." : summary(web)); return; }
    }
    this.web = server;
    this.webPort = portInStatus(web.stdout) ?? 8082;

    if (this.master === null) {
      this.localPort = this.webPort;
    } else {
      if (!this.step(flow, 'Opening the tunnel')) return;
      mark = this.master.mark;
      const port = await this.openTunnel();
      if (!live()) return;
      if (typeof port === 'string') { this.fail(flow, port); return; }
      this.localPort = port;
    }

    if (!this.step(flow, 'Signing in')) return;
    const refused = await this.signIn(live, mark);
    if (!live()) return;
    if (refused !== null) { this.fail(flow, refused); return; }

    // Listed before it shows as ready, so the host never shows an empty list first, and before
    // its pages load again: a page of a session that has ended would start it again.
    const listed = await this.refreshSessions();
    if (!live()) return;
    if (!listed) { this.fail(flow, "Could not list the sessions of the zellij web server."); return; }
    if (!this.connection.ready(flow)) return;
    this.readyFlow = flow;
    this.events.changed(this);
    if (this.nextPage !== null && pagesNeedReload(this.page, this.nextPage)) {
      this.page = this.nextPage;
      this.events.reloadPages(this);
    }
    this.startPolling(flow);
    this.startWatchingAgents(flow);
    await this.openCommandForward(live);
    await this.refreshTools();
    if (!live()) return;
    await this.refreshEditor();
  }

  /**
   * Lets `tessera` on the host reach the app: a socket there, forwarded over the master to this
   * host's own socket on the Mac, so the app knows who asks. Every flow starts a new master, so
   * there is no earlier forward to cancel. The host works without it, so a failure is only logged.
   */
  private async openCommandForward(live: () => boolean): Promise<void> {
    const master = this.master;
    this.forwarded = null;
    if (master === null || this.home === '' || this.deps.commandSocket === undefined) return;
    const local = await this.deps.commandSocket();
    if (local === null || !live()) return;
    const remote = socketPath(this.deps.side, this.home, via(this.id));
    const note = this.deps.note ?? (() => undefined);
    const prep = await this.run(prepareSocket(remote), { timeoutMs: 10_000, rerun: true });
    if (!live()) return;
    if (!succeeded(prep)) { note(`${this.name}: couldn't ready ${remote}: ${summary(prep)}`); return; }
    const fwd = await master.ssh({ kind: 'forward', op: 'forward', direction: 'R', spec: `${remote}:${local}` }, { timeoutMs: 10_000 });
    if (!succeeded(fwd)) { note(`${this.name}: couldn't forward ${remote}: ${summary(fwd)}`); return; }
    if (live()) this.forwarded = remote;
  }

  /**
   * Forwards a free local port to the web server. The port is tried again once with another:
   * something on this Mac can take it between looking and binding.
   */
  private async openTunnel(): Promise<number | string> {
    const master = this.master;
    if (master === null) return this.webPort;
    let last: CommandResult | null = null;
    for (let i = 0; i < 2; i++) {
      const port = await this.deps.freePort();
      const spec = `127.0.0.1:${String(port)}:127.0.0.1:${String(this.webPort)}`;
      const r = await master.ssh({ kind: 'forward', op: 'forward', direction: 'L', spec }, { timeoutMs: 10_000 });
      if (succeeded(r)) return port;
      last = r;
    }
    return `Could not open the tunnel: ${last === null ? 'no port' : summary(last)}`;
  }

  /**
   * Exchanges the login token for a cookie and puts it in the host's jar. The token is made
   * again when there is none, or when the server says it was revoked (401).
   */
  private async signIn(live: () => boolean, mark: number): Promise<string | null> {
    for (let attempt = 0; attempt < 2; attempt++) {
      if (this.token === null || attempt > 0) {
        const r = await this.runZellij(freshToken(this.zellijPath, this.cfg.tokenName), { timeoutMs: 20_000 });
        if (!live()) return null;
        const created = createdToken(`${r.stdout}\n${r.stderr}`);
        if (created === null) {
          this.setTokenName(null);
          return `Could not create a zellij login token: ${summary(r)}`;
        }
        this.token = created.token;
        this.setTokenName(created.name);
      }
      const answer = await login(this.deps.fetch, this.baseURL, this.token, this.deps.now());
      if (!live()) return null;
      switch (answer.kind) {
        case 'newToken': continue;
        case 'failed': return answer.message;
        case 'unreachable': {
          if (this.master === null) return answer.message;
          // The master writes the refusal as the tunnel's connection closes; give it a moment.
          await this.sleep(300);
          return forwardRefused(this.master.logSince(mark)) ? forwardRefusedMessage(this.name) : answer.message;
        }
        case 'ok': {
          await this.deps.cookies.replace(answer.cookie);
          this.nextPage = { port: this.localPort, cookie: answer.cookie.value };
          return null;
        }
      }
    }
    return 'zellij web rejected a freshly created login token.';
  }

  private fail(flow: number, message: string): void {
    const delay = this.connection.fail(flow, message);
    if (delay === null) return;
    this.deps.log(`${this.name}: ${message}`);
    this.events.changed(this);
    this.later(delay * 1000, () => {
      const next = this.connection.retry(flow, this.firstStep());
      if (next === null) return;
      this.events.changed(this);
      void this.flow(next);
    });
  }

  /** The master exited by itself: the connection dropped (network, sleep, the host restarted). */
  private dropped(): void {
    if (this.stopped) return;
    this.closeChannels();
    this.clearPoll();
    const { flow, delay } = this.connection.lost(`Reconnecting to ${this.target}`);
    this.events.changed(this);
    this.later(delay * 1000, () => { if (this.connection.live(flow)) void this.flow(flow); });
  }

  private setTokenName(name: string | null): void {
    if (this.cfg.tokenName === name) return;
    this.cfg = { ...this.cfg, tokenName: name };
    this.events.configChanged(this);
  }

  // MARK: Sessions

  private startPolling(flow: number): void {
    const health = new PollHealth();
    const every = this.deps.timing?.pollMs ?? PollHealth.everyMs;
    const tick = async () => {
      this.pollTimer = null;
      const live = () => this.connection.live(flow) && isReady(this.state) && !this.stopped;
      if (!live()) return;
      const { checkWeb } = health.next();
      const listed = await this.refreshSessions();
      if (!live()) return;
      const web = checkWeb ? await this.webAlive() : null;
      if (!live()) return;
      if (health.record(listed, web)) { this.connect(); return; }
      this.pollTimer = setTimeout(() => { void tick(); }, every);
    };
    this.clearPoll();
    this.pollTimer = setTimeout(() => { void tick(); }, every);
  }

  private clearPoll(): void {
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
    const r = await this.runZellij(listSessions(this.zellijPath), { timeoutMs: 15_000, rerun: true });
    // No session free on the connection this time: the connection is fine, the list unknown.
    if (r.sessionRefused) return true;
    // The host wasn't reached, or the web server has gone (the list script itself ends with 0).
    if (transportFailed(r) || !succeeded(r)) return false;
    this.live = sessions(r.stdout);
    this.events.listed(this);
    return true;
  }

  /**
   * Absolute folder on the host for what the user typed ("~/x", "/x", "x"), made canonical by
   * the host's own `cd && pwd`. Gives the "~" form.
   */
  async resolveFolder(input: string): Promise<Result<string>> {
    if (this.home === '') return { ok: false, message: `${this.name} is not connected yet.` };
    const absolute = expand(input, this.home);
    const r = await this.run(resolveFolder(absolute), { timeoutMs: 15_000, rerun: true });
    const resolved = r.stdout.replace(/[\r\n]+$/, '');
    if (!succeeded(r) || !resolved.startsWith('/')) {
      return { ok: false, message: `There is no folder ${abbreviate(absolute, this.home)} on ${this.name}.` };
    }
    const shown = abbreviate(resolved, this.home);
    const problem = problemWithDisplayPath(shown);
    return problem === null ? { ok: true, value: shown } : { ok: false, message: problem };
  }

  async folderNames(displayPath: string): Promise<string[]> {
    if (this.home === '') return [];
    const r = await this.run(listFolders(expand(displayPath, this.home)), { timeoutMs: 10_000, rerun: true });
    return r.stdout.split(/\r\n|\n|\r/).filter((l) => l !== '');
  }

  /** Starts a session for a folder that has none. Returns a problem, or null. */
  async startSession(displayPath: string): Promise<string | null> {
    const name = nameForDisplayPath(displayPath);
    const r = await this.runZellij(createSession(this.side, this.zellijPath, name, expand(displayPath, this.home)), { timeoutMs: 30_000 });
    if (r.status === 3) return `The folder ${displayPath} no longer exists on ${this.name}.`;
    await this.refreshSessions();
    return this.live.some((s) => s.name === name) ? null : `zellij did not start the session: ${summary(r)}`;
  }

  async killSession(name: string): Promise<string | null> {
    const r = await this.runZellij(killSession(this.zellijPath, name));
    if (!succeeded(r)) { await this.refreshSessions(); return summary(r); }
    await this.untilEnded(name);
    return null;
  }

  async deleteSession(name: string): Promise<string | null> {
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

  status(name: string): 'running' | 'exited' | 'closed' {
    const s = this.live.find((l) => l.name === name);
    return s === undefined ? 'closed' : s.exited ? 'exited' : 'running';
  }

  // MARK: Agents

  /**
   * Asks zellij what every pane of the running sessions is doing: those with an agent every
   * 2 s, the others every 10 (to notice an agent starting there).
   */
  private startWatchingAgents(flow: number): void {
    if (!agentPollSupported(this.version)) return;
    let tick = 0;
    const step = async () => {
      this.agentTimer = null;
      const live = () => this.connection.live(flow) && isReady(this.state) && !this.stopped;
      if (!live()) return;
      const running = this.live.filter((s) => !s.exited).map((s) => s.name);
      const due = agentsDue(tick, running, (s) => (this.agents.get(s)?.length ?? 0) > 0);
      if (due.length > 0 && this.zellijPath !== '') {
        const asked = this.deps.now();
        const r = await this.runZellij(listPanesScript(this.zellijPath, due), { timeoutMs: 15_000, rerun: true });
        if (!live()) return;
        const parts = splitSessions(r.stdout);
        const next = new Map([...this.agents].filter(([s]) => running.includes(s)));
        for (const part of parts) {
          const panes = parsePanes(part.session, part.json);
          if (panes === null) continue;
          if (panes.length === 0) next.delete(part.session);
          else next.set(part.session, panes);
        }
        this.shown.polled(asked, running, parts);
        if (sameAgents(next, this.agents)) {
          this.events.agentsPolled(this);
        } else {
          const before = this.agents;
          this.agents = next;
          this.events.agentsChanged(this, before);
        }
      }
      tick += 1;
      this.agentTimer = setTimeout(() => { void step(); }, agentPoll.everyMs);
    };
    void step();
  }

  /** The app is about to show `tab` in the session's terminal (attention counts it at once). */
  willShow(session: string, tab: number): void { this.shown.willShow(session, tab, this.deps.now()); }

  /** Shows the agent's tab and pane in its session (once a terminal is attached) and marks it seen. */
  async focus(a: AgentPane): Promise<void> {
    this.shown.switchBegan(a.session);
    await this.runZellij(focusScript(this.zellijPath, a.session, a.tabID, a.paneID), { timeoutMs: 20_000 });
    this.shown.switchEnded(a.session, this.deps.now());
  }

  /**
   * One of the terminal's own moves in `session` (M7): a zellij tab or pane. A new tab or pane
   * starts in the session's folder. A tab switch is told to the agent poll as `focus` tells it.
   * Answers a problem.
   */
  async terminalMove(session: string, move: TerminalMove): Promise<string | null> {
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

  private async runMove(session: string, move: TerminalMove): Promise<string | null> {
    const display = displayPathForName(session);
    const folder = display === null ? null : expand(display, this.home);
    const tab = changesTab(move);
    if (tab) {
      this.shown.switchBegan(session);
      this.shown.willShowUnknown(session, this.deps.now());
    }
    try {
      // The wait for the terminal is up to 40 tries of a zellij command: as `focus` gives it.
      const r = await this.runZellij(moveScript(this.zellijPath, session, move, folder), { timeoutMs: 20_000 });
      return succeeded(r) ? null : moveFailed(session, summary(r));
    } finally {
      if (tab) this.shown.switchEnded(session, this.deps.now());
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
      if (!ok) this.deps.log(`${this.name}: the theme of ${session}: ${summary(r)}`);
      return ok;
    });
    const kept = run.then(() => undefined, () => undefined);
    this.themes.set(session, kept);
    void kept.then(() => { if (this.themes.get(session) === kept) this.themes.delete(session); });
    return run.catch(() => false);
  }

  async markSeen(a: Pick<AgentPane, 'session' | 'paneID'>): Promise<void> {
    await this.runZellij(markSeenScript(this.zellijPath, a.session, a.paneID), { timeoutMs: 10_000 });
  }

  /**
   * Opens a tab named after the agent in the session's folder and starts it there (on `prompt`,
   * if given). `shown`: the session is being shown, and the tab is to be. Returns the new tab's pane.
   */
  async newAgentTab(session: string, command: string, prompt: string | null = null, shown = false): Promise<Result<number>> {
    const display = displayPathForName(session);
    const folder = display === null ? null : expand(display, this.home);
    return this.tabRunning(session, command, folder, startLine(command, prompt), command, shown);
  }

  /**
   * Opens a tab named after the file, in its folder, and types the host's editor on it into
   * the tab's shell, with `&& exit` so the tab goes when the editor quits. Returns its pane.
   */
  async newEditorTab(session: string, path: string, line: number | null): Promise<Result<number>> {
    const editor = this.editor ?? await this.refreshEditor();
    return this.tabRunning(session, editorTabName(path), editorFolder(path), editorLine(editor, path, line), editorName(editor), true);
  }

  /** A new tab called `name`, in `folder`, whose shell is given `line`. */
  private async tabRunning(session: string, name: string, folder: string | null, line: string, what: string, shown: boolean): Promise<Result<number>> {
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
      await this.sleep(500);
      const l = await this.runZellij(listPanesScript(this.zellijPath, [session]), { timeoutMs: 10_000 });
      pane = newShellPane(name, before, splitSessions(l.stdout)[0]?.json ?? '');
    }
    if (pane === null) return { ok: false, message: `Could not open a new tab in ${session}: ${summary(r)}` };
    const typed = await this.runZellij(typeScript(this.zellijPath, session, pane, `${line}\r`), { timeoutMs: 10_000 });
    return succeeded(typed) ? { ok: true, value: pane } : { ok: false, message: `Could not start ${what}: ${summary(typed)}` };
  }

  // MARK: Panes, for the tessera command

  /** Types `text` into a pane: pasted, then Return unless `enter` is false. */
  async send(text: string, pane: number, session: string, enter: boolean): Promise<string | null> {
    const r = await this.runZellij(paneSend(this.zellijPath, session, pane, text, enter), { timeoutMs: 15_000 });
    return succeeded(r) ? null : `Couldn't type into pane ${String(pane)} of ${session}: ${summary(r)}`;
  }

  /** What a pane shows, with its scrollback when `full`, its colours and styles when `ansi`. */
  async screen(pane: number, session: string, full: boolean, ansi = false): Promise<Result<string>> {
    const r = await this.runZellij(paneRead(this.zellijPath, session, pane, full, ansi), { timeoutMs: 20_000, rerun: true, direct: true });
    return succeeded(r) ? { ok: true, value: r.stdout } : { ok: false, message: `Couldn't read pane ${String(pane)} of ${session}: ${summary(r)}` };
  }

  /** Presses keys (zellij's names, from `zellijKey`) in a pane. */
  async keys(pane: number, session: string, keys: readonly string[]): Promise<string | null> {
    const r = await this.runZellij(keysScript(this.zellijPath, session, pane, keys), { timeoutMs: 15_000 });
    return succeeded(r) ? null : `Couldn't press keys in pane ${String(pane)} of ${session}: ${summary(r)}`;
  }

  /** Types text into a pane, character by character, with no Return. */
  async typeText(pane: number, session: string, text: string): Promise<string | null> {
    const r = await this.runZellij(typeScript(this.zellijPath, session, pane, text), { timeoutMs: 15_000 });
    return succeeded(r) ? null : `Couldn't type into pane ${String(pane)} of ${session}: ${summary(r)}`;
  }

  /** Writes bytes to a pane as they are. */
  async writeBytes(pane: number, session: string, bytes: Uint8Array): Promise<string | null> {
    const r = await this.runZellij(writeScript(this.zellijPath, session, pane, bytes), { timeoutMs: 30_000, direct: true });
    return succeeded(r) ? null : `Couldn't write to pane ${String(pane)} of ${session}: ${summary(r)}`;
  }

  /**
   * A pane's screen each time it changes, until the pane or its session goes or `stop`. It
   * holds an ssh session of its own (a process of its own on This Mac); at most 3 a host.
   */
  watch(session: string, pane: number, ansi: boolean, onScreen: (dump: string) => void): Result<PaneWatch> {
    switch (this.budget.check('watch')) {
      case 'limit': return { ok: false, message: `${this.name} has ${String(sessionLimits.watches)} watches or waits on screens going; one must end first.` };
      case 'wait': return { ok: false, message: `No ssh session is free on ${this.name} for a watch now; try again in a moment.` };
      case 'ok': break;
    }
    const web = this.web;
    if (web === null) return { ok: false, message: `${this.name} is not connected.` };
    this.budget.take('watch');
    const script = webPrelude(web) + watchScript(this.zellijPath, session, pane, ansi);
    const child = this.master === null
      ? start('/bin/sh', ['-c', script], this.deps.env)
      : start(sshPath, sshArgs(this.setup, { kind: 'script', script: this.prelude + script }), this.deps.env);
    this.watchers.add(child);
    child.stdin.end();
    const frames = new ScreenFrames();
    child.stdout.on('data', (b: Buffer) => { for (const f of frames.push(new Uint8Array(b))) onScreen(f); });
    child.stderr.resume();
    let stopped = false;
    const done = new Promise<WatchEnd>((resolve) => {
      let over = false;
      const finish = (code: number | null) => {
        if (over) return;
        over = true;
        this.watchers.delete(child);
        this.releaseSession('watch');
        resolve(stopped ? 'stopped' : code === watchExit.paneGone ? 'paneGone' : code === watchExit.sessionGone ? 'sessionGone' : 'lost');
      };
      child.on('exit', (code) => { finish(code); });
      child.on('error', () => { finish(null); });
    });
    return { ok: true, value: { done, stop: () => { if (stopped) return; stopped = true; stopGroup(child); } } };
  }

  /**
   * Starts an agent's program on the host (`agentLaunch`: `codex app-server` or `agy acp`),
   * speaking JSON-RPC on its stdin and stdout for as long as the app keeps it. On an ssh host
   * it holds one of the connection's sessions until it exits.
   */
  async startAgent(kind: AgentKind): Promise<Result<PipedChild>> {
    if (this.stopped) return { ok: false, message: `${this.name} is closed.` };
    const script = agentLaunch(this.deps.side, kind);
    const master = this.master;
    if (master === null) return { ok: true, value: this.keepAgent(start('/bin/sh', ['-c', script], this.deps.env), null) };
    // Read again after the wait: it may have been stopped or dropped meanwhile.
    const up = () => !this.stopped && master.running;
    if (!up()) return { ok: false, message: `${this.name} is not connected.` };
    const noSpare = { ok: false, message: `${this.name} has no ssh session to spare for another agent.` } as const;
    if (this.budget.check('agent') === 'limit') return noSpare;
    // The limit may have been reached while it waited: by another agent, or a lower MaxSessions.
    const release = await this.session('agent');
    if (release === null) return noSpare;
    if (!up()) { release(); return { ok: false, message: `${this.name} is not connected.` }; }
    return { ok: true, value: this.keepAgent(start(sshPath, sshArgs(this.setup, { kind: 'script', script: this.prelude + script }), this.deps.env), release) };
  }

  private keepAgent(child: PipedChild, release: (() => void) | null): PipedChild {
    this.agentPrograms.add(child);
    let stderr = '';
    if (release !== null) child.stderr.on('data', (d: Buffer | string) => { stderr = (stderr + String(d)).slice(-2000); });
    const gone = () => {
      if (!this.agentPrograms.delete(child)) return;
      // sshd refused its session: the host allows fewer than were open, its own among them.
      const refused = release !== null && sessionWasRefused(stderr);
      if (refused) {
        this.dropDeadChannels();
        this.budget.refusedAt(this.budget.inUse());
      }
      release?.();
      if (refused) this.allowsFewer();
    };
    // 'close', not 'exit': by then the last of stderr, which says whether sshd refused it, is in.
    child.once('close', gone);
    // An error once it has started (a failed kill) isn't its end; one before is: no exit follows.
    child.once('error', () => { if (child.pid === undefined) gone(); });
    return child;
  }

  async focusPane(pane: number, session: string): Promise<void> {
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
  async shareSession(session: string, cols: number, rows: number): Promise<string | null> {
    if (this.zellijPath === '') return `${this.name} is not connected.`;
    const shared = await this.withClient(session, () => this.runZellij(shareSession(this.zellijPath, session), { timeoutMs: 20_000 }), cols, rows);
    if (!shared.ok) return shared.message;
    return succeeded(shared.value) ? null : `Couldn't turn web sharing on for ${session}: ${summary(shared.value)}`;
  }

  /**
   * Runs `body` while a client is attached to the session: zellij carries out some actions only
   * for a session that has one. When none is, a hidden client is, for as long as `body` runs.
   */
  async withClient<T>(session: string, body: () => Promise<T>, cols = 160, rows = 48): Promise<Result<T>> {
    const attached = await this.clientCount(session);
    if (attached === null) return { ok: false, message: `Couldn't reach ${session} on ${this.name}.` };
    let hidden: HiddenClient | null = null;
    let release: (() => void) | null = null;
    try {
      if (attached === 0) {
        const web = this.web;
        if (web === null) return { ok: false, message: `${this.name} is not connected.` };
        if (this.master !== null) release = await this.session('client');
        hidden = this.master === null
          ? HiddenClient.start('/bin/sh', ['-c', webPrelude(web) + zellijAttach(this.zellijPath, session)], { cols, rows, env: this.deps.env })
          : HiddenClient.start(sshPath, sshArgs(this.setup, { kind: 'client', command: hiddenClientCommand(this.zellijPath, session, this.prelude + webPrelude(web)) }), { cols, rows, env: this.deps.env });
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
      release?.();
    }
  }

  /** What to type in a terminal on this Mac to attach to a session of this host. */
  attachCommand(session: string): string {
    return attachCommand({
      local: this.isLocal, zellijPath: this.zellijPath, target: this.target,
      socketDir: this.isLocal ? this.deps.profile.zellijSocketDir : null, prelude: this.prelude,
      environment: this.web === null ? '' : webEnvironment(this.web),
    }, session);
  }

  // MARK: Files (the viewer, previews, paths on screen)

  async fileInfo(path: string): Promise<FileInfo | null> {
    const r = await this.run(statScript(path), { timeoutMs: 10_000, rerun: true });
    return succeeded(r) ? parseStat(r.stdout) : null;
  }

  /** The first `limit` bytes of a file. */
  async readFile(path: string, limit: number): Promise<Uint8Array | null> {
    if (this.master === null) return readLocal(path, limit);
    const r = await this.runDirect(readScript(path, limit), { timeoutMs: 300_000, rerun: true });
    return succeeded(r) ? r.data : null;
  }

  /**
   * A file an HTML page loads: only from inside the page's folder (symlinks followed), never a
   * hidden file, so a page can't read keys or settings elsewhere on the host.
   */
  async readFileWithin(path: string, limit: number, root: string): Promise<Uint8Array | null> {
    if (!isWithin(path, root)) return null;
    if (this.master === null) {
      const real = await realpath(path).catch(() => null), realRoot = await realpath(root).catch(() => null);
      if (real === null || realRoot === null || !isWithin(real, realRoot)) return null;
      return readLocal(real, limit);
    }
    const r = await this.runDirect(readWithinScript(path, root, limit), { timeoutMs: 300_000, rerun: true });
    return succeeded(r) ? r.data : null;
  }

  /** Lines `range` of a text file, for a hover preview (path-preview.ts). */
  async readLines(path: string, range: [number, number]): Promise<Uint8Array | null> {
    const r = await this.run(linesScript(path, range), { timeoutMs: 10_000, rerun: true });
    return succeeded(r) ? r.data : null;
  }

  async listFolder(path: string): Promise<{ name: string; isDirectory: boolean }[] | null> {
    const r = await this.run(listScript(path), { timeoutMs: 15_000, rerun: true });
    return succeeded(r) ? parseList(r.stdout) : null;
  }

  /** Where the panes of a session are, and their folders; kept for 3 s. */
  async paneSpots(session: string): Promise<PaneSpot[]> {
    const kept = this.spotCache.get(session);
    if (kept !== undefined && this.deps.now() - kept.at < 3000) return kept.spots;
    const r = await this.runZellij(`${shq(this.zellijPath)} --session ${shq(session)} action list-panes --json --all 2>/dev/null`, { timeoutMs: 10_000, rerun: true });
    const spots = parsePaneSpots(r.stdout);
    this.spotCache.set(session, { at: this.deps.now(), spots });
    return spots;
  }

  /** Which words of these rows of a session's terminal are paths that exist on this host. */
  async resolvePaths(session: string, rows: readonly ScreenRow[], limit = 600): Promise<PathHit[]> {
    if (this.home === '') return [];
    const spots = await this.paneSpots(session);
    const shown = displayPathForName(session);
    const t = pathTries(rows, spots, shown === null ? null : expand(shown, this.home), this.home, limit);
    if (t.tries.length === 0) return [];
    const r = await this.run(existScript(t.tries.map((x) => x.path)), { timeoutMs: 10_000, rerun: true });
    return pathHits(r.stdout, t, rows, this.home);
  }

  /** Opens a file in the user's editor in a floating pane of a session. */
  async edit(path: string, line: number | null, session: string): Promise<string | null> {
    const r = await this.runZellij(editScript(this.zellijPath, session, path, line), { timeoutMs: 10_000 });
    return succeeded(r) ? null : `Could not open an editor in ${session}: ${summary(r)}`;
  }

  // MARK: Transfers

  /** Sends items of this Mac to a place on this host as one tar stream; gives where they landed. */
  async sendFiles(items: readonly PasteItem[], place: Place, job: TransferJob, progress: Progress): Promise<Result<string[]>> {
    return this.transfer(job, () => sendItems(items, this.scriptSpawn(placeScript(place)), job, progress,
      { temp: this.deps.profile.folders.temp, env: this.deps.env }));
  }

  /** Copies a file or folder of this host to `destination` on this Mac, which must not exist. */
  async fetchFile(path: string, isDirectory: boolean, destination: string, job: TransferJob, progress: Progress): Promise<string | null> {
    if (this.master === null) {
      try {
        await cp(path, destination, { recursive: isDirectory, errorOnExist: true, force: false, verbatimSymlinks: true });
        return null;
      } catch (e) {
        return fetchProblem(e);
      }
    }
    const name = lastPathComponent(standardizingPath(path));
    const source = this.scriptSpawn(isDirectory ? tarScript(path) : catScript(path));
    return this.transfer(job, () => fetchInto(source, isDirectory, name, destination, job, progress, this.deps.env));
  }

  /** Size in bytes of a file or folder on this host (`du`), or null. */
  async diskSize(path: string): Promise<number | null> {
    return sizeInBytes((await this.run(sizeScript(path), { timeoutMs: 30_000, rerun: true })).stdout);
  }

  /** A process running a script on the host, whose stdin and stdout a transfer connects. */
  private scriptSpawn(script: string): Spawn {
    return this.master === null
      ? { file: '/bin/sh', args: ['-c', script], env: this.deps.env }
      : { file: sshPath, args: sshArgs(this.setup, { kind: 'script', script: this.prelude + script }), env: this.deps.env };
  }

  /** A transfer holds an ssh session of the connection while it runs. */
  private async transfer<T>(job: TransferJob, body: () => Promise<T>): Promise<T> {
    const release = this.master === null ? null : await this.session('transfer');
    try {
      return await body();
    } finally {
      if (job.refused) this.refused();
      release?.();
    }
  }

  // MARK: Installing (only when the user asks)

  /** Whether zellij has a ready-made build for this host's system. */
  get canInstallZellij(): boolean { return zellijTarget(this.system) !== null; }
  /** Whether the zellij in use is older than the one the app installs. */
  get zellijOutdated(): boolean { return zellijOutdated(this.version); }

  /** The profile's side of this host: Night only where its zellij is older than the app's (`nightOnlyConfig`). */
  private get side(): HostSide { return this.zellijOutdated ? { ...this.deps.side, nightOnly: true } : this.deps.side; }

  /** Installs zellij's own build into ~/.local/bin and connects again. Returns a problem. */
  async installZellij(): Promise<string | null> {
    if (this.installing !== null) return null;
    const what = `zellij ${zellijVersion}`;
    this.setInstalling(what);
    try {
      const out = await installZellij({ setup: this.onceSetup, env: this.deps.env, system: this.system, place: this.name },
        this.relay, this.deps.installLog, () => new Date(this.deps.now()), (step) => { this.setInstalling(`${what} (${step})`); });
      if (out.kind === 'failed') return out.message;
      this.connect();
      return null;
    } finally {
      this.setInstalling(null);
    }
  }

  /** Runs an agent's own installer on the host. Returns what to tell the user. */
  async installAgent(a: Agent): Promise<string> {
    if (this.installing !== null) return `${this.name} is still installing ${this.installing}.`;
    this.setInstalling(a.title);
    try {
      const r = await runOnce(this.onceSetup, this.deps.env, installAgent(this.deps.side, a), { timeoutMs: 900_000 });
      await this.deps.installLog.write(installEntry(new Date(this.deps.now()), this.name, a.title, r));
      await this.refreshTools();
      return agentInstalled(a, this.name, r, this.tools[a.command], this.home, this.deps.installLog.displayPath);
    } finally {
      this.setInstalling(null);
    }
  }

  private askingEditor: Promise<string> | null = null;

  /** Asks the sessions' shell which editor it has; what it said before, else vi, when it couldn't be asked. */
  refreshEditor(): Promise<string> {
    this.askingEditor ??= this.askEditor().finally(() => { this.askingEditor = null; });
    return this.askingEditor;
  }

  private async askEditor(): Promise<string> {
    const r = await this.run(editorProbe(this.deps.side), { timeoutMs: 30_000, rerun: true });
    const found = transportFailed(r) || r.sessionRefused ? null : editorFrom(r.stdout);
    if (found === null) return this.editor ?? 'vi';
    if (found !== this.editor) {
      this.editor = found;
      this.events.changed(this);
    }
    return found;
  }

  /**
   * What starting an agent's program found: there or not. The menus follow it at once, rather
   * than at the host's next check (an agent installed by hand since).
   */
  agentFound(kind: AgentKind, found: boolean): void {
    const command = agentPrograms[kind].command;
    if (this.launches[command] === found) return;
    this.launches = { ...this.launches, [command]: found };
    this.events.changed(this);
  }

  /** Looks again which agents the host's shell finds. */
  async refreshTools(): Promise<void> {
    const r = await this.run(agentTools(this.deps.side), { timeoutMs: 30_000, rerun: true });
    if (transportFailed(r) || r.sessionRefused) return;
    const found = parseAgentTools(r.stdout);
    if (JSON.stringify([found.tools, found.launches]) === JSON.stringify([this.tools, this.launches])) return;
    this.tools = found.tools;
    this.launches = found.launches;
    this.events.changed(this);
  }

  private get onceSetup(): SSHSetup | null { return this.master === null ? null : this.setup; }

  private get relay(): Relay {
    const f = this.deps.profile.folders;
    return macRelay({ caches: f.caches, temp: f.temp, home: this.deps.env.HOME ?? '', env: this.deps.env, fetch: this.deps.downloads });
  }

  private setInstalling(what: string | null): void {
    this.installing = what;
    this.events.changed(this);
  }

  // MARK: Running commands on the host

  /**
   * Runs an sh script on the host: over ssh through a shell kept open there (one round trip),
   * or, when that can't take it or it needs stdin, in an ssh session of its own.
   */
  async run(script: string, o: HostRunOptions = {}): Promise<CommandResult> {
    const timeoutMs = o.timeoutMs ?? defaultTimeoutMs;
    if (this.master === null) return run('/bin/sh', ['-c', script], { env: this.deps.env, timeoutMs, input: o.input });
    if (o.input === undefined && this.master.running) {
      const c = this.channel();
      if (c !== null) {
        const out = await c.run(script, timeoutMs);
        if (out.kind === 'answer') return out.result;
        if (out.timedOut) return commandResult({ status: null, timedOut: true, overSSH: true });
        if (!sendAgain(out.mayHaveRun, o.rerun ?? false)) {
          return commandResult({ status: null, overSSH: true, stderr: mayHaveRunMessage(this.name) });
        }
      }
    }
    return this.runDirect(script, o);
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
    const r = await (o.direct === true ? this.runDirect(command, o) : this.run(command, o));
    if (webChanged(r) && this.web === web && isReady(this.state)) {
      this.deps.log(`${this.name}: the zellij web server changed`);
      this.connect();
    }
    return r;
  }

  /** The web server is still the one this connection's commands are for, and answers. */
  private async webAlive(): Promise<boolean> {
    const web = this.web;
    if (web === null || !succeeded(await this.run(webCheck(web), { timeoutMs: 4000, rerun: true }))) return false;
    return webAnswers(this.deps.fetch, this.baseURL);
  }

  /** Runs a script in an ssh session of its own: big outputs, stdin, long runs. */
  async runDirect(script: string, o: HostRunOptions = {}): Promise<CommandResult> {
    const timeoutMs = o.timeoutMs ?? defaultTimeoutMs;
    if (this.master === null) return run('/bin/sh', ['-c', script], { env: this.deps.env, timeoutMs, input: o.input });
    const release = await this.session('direct');
    try {
      const r = await this.master.ssh({ kind: 'script', script: this.prelude + script }, { timeoutMs, input: o.input });
      if (r.sessionRefused) this.refused();
      return r;
    } finally {
      release();
    }
  }

  /** sshd turned a session away: the connection allows fewer than were in use. */
  private refused(): void {
    this.dropDeadChannels();
    this.budget.refusedAt(this.budget.inUse());
    this.allowsFewer();
  }

  private allowsFewer(): void {
    this.deps.log(`${this.name}: the host allows ${String(this.budget.limit)} ssh sessions; the rest wait`);
    // Agents keep their sessions as long as their tabs are open. When they now hold all the
    // host allows, the newest end, so the rest aren't kept waiting for good; their tabs say so.
    for (const a of [...this.agentPrograms].reverse().slice(0, this.budget.agentsOver())) stopGroup(a);
  }

  /**
   * Waits for a free ssh session on the connection, and returns its release. An idle channel
   * gives its session up to a run that needs one; channels don't say when they go idle, so a
   * wait looks again every 250 ms.
   */
  private async session(use: 'agent'): Promise<(() => void) | null>;
  private async session(use: 'direct' | 'transfer' | 'client'): Promise<() => void>;
  private async session(use: SessionUse): Promise<(() => void) | null> {
    while (this.budget.check(use) === 'wait') {
      // One idle channel at a time gives way; while it ends, the wait goes on.
      if (use !== 'channel' && this.closing === 0 && this.closeIdleChannel()) continue;
      await new Promise<void>((r) => {
        // Woken by a release, or looks again after 250 ms; either way it leaves the queue, so
        // a later release wakes someone still waiting.
        const done = (): void => {
          clearTimeout(t);
          const i = this.waiting.indexOf(done);
          if (i >= 0) this.waiting.splice(i, 1);
          r();
        };
        const t = setTimeout(done, 250);
        this.waiting.push(done);
      });
    }
    // Only an agent can meet its own limit here (null); the rest only ever wait.
    if (!this.budget.take(use)) return null;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.budget.release(use);
      this.waiting.shift()?.();
    };
  }

  /** An idle channel, a new one while there are fewer than 3, else the least busy. */
  private channel(): ShellChannel | null {
    this.dropDeadChannels();
    const idle = this.channels.find((c) => c.pending === 0);
    if (idle !== undefined) return idle;
    if (this.budget.take('channel')) {
      const args = sshArgs(this.setup, { kind: 'script', script: this.prelude + channelLoop });
      const c = new ShellChannel(start(sshPath, args, this.deps.env));
      this.channels.push(c);
      return c;
    }
    return this.channels.reduce<ShellChannel | null>((a, c) => (a === null || c.pending < a.pending ? c : a), null);
  }

  private dropDeadChannels(): void {
    const dead = this.channels.filter((c) => c.isDead);
    this.channels = this.channels.filter((c) => !c.isDead);
    // Its session is free once its process has ended: sshd turns away a session asked for
    // sooner, and the host would seem to allow fewer than it does.
    for (const c of dead) {
      // One whose process has ended is free now: `refused()` counts what is in use next.
      if (c.hasEnded) { this.releaseSession('channel'); continue; }
      this.closing += 1;
      void c.ended.then(() => { this.closing -= 1; this.releaseSession('channel'); });
    }
  }

  private closeIdleChannel(): boolean {
    const idle = this.channels.find((c) => !c.isDead && c.pending === 0);
    if (idle === undefined) return false;
    idle.close();
    this.dropDeadChannels();
    return true;
  }

  private closeChannels(): void {
    for (const c of this.channels) c.close();
    this.dropDeadChannels();
  }

  private releaseSession(use: SessionUse): void {
    this.budget.release(use);
    this.waiting.shift()?.();
  }

  private later(ms: number, f: () => void): void {
    const t = setTimeout(() => { this.timers.delete(t); f(); }, ms);
    this.timers.add(t);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((r) => { this.later(ms, r); });
  }
}

function sameAgents(a: ReadonlyMap<string, readonly AgentPane[]>, b: ReadonlyMap<string, readonly AgentPane[]>): boolean {
  if (a.size !== b.size) return false;
  for (const [s, panes] of a) {
    const other = b.get(s);
    if (other?.length !== panes.length) return false;
    if (panes.some((p, i) => JSON.stringify(p) !== JSON.stringify(other[i]))) return false;
  }
  return true;
}

/** The first `limit` bytes of a file of this Mac, or null. */
async function readLocal(path: string, limit: number): Promise<Uint8Array | null> {
  let h: Awaited<ReturnType<typeof open>> | null = null;
  try {
    h = await open(path, 'r');
    const chunks: Buffer[] = [];
    let got = 0;
    while (got < limit) {
      const { bytesRead, buffer } = await h.read(Buffer.alloc(Math.min(1 << 20, limit - got)), 0, Math.min(1 << 20, limit - got), null);
      if (bytesRead === 0) break;
      chunks.push(buffer.subarray(0, bytesRead));
      got += bytesRead;
    }
    return new Uint8Array(Buffer.concat(chunks));
  } catch {
    return null;
  } finally {
    await h?.close();
  }
}
