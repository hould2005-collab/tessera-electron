// One per host entry: its connection, the commands run on it, its files and transfers, and the
// holders of its sessions (`SessionHolder`), which it routes to by session: zellij
// (`ZellijHolder`) and, where it is switched on (`HostDeps.hold`), Tessera's own hold
// (`HoldHolder`). A holder reaches the connection only through `HolderHost`. It talks to the
// store only through `HostDeps` and `HostEvents`, so a test runs it against This Mac or a
// Docker host with nothing else of the app.
//
// The connect flow: the ssh master (not on This Mac), the probe, then zellij's part (the web
// server, the tunnel, signing in, its sessions listed); then the host is ready and the holders
// poll. hold's part comes after that, so it holds nothing up: its binary checked and written,
// then its sessions listed. Every wait in the flow is followed by a check that it is still the
// newest (`Connection`), so a flow that was replaced stops there.

import type { AgentPane } from '../core/agents';
import { startLine, via, type Result } from '../core/cli';
import { commandResult, mayHaveRunMessage, sendAgain, sessionWasRefused, succeeded, summary, transportFailed, type CommandResult } from '../core/command-result';
import { editorFolder, editorFrom, editorLine, editorName, editorProbe, editorTabName } from '../core/editor-tab';
import { afterWake, Connection, isReady, type HostState } from '../core/connection';
import { isLocal, sshTarget, type HostConfig } from '../core/host-config';
import { cp, open, realpath } from 'node:fs/promises';
import { cleanSpacesScript, olderSpacesScript, parseOlderSpaces, removedVersions } from '../core/dev-spaces';
import { hostZellijEnvironment, listFolders, probe, resolveFolder } from '../core/host-scripts';
import { agentInstalled } from '../core/installs';
import { agentLaunch, agentPrograms, agentTools, parseAgentTools } from '../core/agent-launch';
import type { AgentKind } from '../core/conversation';
import { installAgent, prepareSocket, socketPath, zellijTarget, zellijVersion, type Agent, type ToolState } from '../core/host-setup';
import { installEntry } from '../core/logs';
import { lastPathComponent, standardizingPath } from '../core/ns-path';
import { linesScript } from '../core/path-preview';
import { pathHits, pathTries, type PathHit, type ScreenRow } from '../core/paths-on-screen';
import { abbreviate, displayPathForName, expand, nameForDisplayPath, problemWithDisplayPath } from '../core/session-name';
import type { TerminalMove } from '../core/terminal-moves';
import { keyValues, type ListedSession } from '../core/parsing';
import type { HostSide, Profile } from '../core/profile';
import { controlPath } from '../core/socket-paths';
import { forwardRefused, SessionBudget, sessionLimits, sshArgs, type SessionUse, type SSHSetup } from '../core/ssh';
import { fillSetupPrompt } from '../core/setup-prompt';
import { shq } from '../core/shell';
import { catScript, channelLoop, placeScript, sizeInBytes, sizeScript, tarScript, type FocusedPane, type Place } from '../core/transfer';
import { existScript, isWithin, listScript, parseList, parseStat, readScript, readWithinScript, statScript, type FileInfo, type PaneSpot } from '../core/viewer';
import { fetchProblem } from '../core/web-sign-in';
import { holderFor, mergeAgents, MergedSessions, sameAgents, sessionStatus, startProblem, type HolderKind, type HostSessions, type NewTab, type Outcome, type PaneWatch, type SessionHolder, type SessionStatus, type TerminalView } from '../core/holder';
import type { SessionEvent, SessionHandle } from '../core/session-layout';
import { ShellChannel } from './channel';
import { HiddenClient } from './hidden-client';
import { HoldHolder, type HoldState } from './hold-holder';
import type { HolderEvents, HolderHost, HostDuplex, HostRunOptions, HostStream, StreamEnds } from './holder-host';
import { installZellij, runOnce } from './installs';
import type { LogFile } from './logs';
import { macRelay, type Relay } from './relay';
import { fetchInto, sendItems, type PasteItem, type Progress, type Spawn, type TransferJob } from './transfers';
import type { OlderDev } from './dev-data';
import { defaultTimeoutMs, run, start, stopGroup, type PipedChild } from './process';
import type { ChildProcess } from 'node:child_process';
import { SSHMaster, sshPath } from './ssh-master';
import type { Fetch } from './web-sign-in';
import { ZellijHolder, type CookieJar, type StandInClient, type Tunnel, type ZellijHost } from './zellij-holder';

