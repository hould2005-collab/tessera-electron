// hold as the holder of a host's sessions (`SessionHolder`), where `TESSERA_HOLDER=hold`
// switches it on (M7 step 5, commit 3): its binary put on the host on connect, and its
// sessions listed, started and ended. It reaches the host only through `HolderHost`.
//
// What later commits and steps bring answers plainly that it isn't there yet, and never
// throws: the link and the view (commit 4), a pane's screen (commit 5), tabs, focus and the
// moves (step 6), the agents (step 7).

import type { AgentPane } from '../core/agents';
import type { Result } from '../core/cli';
import { succeeded, summary, transportFailed } from '../core/command-result';
import { PollHealth } from '../core/connection';
import { notYet, parseHoldList, type HoldSession, type HoldVersion } from '../core/hold';
import { holdKill, holdList, holdNew } from '../core/hold-scripts';
import { sessionStatus, type NewTab, type Outcome, type PaneWatch, type SessionHolder, type SessionStatus, type TerminalView } from '../core/holder';
import { expand, nameForDisplayPath } from '../core/session-name';
import { shq } from '../core/shell';
import type { FocusedPane } from '../core/transfer';
import type { PaneSpot } from '../core/viewer';
import { ensureHold } from './hold-install';
import type { ConnectFlow, HolderHost } from './holder-host';

export interface HoldOptions {
  /** The folder on this Mac with the app's hold binaries and their manifest. */
  binaries: string;
  /** The session poll's interval, when a test sets one. */
  pollMs?: number;
}

export class HoldHolder implements SessionHolder {
  readonly holder = 'hold';
  live: HoldSession[] = [];
  /** Step 7 brings them. */
  readonly agents: ReadonlyMap<string, readonly AgentPane[]> = new Map();
  /** What the host's `bin/hold` says of itself, once a connect has found or written one. */
  version: HoldVersion | null = null;
  /** Why this host's new sessions can't be hold's (no build for its system, a write that failed), or null. */
  problem: string | null = 'not connected yet';
  /** How many times a connect wrote the binary: none when the host had this build. */
  writes = 0;
  private pollTimer: NodeJS.Timeout | null = null;

  constructor(private readonly host: HolderHost, private readonly o: HoldOptions) {}

  /** The host has a hold the app can use: new sessions start in it. */
  get usable(): boolean { return this.problem === null; }

  // MARK: Connecting

  /**
   * Its part of the connect flow, after the probe: the binary checked and written if its
   * build id differs, then the first list. A problem is logged and leaves the host to zellij;
   * it never fails the connect. False when the flow was replaced meanwhile.
   */
  async connect(flow: ConnectFlow, system: string): Promise<boolean> {
    const host = this.host;
    if (!flow.step('Looking for hold')) return false;
    const r = await ensureHold(host, this.o.binaries, system);
    if (!flow.live()) return false;
    if (r.ok) {
      this.problem = null;
      this.version = r.value.version;
      if (r.value.wrote) {
        this.writes += 1;
        host.log(`${host.name}: wrote hold ${r.value.version.build}`);
      }
      if (r.value.note !== null) host.log(`${host.name}: ${r.value.note}; keeping hold ${r.value.version.build}`);
      await this.refreshSessions();
    } else {
      this.problem = r.message;
      this.version = null;
      host.log(`${host.name}: no hold here: ${r.message}`);
      if (this.live.length > 0) {
        this.live = [];
        host.events.listed();
      }
    }
    return flow.live();
  }

  /** The host shows as ready: the list is polled. `live`: this connection is still the host's, and ready. */
  ready(live: () => boolean): void {
    this.stopPolls();
    if (!this.usable) return;
    const every = this.o.pollMs ?? PollHealth.everyMs;
    const tick = async () => {
      this.pollTimer = null;
      if (!live()) return;
      await this.refreshSessions();
      if (live()) this.pollTimer = setTimeout(() => { void tick(); }, every);
    };
    this.pollTimer = setTimeout(() => { void tick(); }, every);
  }

  stopPolls(): void {
    if (this.pollTimer !== null) clearTimeout(this.pollTimer);
    this.pollTimer = null;
  }

