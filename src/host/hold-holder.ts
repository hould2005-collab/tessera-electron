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
// What later commits and steps bring answers plainly that it isn't there yet, and never
// throws: the link and the view (commit 4), a pane's screen (commit 5), tabs, focus and the
// moves (step 6), the agents (step 7).

import type { AgentPane } from '../core/agents';
import type { Result } from '../core/cli';
import { succeeded, summary, transportFailed } from '../core/command-result';
import { PollHealth } from '../core/connection';
import { holdGaveUp, holdHangs, holdListAfter, holdNotAnswering, notYet, parseHoldList, type HoldSession, type HoldVersion } from '../core/hold';
import { holdKill, holdList, holdNew } from '../core/hold-scripts';
import { sessionStatus, type NewTab, type Outcome, type PaneWatch, type SessionHolder, type SessionStatus, type TerminalView } from '../core/holder';
import { expand, nameForDisplayPath } from '../core/session-name';
import { shq } from '../core/shell';
import type { FocusedPane } from '../core/transfer';
import type { PaneSpot } from '../core/viewer';
import { ensureHold } from './hold-install';
import type { HolderHost } from './holder-host';

export interface HoldOptions {
  /** The folder on this Mac with the app's hold binaries and their manifest. */
  binaries: string;
  /** The host's `uname -sm`, as the probe last said it. */
  system(): string;
  /** The session poll's interval, when a test sets one. */
  pollMs?: number;
}

export type HoldState = 'unknown' | 'ready' | 'unusable';

export class HoldHolder implements SessionHolder {
  readonly holder = 'hold';
  live: HoldSession[] = [];
  /** Step 7 brings them. */
  readonly agents: ReadonlyMap<string, readonly AgentPane[]> = new Map();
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

  constructor(private readonly host: HolderHost, private readonly o: HoldOptions) {}

  // MARK: Connecting

  /**
   * The host shows as ready: its hold is checked (and written if its build id differs), then
   * listed, and from then on polled. Nothing of the connect waits for it: zellij's sessions
   * show at once, hold's when the check is done. While the host doesn't answer the check, it
   * is made again at each poll. `live`: this connection is still the host's, and ready.
   */
  ready(live: () => boolean): void {
    this.away();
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
    this.state = 'unknown';
    this.problem = null;
    this.timeouts = 0;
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
        break;
      case 'unusable':
        this.state = 'unusable';
        this.problem = r.message;
        this.version = null;
        host.log(`${host.name}: no hold here: ${r.message}`);
        // Said even when it had none: the host then knows this holder has answered.
        this.live = [];
        host.events.listed();
        break;
      case 'unreached':
        if (r.timedOut && this.hung()) break;
        if (this.problem !== r.message) host.log(`${host.name}: hold isn't answering yet: ${r.message}`);
        this.problem = r.message;
        break;
    }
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
      this.host.events.listed();
    }
    return succeeded(r) || (this.state === 'ready' && listed && this.status(name) === 'closed') ? null : summary(r);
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
