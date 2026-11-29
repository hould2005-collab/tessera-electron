// One per host entry: its connection, the commands run on it, signing in to its web server,
// and the session poll. It talks to the store only through `HostDeps` and `HostEvents`, so a
// test runs it against This Mac or a Docker host with nothing else of the app.
//
// The connect flow: the ssh master (not on This Mac), the probe, the web server, the tunnel,
// signing in; then the sessions are listed and polled. Every wait in it is followed by a check
// that the flow is still the newest (`Connection`), so a flow that was replaced stops there.

import { commandResult, mayHaveRunMessage, sendAgain, succeeded, summary, transportFailed, type CommandResult } from '../core/command-result';
import { afterWake, Connection, isReady, PollHealth, type HostState } from '../core/connection';
import { isLocal, sshTarget, type HostConfig } from '../core/host-config';
import { ensureWebServer, freshToken, hostZellijEnvironment, listSessions, probe, revokeToken } from '../core/host-scripts';
import { createdToken, keyValues, portInStatus, sessions, type ListedSession } from '../core/parsing';
import type { HostSide, Profile } from '../core/profile';
import { controlPath } from '../core/socket-paths';
import { forwardRefused, forwardRefusedMessage, SessionBudget, sshArgs, zellijProblem, type SessionUse, type SSHSetup } from '../core/ssh';
import { channelLoop } from '../core/transfer';
import { pagesNeedReload, type WebCookie } from '../core/web-sign-in';
import { ShellChannel } from './channel';
import { defaultTimeoutMs, run, start } from './process';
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
  timing?: Partial<HostTiming>;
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

  private cfg: HostConfig;
  private readonly connection = new Connection();
  private readonly master: SSHMaster | null;
  private readonly setup: SSHSetup;
  /** Goes in front of every script on an ssh host (the profile's zellij socket folder there). */
  private readonly prelude: string;
  private channels: ShellChannel[] = [];
  private readonly budget = new SessionBudget();
  private readonly waiting: (() => void)[] = [];
  /** Kept in memory only, for the next sign-in; a new one is made when it stops working. */
  private token: string | null = null;
  private page: { port: number; cookie: string } | null = null;
  private readyFlow = 0;
  private pollTimer: NodeJS.Timeout | null = null;
  private readonly timers = new Set<NodeJS.Timeout>();
  private stopped = false;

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
    const ok = (this.master === null || await this.master.check()) && await webAnswers(this.deps.fetch, this.baseURL);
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
    const z = this.zellijPath, tokenName = this.cfg.tokenName;
    if (z !== '' && tokenName !== null) {
      await this.run(revokeToken(z, tokenName), { timeoutMs: 3000 });
      this.setTokenName(null);
    }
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
    // Safe to send again: it starts the server only when it isn't running.
    const web = await this.run(ensureWebServer(this.deps.side, this.zellijPath), { timeoutMs: 25_000, rerun: true });
    if (!live()) return;
    if (web.stdout.includes('offline') || web.stdout === '') { this.fail(flow, `The zellij web server did not start: ${summary(web)}`); return; }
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
    const problem = await this.signIn(live, mark);
    if (!live()) return;
    if (problem !== null) { this.fail(flow, problem); return; }

    // Listed before it shows as ready, so the host never shows an empty list first.
    await this.refreshSessions();
    if (!this.connection.ready(flow)) return;
    this.readyFlow = flow;
    this.events.changed(this);
    this.startPolling(flow);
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
        const r = await this.run(freshToken(this.zellijPath, this.cfg.tokenName), { timeoutMs: 20_000 });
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
          const page = { port: this.localPort, cookie: answer.cookie.value };
          if (pagesNeedReload(this.page, page)) {
            this.page = page;
            this.events.reloadPages(this);
          }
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
      const web = checkWeb ? await webAnswers(this.deps.fetch, this.baseURL) : null;
      if (!live()) return;
      if (health.record(listed, web)) { this.connect(); return; }
      this.pollTimer = setTimeout(() => { void tick(); }, every);
    };
    this.clearPoll();
    this.pollTimer = setTimeout(() => { void tick(); }, every);
  }

  private clearPoll(): void {
    if (this.pollTimer !== null) clearTimeout(this.pollTimer);
    this.pollTimer = null;
  }

  /**
   * Lists the sessions. False when the host wasn't reached, a timeout included: 0.2 took a
   * list that timed out on This Mac for an empty one.
   */
  async refreshSessions(): Promise<boolean> {
    if (this.zellijPath === '') return false;
    const r = await this.run(listSessions(this.zellijPath), { timeoutMs: 15_000, rerun: true });
    if (transportFailed(r)) return false;
    // No session free on the connection this time: the connection is fine, the list unknown.
    if (r.sessionRefused) return true;
    this.live = sessions(r.stdout);
    this.events.listed(this);
    return true;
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
      if (r.sessionRefused) {
        this.dropDeadChannels();
        this.budget.refusedAt(this.budget.inUse());
        this.deps.log(`${this.name}: the host allows ${String(this.budget.limit)} ssh sessions; the rest wait`);
      }
      return r;
    } finally {
      release();
    }
  }

  /**
   * Waits for a free ssh session on the connection, and returns its release. An idle channel
   * gives its session up to a run that needs one; channels don't say when they go idle, so a
   * wait looks again every 250 ms.
   */
  private async session(use: SessionUse): Promise<() => void> {
    while (this.budget.check(use) === 'wait') {
      if (use !== 'channel' && this.closeIdleChannel()) continue;
      await new Promise<void>((r) => {
        const t = setTimeout(done, 250);
        function done() { clearTimeout(t); r(); }
        this.waiting.push(done);
      });
    }
    this.budget.take(use);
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
    const alive = this.channels.filter((c) => !c.isDead);
    let dead = this.channels.length - alive.length;
    this.channels = alive;
    while (dead-- > 0) this.releaseSession('channel');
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