  // MARK: Sessions

  /** Lists the sessions. A host with no hold has none, which is no failure. */
  async refreshSessions(): Promise<boolean> {
    if (!this.usable) return true;
    const r = await this.host.run(holdList(this.host.side), { timeoutMs: 15_000, rerun: true });
    if (r.sessionRefused) return true;
    if (transportFailed(r) || !succeeded(r)) return false;
    this.live = parseHoldList(r.stdout, Math.floor(this.host.now() / 1000));
    this.host.events.listed();
    return true;
  }

  status(name: string): SessionStatus { return sessionStatus(this.live, name); }

  async startSession(displayPath: string): Promise<Outcome> {
    const host = this.host;
    if (this.problem !== null) return `Couldn't start a session on ${host.name}: ${this.problem}`;
    const name = nameForDisplayPath(displayPath);
    const r = await host.run(holdNew(host.side, name, expand(displayPath, host.home)), { timeoutMs: 30_000 });
    if (r.status === 3) return `The folder ${displayPath} no longer exists on ${host.name}.`;
    await this.refreshSessions();
    return this.status(name) === 'running' ? null : `hold did not start the session: ${summary(r)}`;
  }

  /** Ends the session and its programs. One that had already gone is no problem. */
  async killSession(name: string): Promise<Outcome> {
    // hold waits for the server to go: 2 s to the SIGKILL, and the last output after it.
    const r = await this.host.run(holdKill(this.host.side, name), { timeoutMs: 25_000 });
    const listed = await this.refreshSessions();
    return succeeded(r) || (listed && this.status(name) === 'closed') ? null : summary(r);
  }

  /** The same: hold keeps nothing to resume a session from. */
  deleteSession(name: string): Promise<Outcome> { return this.killSession(name); }

  // MARK: Not there yet

  shownTabs(): ReadonlySet<number> | undefined { return undefined; }
  willShow(): void { /* step 6: the app's own tabs */ }
  paneSpots(): Promise<PaneSpot[]> { return Promise.resolve([]); }
  focusedPane(): Promise<FocusedPane | null> { return Promise.resolve(null); }
  focus(): Promise<void> { return Promise.resolve(); }
  focusPane(): Promise<void> { return Promise.resolve(); }
  markSeen(): Promise<void> { return Promise.resolve(); }
  terminalMove(): Promise<Outcome> { return Promise.resolve(notYet("The terminal's tabs and panes")); }
  moveBusy(): boolean { return false; }
  newTab(_session: string, tab: NewTab): Promise<Result<number>> { return Promise.resolve({ ok: false, message: notYet(`A tab for ${tab.what}`) }); }
  send(): Promise<Outcome> { return Promise.resolve(notYet('Typing into a pane')); }
  keys(): Promise<Outcome> { return Promise.resolve(notYet('Pressing keys in a pane')); }
  typeText(): Promise<Outcome> { return Promise.resolve(notYet('Typing into a pane')); }
  writeBytes(): Promise<Outcome> { return Promise.resolve(notYet('Writing to a pane')); }
  screen(): Promise<Result<string>> { return Promise.resolve({ ok: false, message: notYet("Reading a pane's screen") }); }
  watch(): Result<PaneWatch> { return { ok: false, message: notYet("Watching a pane's screen") }; }
  /** Commit 4 brings the view: until then the session runs with nothing to show it. */
  view(): TerminalView | null { return null; }
  /** A line that says so, since it is typed into a terminal. */
  attachCommand(): string { return `echo ${shq(notYet('Opening it in a terminal'))}`; }

  // MARK: Its terminals

  /** The connections to its server, as last listed: the app's link (commit 4), not terminals of other programs. */
  clientCount(session: string): Promise<number | null> {
    return Promise.resolve(this.live.find((s) => s.name === session)?.clients ?? null);
  }
  /** Nothing to turn on: a hold session is the app's to show. */
  shareSession(): Promise<Outcome> { return Promise.resolve(null); }
  /** Nothing to switch: the app's own page draws it (commit 4), in the look it is given. */
  setTheme(): Promise<boolean> { return Promise.resolve(true); }
}