export type { CookieJar } from './zellij-holder';
export type { HostRunOptions } from './holder-host';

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
  /**
   * Tessera's own holder is switched on (`TESSERA_HOLDER=hold`, dev and test profiles only):
   * the folder on this Mac with its binaries and their manifest. Unset or null, the host has
   * zellij alone.
   */
  hold?: { binaries: string } | null;
  /**
   * The dev profile's older data versions (dev-spaces.ts): what they left on this host is
   * ended and removed as it first connects, before zellij's web server starts, which may need
   * their port. Unset or null for the other profiles.
   */
  olderDev?: OlderDev | null;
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

/**
 * A host: the connection to it (ssh, channels, the budget of sessions), and the facade over the
 * holders of its sessions: what the store asks of a session goes to the holder it belongs to.
 */
export class Host implements HostSessions {
  readonly id: string;
  home = '';
  /** `uname -sm` of the host, e.g. "Linux x86_64". */
  system = '';
  /** The zsh this host's sessions run ("" when it has none). */
  zsh = '';
  /** The sessions of every holder, as last listed. */
  live: ListedSession[] = [];
  /** Coding agents in the running sessions, by session. */
  agents: ReadonlyMap<string, readonly AgentPane[]> = new Map();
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
  private readonly zellij: ZellijHolder;
  /** Tessera's own holder, where it is switched on. */
  private readonly hold: HoldHolder | null;
  /** What older dev data versions left here has been ended, on this run of the app. */
  private olderDevEnded = false;
  /** The holders of this host's sessions, zellij first. */
  private readonly holders: ReadonlyMap<HolderKind, SessionHolder>;
  /** Their lists as one, and whose each name has been. */
  private readonly merged = new MergedSessions();
  private readyFlow = 0;
  private readonly timers = new Set<NodeJS.Timeout>();
  private stopped = false;
  /** The host's end of `tessera`'s socket while it is forwarded. */
  private forwarded: string | null = null;
  private readonly watchers = new Set<ChildProcess>();
  /** hold's link, while it runs. */
  private readonly duplexes = new Set<ChildProcess>();
  /** The agents' programs running for this host's agent tabs. */
  private readonly agentPrograms = new Set<ChildProcess>();

  constructor(config: HostConfig, private readonly deps: HostDeps, private readonly events: HostEvents) {
    this.cfg = config;
    this.id = config.id;
    this.setup = { target: sshTarget(config), controlPath: controlPath(deps.profile, config.id), isolated: deps.isolated };
    this.prelude = isLocal(config) ? '' : hostZellijEnvironment(deps.profile);
    this.master = isLocal(config) ? null : new SSHMaster(this.setup, deps.env);
    this.master?.onExit(() => { this.dropped(); });
    this.zellij = new ZellijHolder(this.zellijHost());
    this.hold = deps.hold == null ? null
      : new HoldHolder(this.holderHost('hold'), { binaries: deps.hold.binaries, system: () => this.system, pollMs: deps.timing?.pollMs });
    this.holders = new Map<HolderKind, SessionHolder>([[this.zellij.holder, this.zellij], ...(this.hold === null ? [] : [[this.hold.holder, this.hold] as const])]);
  }

  get config(): HostConfig { return this.cfg; }
  get name(): string { return this.cfg.name; }
  get isLocal(): boolean { return isLocal(this.cfg); }
  get target(): string { return this.setup.target; }
  get state(): HostState { return this.connection.state; }

  // zellij's own, for the host's panel and the tests; the store and main ask what a holder answers.
  get zellijPath(): string { return this.zellij.zellijPath; }
  get version(): string { return this.zellij.version; }
  /** Why this host has no zellij the app can use, or null. */
  get zellijProblem(): string | null { return this.zellij.zellijProblem; }
  get localPort(): number { return this.zellij.localPort; }
  get webPort(): number { return this.zellij.webPort; }
  get baseURL(): string { return this.zellij.baseURL; }

  /**
   * The holder a session not listed goes to: a new one starts there. hold where it is switched
   * on, unless this host can't have one (`unusable`): then zellij. While hold's state isn't
   * known it is still hold, which then refuses a start: a session of that name may be running
   * in it, unlisted.
   */
  get fresh(): HolderKind { return this.hold !== null && this.hold.state !== 'unusable' ? 'hold' : 'zellij'; }
  /**
   * Every holder has listed on this connection, or was found unusable: `live` is all of the
   * host's sessions. With zellij alone, from its first list. The store waits for it before it
   * acts on a host's first list.
   */
  get listComplete(): boolean { return this.merged.complete; }
  /** hold on this host, for the tests: its state, what its binary says, what is wrong, how often this connection wrote it. Null where it is off. */
  get holdState(): { state: HoldState; version: HoldHolder['version']; problem: string | null; writes: number } | null {
    return this.hold === null ? null : { state: this.hold.state, version: this.hold.version, problem: this.hold.problem, writes: this.hold.writes };
  }
  /** hold's link is up, for the tests. */
  get holdLinkUp(): boolean { return this.hold?.linkUp === true; }
  /** The ssh sessions in use on the connection, for the tests. */
  sessionsInUse(use?: SessionUse): number { return this.budget.inUse(use); }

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
    const ok = (this.master === null || await this.master.check()) && await this.zellij.alive();
    if (!ok && this.connection.live(flow) && isReady(this.state)) this.connect();
  }

  /** Revokes the login token and closes the connection, for good (removed, or the app quits). */
  async stop(): Promise<void> {
    if (this.stopped) return;
    this.stopped = true;
    this.connection.stop();
    this.stopPolls();
    this.merged.reset();
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    await this.zellij.signOut();
    // Rule 5: the socket is there only while connected. sshd leaves the file when the forward ends.
    if (this.forwarded !== null) await this.run(`rm -f ${shq(this.forwarded)}`, { timeoutMs: 3000 });
    this.forwarded = null;
    for (const w of this.watchers) stopGroup(w);
    for (const d of this.duplexes) stopGroup(d);
    for (const a of this.agentPrograms) stopGroup(a);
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
    this.stopPolls();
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
    const none = this.zellij.probed(kv);
    if (none !== null) { this.fail(flow, none); return; }
    if (this.deps.olderDev != null && !this.olderDevEnded) {
      await this.endOlderDev(this.deps.olderDev, (text) => this.step(flow, text));
      if (!live()) return;
    }

    const zellij = await this.zellij.connect({ live, step: (text) => this.step(flow, text) });
    if (zellij.kind === 'over') return;
    if (zellij.kind === 'failed') { this.fail(flow, zellij.message); return; }
    if (!this.connection.ready(flow)) return;
    this.readyFlow = flow;
    this.events.changed(this);
    const ready = (): boolean => this.connection.live(flow) && isReady(this.state) && !this.stopped;
    this.zellij.ready(ready);
    // After zellij's part, which writes the config folder, and after ready: a binary sent over a
    // slow link holds nothing up.
    this.hold?.ready(ready);
    await this.openCommandForward(live);
    await this.refreshTools();
    if (!live()) return;
    await this.refreshEditor();
  }

  /**
   * Ends and removes what older dev data versions left here. Not done (and tried at the next
   * connect) when the host doesn't answer; the connect goes on either way.
   */
  private async endOlderDev(o: OlderDev, step: (text: string) => boolean): Promise<void> {
    const found = await this.run(olderSpacesScript(o.current, o.keep), { timeoutMs: 30_000, rerun: true });
    if (!succeeded(found)) return;
    const spaces = parseOlderSpaces(found.stdout);
    if (spaces.length > 0) {
      if (!step('Ending what older dev versions left')) return;
      const r = await this.run(cleanSpacesScript(spaces, this.zellij.found, this.isLocal ? { tmp: o.tmp } : null), { timeoutMs: 90_000 });
      if (!succeeded(r)) { this.deps.log(`${this.name}: couldn't end what older dev data versions left: ${summary(r)}`); return; }
      this.deps.log(`${this.name}: ended and removed what dev data versions ${removedVersions(r.stdout).join(', ')} left`);
    }
    this.olderDevEnded = true;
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
  private async openTunnel(webPort: number): Promise<Tunnel | string> {
    const master = this.master;
    if (master === null) return { port: webPort, refused: () => false };
    const mark = master.mark;
    let last: CommandResult | null = null;
    for (let i = 0; i < 2; i++) {
      const port = await this.deps.freePort();
      const spec = `127.0.0.1:${String(port)}:127.0.0.1:${String(webPort)}`;
      const r = await master.ssh({ kind: 'forward', op: 'forward', direction: 'L', spec }, { timeoutMs: 10_000 });
      if (succeeded(r)) return { port, refused: () => forwardRefused(master.logSince(mark)) };
      last = r;
    }
    return `Could not open the tunnel: ${last === null ? 'no port' : summary(last)}`;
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
    this.stopPolls();
    const { flow, delay } = this.connection.lost(`Reconnecting to ${this.target}`);
    this.events.changed(this);
    this.later(delay * 1000, () => { if (this.connection.live(flow)) void this.flow(flow); });
  }

  /** The connection is being made again, or closed: no holder has listed on the next one yet. */
  private stopPolls(): void {
    this.zellij.stopPolls();
    this.hold?.away();
    this.merged.begin();
  }

  private setTokenName(name: string | null): void {
    if (this.cfg.tokenName === name) return;
    this.cfg = { ...this.cfg, tokenName: name };
    this.events.configChanged(this);
  }

  // MARK: The holders

  /** What a holder tells this host. */
  private holderEvents(holder: HolderKind): HolderEvents {
    return {
      listed: () => { this.listed(holder); },
      agentsChanged: () => {
        const before = this.agents;
        this.agents = this.mergedAgents();
        this.events.agentsChanged(this, before);
      },
      agentsPolled: () => { this.events.agentsPolled(this); },
    };
  }

  /** What a holder is given of this host. */
  private holderHost(holder: HolderKind): HolderHost {
    const deps = this.deps;
    // Read each time they are asked for: the probe and the flow change them.
    const now = { home: () => this.home, state: () => this.state };
    return {
      name: this.name,
      isLocal: this.isLocal,
      side: deps.side,
      get home() { return now.home(); },
      get state() { return now.state(); },
      run: (script, o) => this.run(script, o),
      runDirect: (script, o) => this.runDirect(script, o),
      stream: (script, to) => this.stream(script, to),
      duplex: (script, to) => this.duplex(script, to),
      reconnect: () => { this.connect(); },
      now: () => deps.now(),
      sleep: (ms) => this.sleep(ms),
      log: (line) => { deps.log(line); },
      events: this.holderEvents(holder),
    };
  }

  /** The same for zellij, with what only zellij needs as well. */
  private zellijHost(): ZellijHost {
    const deps = this.deps;
    // Read each time they are asked for: the probe, the flow and a sign-in change them.
    const now = { home: () => this.home, state: () => this.state, tokenName: () => this.cfg.tokenName };
    return {
      name: this.name,
      isLocal: this.isLocal,
      side: deps.side,
      get home() { return now.home(); },
      get state() { return now.state(); },
      run: (script, o) => this.run(script, o),
      runDirect: (script, o) => this.runDirect(script, o),
      stream: (script, to) => this.stream(script, to),
      duplex: (script, to) => this.duplex(script, to),
      reconnect: () => { this.connect(); },
      now: () => deps.now(),
      sleep: (ms) => this.sleep(ms),
      log: (line) => { deps.log(line); },
      events: this.holderEvents('zellij'),
      profile: deps.profile,
      target: this.target,
      prelude: this.prelude,
      cookies: deps.cookies,
      fetch: deps.fetch,
      pollMs: deps.timing?.pollMs,
      get tokenName() { return now.tokenName(); },
      setTokenName: (name) => { this.setTokenName(name); },
      openTunnel: (port) => this.openTunnel(port),
      startClient: (command, cols, rows) => this.startClient(command, cols, rows),
      reloadPages: () => { this.events.reloadPages(this); },
    };
  }

  /**
   * The holder a session belongs to: the one that lists it, else the one a new session starts
   * in. Not private: a test's host gives a holder of its own (test/host/hold-tessera.test.ts).
   */
  protected of(session: string): SessionHolder {
    return this.holders.get(holderFor(this.live, session, this.fresh)) ?? this.zellij;
  }

  /** Which holder a session is in, for what differs by it in words (`firstPane`). */
  holderOf(session: string): HolderKind { return this.of(session).holder; }

  /** A holder listed its sessions: every holder's as one list, then the store is told. */
  private listed(holder: HolderKind): void {
    const before = this.agents;
    // Whose a name two holders list has been is remembered only from a list made when both had
    // listed on this connection: it stays that holder's.
    // A name both run and neither had (the app started again) is hold's wherever the switch is
    // on, whatever hold's state: the same answer at every start.
    this.live = this.merged.update(holder, [...this.holders.values()].map((h) => ({ holder: h.holder, live: h.live })), this.hold === null ? undefined : 'hold');
    this.agents = this.mergedAgents();
    this.events.listed(this);
    // A session that changes holder in the list takes its agents with it, with no poll to say so.
    if (!sameAgents(before, this.agents)) this.events.agentsChanged(this, before);
  }

  private mergedAgents(): ReadonlyMap<string, readonly AgentPane[]> {
    return mergeAgents(this.live, [...this.holders.values()].map((h) => ({ holder: h.holder, agents: h.agents })));
  }

  // MARK: Sessions

  /** Every holder lists again, in turn. False when one of them couldn't. */
  async refreshSessions(): Promise<boolean> {
    let ok = true;
    for (const h of this.holders.values()) ok = await h.refreshSessions() && ok;
    return ok;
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

  /**
   * Starts a session for a folder that has none, in the holder new sessions start in. A name
   * is one session: one that any holder lists is refused, and with two holders they are asked
   * again first, since the other may have got one since the last poll (0.2 opening the folder).
   * While hold hasn't answered on this connection, it refuses (`fresh`), and zellij isn't
   * tried instead. Returns a problem, or null.
   */
  async startSession(displayPath: string): Promise<Outcome> {
    const name = nameForDisplayPath(displayPath);
    if (this.holders.size > 1) await this.refreshSessions();
    return startProblem(this.live, name, displayPath, this.name) ?? await this.of(name).startSession(displayPath);
  }
  killSession(name: string): Promise<Outcome> { return this.of(name).killSession(name); }
  deleteSession(name: string): Promise<Outcome> { return this.of(name).deleteSession(name); }
  status(name: string): SessionStatus { return sessionStatus(this.live, name); }

  // MARK: Agents and tabs

  /** The app is about to show `tab` in the session's terminal (attention counts it at once). */
  willShow(session: string, tab: number): void { this.of(session).willShow(session, tab); }
  shownTabs(session: string): ReadonlySet<number> | undefined { return this.of(session).shownTabs(session); }
  /** Shows the agent's tab and pane in its session (once a terminal is attached) and marks it seen. */
  focus(session: string, tab: number, pane: number): Promise<void> { return this.of(session).focus(session, tab, pane); }
  focusPane(session: string, pane: number): Promise<void> { return this.of(session).focusPane(session, pane); }
  markSeen(session: string, pane: number): Promise<void> { return this.of(session).markSeen(session, pane); }
  /** One of the terminal's own moves in `session` (M7), in turn. Answers a problem. */
  terminalMove(session: string, move: TerminalMove): Promise<Outcome> { return this.of(session).terminalMove(session, move); }
  /** A move of the session's is pressed or running. */
  moveBusy(session: string): boolean { return this.of(session).moveBusy(session); }
  /** A new tab called `name`, in `folder`, whose shell is given `line`. */
  newTab(session: string, tab: NewTab): Promise<Result<number>> { return this.of(session).newTab(session, tab); }

  /**
   * Opens a tab named after the agent in the session's folder and starts it there (on `prompt`,
   * if given). `shown`: the session is being shown, and the tab is to be. Returns the new tab's pane.
   */
  async newAgentTab(session: string, command: string, prompt: string | null = null, shown = false): Promise<Result<number>> {
    const display = displayPathForName(session);
    const folder = display === null ? null : expand(display, this.home);
    return this.newTab(session, { name: command, folder, line: startLine(command, prompt), what: command, shown });
  }

  /**
   * Opens a tab named after the file, in its folder, and types the host's editor on it into
   * the tab's shell, with `&& exit` so the tab goes when the editor quits. Returns its pane.
   */
  async newEditorTab(session: string, path: string, line: number | null): Promise<Result<number>> {
    const editor = this.editor ?? await this.refreshEditor();
    return this.newTab(session, { name: editorTabName(path), folder: editorFolder(path), line: editorLine(editor, path, line), what: editorName(editor), shown: true });
  }

  // MARK: Panes, for the tessera command

  /** Types `text` into a pane: pasted, then Return unless `enter` is false. */
  send(session: string, pane: number, text: string, enter: boolean): Promise<Outcome> { return this.of(session).send(session, pane, text, enter); }
  /** What a pane shows, with its scrollback when `full`, its colours and styles when `ansi`. */
  screen(session: string, pane: number, o: { full: boolean; ansi: boolean }): Promise<Result<string>> { return this.of(session).screen(session, pane, o); }
  /** Presses keys (zellij's names, from `zellijKey`) in a pane. */
  keys(session: string, pane: number, keys: readonly string[]): Promise<Outcome> { return this.of(session).keys(session, pane, keys); }
  /** Types text into a pane, character by character, with no Return. */
  typeText(session: string, pane: number, text: string): Promise<Outcome> { return this.of(session).typeText(session, pane, text); }
  /** Writes bytes to a pane as they are. */
  writeBytes(session: string, pane: number, bytes: Uint8Array): Promise<Outcome> { return this.of(session).writeBytes(session, pane, bytes); }
  /** A pane's screen each time it changes, until the pane or its session goes or `stop`. */
  watch(session: string, pane: number, ansi: boolean, onScreen: (dump: string) => void): Result<PaneWatch> { return this.of(session).watch(session, pane, ansi, onScreen); }
  /** Where the panes of a session are, and their folders. */
  paneSpots(session: string): Promise<PaneSpot[]> { return this.of(session).paneSpots(session); }
  focusedPane(session: string, cursor: { x: number; y: number } | null): Promise<FocusedPane | null> { return this.of(session).focusedPane(session, cursor); }
  /**
   * A page's view of a hold session (`HoldHolder.session`); null for a session that isn't
   * hold's, whose terminal is its holder's own page.
   */
  holdSession(session: string, event: (e: SessionEvent) => void): SessionHandle | null {
    return this.hold !== null && this.of(session) === this.hold ? this.hold.session(session, event) : null;
  }
  /** How the session's terminal is shown; null while it can't be. */
  view(session: string): TerminalView | null { return this.of(session).view(session); }
  /** What to type in a terminal on this Mac to attach to a session of this host. */
  attachCommand(session: string): string { return this.of(session).attachCommand(session); }

  // MARK: A session's terminals (clients, sharing, Day and Night): its holder's to answer

  /** How many terminals are attached to a session (null when it can't be told). */
  clientCount(session: string): Promise<number | null> { return this.of(session).clientCount(session); }
  /** Turns web sharing on for a zellij session started elsewhere with sharing off, so the app can show it. */
  shareSession(session: string, cols: number, rows: number): Promise<Outcome> { return this.of(session).shareSession(session, cols, rows); }
  /** Day or Night where the session's holder draws it (zellij's own theme). Whether it is now as asked. */
  setTheme(session: string, dark: boolean): Promise<boolean> { return this.of(session).setTheme(session, dark); }

  // MARK: What the holders are given

  /**
   * A watch's process: an ssh session of its own (a process of its own on This Mac); at most 3
   * a host.
   */
  private stream(script: () => Result<string>, to: StreamEnds): Result<HostStream> {
    switch (this.budget.check('watch')) {
      case 'limit': return { ok: false, message: `${this.name} has ${String(sessionLimits.watches)} watches or waits on screens going; one must end first.` };
      case 'wait': return { ok: false, message: `No ssh session is free on ${this.name} for a watch now; try again in a moment.` };
      case 'ok': break;
    }
    const made = script();
    if (!made.ok) return made;
    this.budget.take('watch');
    const child = this.master === null
      ? start('/bin/sh', ['-c', made.value], this.deps.env)
      : start(sshPath, sshArgs(this.setup, { kind: 'script', script: this.prelude + made.value }), this.deps.env);
    this.watchers.add(child);
    child.stdin.end();
    child.stdout.on('data', (b: Buffer) => { to.data(new Uint8Array(b)); });
    child.stderr.resume();
    let over = false;
    const finish = (code: number | null) => {
      if (over) return;
      over = true;
      this.watchers.delete(child);
      this.releaseSession('watch');
      to.end(code);
    };
    child.on('exit', (code) => { finish(code); });
    child.on('error', () => { finish(null); });
    return { ok: true, value: { stop: () => { stopGroup(child); } } };
  }

  /**
   * A holder's own process, written to and read as it runs (hold's link). Over ssh it holds one
   * of the connection's sessions until it ends: the one kept for a holder, refused when the
   * host allows too few.
   */
  private async duplex(script: string, to: StreamEnds): Promise<Result<HostDuplex>> {
    // Read again after the wait: it may have been stopped or dropped meanwhile.
    const closed = () => this.stopped;
    if (closed()) return { ok: false, message: `${this.name} is closed.` };
    const master = this.master;
    let release: (() => void) | null = null;
    if (master !== null) {
      const noSpare = { ok: false, message: `${this.name} has no ssh session to spare for hold's link.` } as const;
      if (this.budget.check('holder') === 'limit') return noSpare;
      release = await this.session('holder');
      if (release === null) return noSpare;
      if (closed() || !master.running) { release(); return { ok: false, message: `${this.name} is not connected.` }; }
      // It keeps its session for as long as the host is connected: agents past what is left give way.
      for (const a of [...this.agentPrograms].reverse().slice(0, this.budget.agentsOver())) stopGroup(a);
    }
    const child = master === null
      ? start('/bin/sh', ['-c', script], this.deps.env)
      : start(sshPath, sshArgs(this.setup, { kind: 'script', script: this.prelude + script }), this.deps.env);
    this.duplexes.add(child);
    let stderr = '';
    child.stdout.on('data', (b: Buffer) => { to.data(new Uint8Array(b)); });
    child.stderr.on('data', (d: Buffer | string) => { stderr = (stderr + String(d)).slice(-2000); });
    let over = false, freed = false;
    const free = () => {
      if (freed) return;
      freed = true;
      release?.();
    };
    child.stdin.on('drain', () => { if (!over) to.drain?.(); });
    // A pipe closed under a write says so here: its end is the 'close' below.
    child.stdin.on('error', () => undefined);
    const finish = (code: number | null) => {
      if (over) return;
      over = true;
      this.duplexes.delete(child);
      const refused = release !== null && sessionWasRefused(stderr);
      if (refused) {
        this.dropDeadChannels();
        this.budget.refusedAt(this.budget.inUse());
      }
      free();
      if (refused) this.allowsFewer();
      else if (code !== 0 && code !== null && stderr.trim() !== '') this.deps.log(`${this.name}: ${stderr.trim().split('\n').at(-1) ?? ''}`);
      to.end(code);
    };
    // 'close', not 'exit': by then the last of its output and of stderr is in.
    child.once('close', (code) => { finish(code); });
    child.once('error', () => { if (child.pid === undefined) finish(null); });
    return {
      ok: true,
      value: {
        write: (bytes) => (!over && child.stdin.writable ? child.stdin.write(bytes) : true),
        // On the same connection its session is free once the host has let it go ('close'):
        // the next link, started a second or a round trip later, waits that long at most
        // (`stopGroup` kills it), and isn't refused for it. A connection that has gone took
        // its sessions with it, so the next connection's link doesn't wait for this one.
        stop: () => {
          if (master !== null && (master !== this.master || !master.running)) free();
          stopGroup(child);
        },
      },
    };
  }

  /**
   * A terminal no one sees, for zellij's stand-in client. Over ssh it holds one of the
   * connection's sessions until stopped.
   */
  private async startClient(command: () => string, cols: number, rows: number): Promise<StandInClient | null> {
    const release = this.master === null ? null : await this.session('client');
    const hidden = this.master === null
      ? HiddenClient.start('/bin/sh', ['-c', command()], { cols, rows, env: this.deps.env })
      : HiddenClient.start(sshPath, sshArgs(this.setup, { kind: 'client', command: command() }), { cols, rows, env: this.deps.env });
    if (hidden === null) { release?.(); return null; }
    return { get running() { return hidden.running; }, stop: () => { hidden.stop(); release?.(); } };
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
  get zellijOutdated(): boolean { return this.zellij.outdated; }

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
  private async session(use: 'agent' | 'holder'): Promise<(() => void) | null>;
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
    // Only an agent or hold's link can meet its own limit here (null); the rest only ever wait.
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
