// What the app asks of a holder of sessions on a host (M7 step 3): the programs kept running
// while the app is away, their output kept for when it comes back. zellij, and beside it
// Tessera's own `hold` (step 5), where it is switched on. Read off what the app asked of
// zellij, itself or through the host's own verbs built on these (an agent's or an editor's
// tab on `newTab`, paths on screen on `paneSpots`): sessions and their state, the agents in
// their panes, focus and the terminal's moves, writing to a pane and reading its screen, how
// a session's terminal is shown, and what the app asks about a session's terminals (how many
// are attached, sharing, Day and Night).
//
// Not in it: the connection (ssh, channels, the budget), files and transfers, installs, and
// what zellij's way of showing a terminal (its web client) needs of the app: the web server,
// tokens and cookies, refusals. Those stay zellij's. Resize, close and a tree of tabs and
// panes have no caller yet: step 6 adds them.

import { parsePanes, type AgentPane } from './agents';
import type { Result } from './cli';
import type { ListedSession } from './parsing';
import type { TerminalMove } from './terminal-moves';
import type { FocusedPane } from './transfer';
import type { PaneSpot } from './viewer';

/** zellij, or Tessera's own `hold` (M7 step 5): only where `TESSERA_HOLDER=hold` switches it on. */
export type HolderKind = 'zellij' | 'hold';

/** A problem to say, or null when it went. */
export type Outcome = string | null;

/** A session by name: running, ended but kept to be resumed, or not there. */
export type SessionStatus = 'running' | 'exited' | 'closed';

/** How a watch on a pane ended. */
export type WatchEnd = 'paneGone' | 'sessionGone' | 'stopped' | 'lost';

export interface PaneWatch {
  stop(): void;
  readonly done: Promise<WatchEnd>;
}

/**
 * How the app shows a session's terminal. zellij draws it in its web client's page, at a port
 * on this Mac (the tunnel's, on an ssh host). A hold session is drawn by the app's own page
 * (`panes`), fed through `Host.panes`: there is nothing to load from the host, so it can be
 * shown whatever the connection's state, and says so itself while there is none.
 */
export type TerminalView = { kind: 'page'; port: number; url: string } | { kind: 'panes' };

/** A new tab whose shell is given a line to run (an agent, an editor). */
export interface NewTab {
  name: string;
  /** Its folder on the host, or null for the session's own. */
  folder: string | null;
  /** Typed into the tab's shell, then Return. */
  line: string;
  /** What runs, for a problem ("Could not start nvim"). */
  what: string;
  /** The session is being shown, and the tab is to be. */
  shown: boolean;
}

/**
 * A holder of a host's sessions. Sessions go by Tessera's name for their folder
 * (`nameForDisplayPath`), panes and tabs by the holder's numbers.
 */
export interface SessionHolder {
  readonly holder: HolderKind;

  // Sessions
  /** As last listed. */
  readonly live: readonly ListedSession[];
  /**
   * Lists again. False when the host wasn't reached or the list failed; true with the list as
   * it was when the host had no ssh session free for it.
   */
  refreshSessions(): Promise<boolean>;
  status(session: string): SessionStatus;
  /** Starts the session of a folder ("~/x") that has none. */
  startSession(displayPath: string): Promise<Outcome>;
  /** Ends its programs; done once it no longer lists as running, or after a few seconds of asking. */
  killSession(session: string): Promise<Outcome>;
  /** Ends it, and forgets what was kept to resume it. */
  deleteSession(session: string): Promise<Outcome>;

  // Agents and tabs
  /** The coding agents in the running sessions' panes, as last polled. */
  readonly agents: ReadonlyMap<string, readonly AgentPane[]>;
  /** The tabs a session's terminals show; undefined when it can't be told. */
  shownTabs(session: string): ReadonlySet<number> | undefined;
  /** The app is about to show this tab: it counts as shown at once. */
  willShow(session: string, tab: number): void;
  /** Where a session's panes are, in cells, with their folders. */
  paneSpots(session: string): Promise<PaneSpot[]>;
  /** The pane focused in the app's terminal (`cursor`, where it is, tells it from others'). */
  focusedPane(session: string, cursor: { x: number; y: number } | null): Promise<FocusedPane | null>;

  // Focus and the terminal's moves
  /** Shows a tab and a pane in it, and marks the pane seen. */
  focus(session: string, tab: number, pane: number): Promise<void>;
  focusPane(session: string, pane: number): Promise<void>;
  markSeen(session: string, pane: number): Promise<void>;
  /** One at a time per session, in the order asked. */
  terminalMove(session: string, move: TerminalMove): Promise<Outcome>;
  /** A move of the session's is asked or running (read at once, before the next is asked). */
  moveBusy(session: string): boolean;
  /** Answers the new tab's pane. */
  newTab(session: string, tab: NewTab): Promise<Result<number>>;

  // Writing to a pane
  /** As a paste, then Return unless `enter` is false. */
  send(session: string, pane: number, text: string, enter: boolean): Promise<Outcome>;
  /** Keys by `zellijKey`'s names ("Enter", "Ctrl c"). */
  keys(session: string, pane: number, keys: readonly string[]): Promise<Outcome>;
  /** Character by character, with no Return. */
  typeText(session: string, pane: number, text: string): Promise<Outcome>;
  /** As they are. */
  writeBytes(session: string, pane: number, bytes: Uint8Array): Promise<Outcome>;

  // Reading a pane
  /** What it shows, with its scrollback when `full`, its colours and styles when `ansi`. */
  screen(session: string, pane: number, o: { full: boolean; ansi: boolean }): Promise<Result<string>>;
  /** Each screen as it changes, until the pane or session goes, or `stop`. */
  watch(session: string, pane: number, ansi: boolean, onScreen: (dump: string) => void): Result<PaneWatch>;

  // Showing it
  /** Null while it can't be shown (the host not ready). */
  view(session: string): TerminalView | null;
  /** What to type in a terminal on this Mac to attach to it (Open in Terminal, Copy). */
  attachCommand(session: string): string;

  // Its terminals
  /** How many terminals are attached to it (null when it can't be told). */
  clientCount(session: string): Promise<number | null>;
  /** Lets the app show a session started elsewhere that it couldn't (zellij: web sharing on). */
  shareSession(session: string, cols: number, rows: number): Promise<Outcome>;
  /** Day or Night where the holder draws the session. Whether it now is as asked. */
  setTheme(session: string, dark: boolean): Promise<boolean>;
}

/** What a host answers for its holders together: a holder's verbs, with no kind of its own. */
export type HostSessions = Omit<SessionHolder, 'holder'>;

/**
 * The sessions of every holder of a host as one list, in the holders' order. A name is one
 * session to the app, so a name two holders list (0.2 opening a folder that has a session in
 * hold) is listed once, where the name first stood. Whose it is:
 *  - the holder that had it in `before`, for as long as that holder still lists it: a session
 *    never changes holder between two lists while both list it;
 *  - else the running one;
 *  - else, both running, `prefer`'s: the holder the host starts new sessions in when its
 *    switch is on. Nothing remembers who had a name across a start of the app, so this is
 *    what gives the same answer each time;
 *  - else the earlier holder's.
 *
 * `before` must be a list made when every holder had listed (`MergedSessions`): one made while
 * a holder's list was still unknown gives every name to the others.
 *
 * A name twice in one holder's own list (zellij printing an ended and a live line for it) is
 * that holder's running one, whatever `before` says, as it was before there were two holders.
 */
export function mergeLists(lists: readonly (readonly ListedSession[])[], before: readonly ListedSession[] = [], prefer?: HolderKind): ListedSession[] {
  const had = new Map(before.map((s) => [s.name, s.holder]));
  const out: ListedSession[] = [];
  const at = new Map<string, number>();
  for (const list of lists) {
    for (const s of oncePerName(list)) {
      const i = at.get(s.name);
      const first = i === undefined ? undefined : out[i];
      if (i === undefined || first === undefined) {
        at.set(s.name, out.length);
        out.push(s);
      } else if (had.get(s.name) === first.holder) {
        // It stays with the holder that had it.
      } else if (had.get(s.name) === s.holder || (first.exited && !s.exited) || (!first.exited && !s.exited && s.holder === prefer)) {
        out[i] = s;
      }
    }
  }
  return out;
}

/** One holder's list with each name once: the running entry, else the first, where the name first stood. */
function oncePerName(list: readonly ListedSession[]): ListedSession[] {
  const out: ListedSession[] = [];
  const at = new Map<string, number>();
  for (const s of list) {
    const i = at.get(s.name);
    if (i === undefined) {
      at.set(s.name, out.length);
      out.push(s);
    } else if (out[i]?.exited === true && !s.exited) {
      out[i] = s;
    }
  }
  return out;
}

/**
 * A host's merged list over time. The holders list one at a time, and a holder that hasn't
 * listed since the connect began has a list that says nothing (empty at first, old after a
 * drop). So whose a name is, is remembered only from a merge made when every holder had
 * listed: until the first one, a name two holders list is the running one's, else
 * `prefer`'s, else the earlier holder's. `complete` is also what the store waits for before
 * it acts on a host's first list: a holder found unusable has listed (nothing, or what it had).
 */
export class MergedSessions {
  live: ListedSession[] = [];
  /** The last list merged with every holder listed: who had what. */
  private settled: readonly ListedSession[] = [];
  private readonly listed = new Set<HolderKind>();

  /** A connect begins, or the connection dropped: no holder has listed on the new one yet. */
  begin(): void {
    this.listed.clear();
    this.complete = false;
  }

  /** The holders' lists were cleared (the host is closed): nobody has anything. */
  reset(): void {
    this.begin();
    this.settled = [];
  }

  /** Every holder had listed since the connect began, at the last update. */
  complete = false;

  /** `holder` has just listed; `lists` are every holder's as they stand, in the holders' order. */
  update(holder: HolderKind, lists: readonly { holder: HolderKind; live: readonly ListedSession[] }[], prefer?: HolderKind): ListedSession[] {
    this.listed.add(holder);
    this.live = mergeLists(lists.map((l) => l.live), this.settled, prefer);
    this.complete = lists.every((l) => this.listed.has(l.holder));
    if (this.complete) this.settled = this.live;
    return this.live;
  }
}

/**
 * Why a session can't be started under `name`: some holder already lists one, running or
 * ended. A name is one session, whichever holder would start it. Null when it can be.
 */
export function startProblem(live: readonly ListedSession[], name: string, shown: string, host: string): Outcome {
  const there = live.find((l) => l.name === name);
  if (there === undefined) return null;
  return `${shown} already has a session on ${host}${there.exited ? ', which has ended: delete it first' : ''}.`;
}

/**
 * The holder a session belongs to: the one that lists it (`live`, from `mergeLists`). One not
 * listed goes to `otherwise`: for the host, the holder a new session starts in.
 */
export function holderFor(live: readonly ListedSession[], name: string, otherwise: HolderKind): HolderKind {
  return live.find((l) => l.name === name)?.holder ?? otherwise;
}

/**
 * The agents of every holder of a host as one map. A holder's word on a session counts unless
 * the list gives that session to another holder; of two that both speak of a session not
 * listed, the earlier's.
 */
export function mergeAgents(
  live: readonly ListedSession[], each: readonly { holder: HolderKind; agents: ReadonlyMap<string, readonly AgentPane[]> }[],
): Map<string, readonly AgentPane[]> {
  const out = new Map<string, readonly AgentPane[]>();
  for (const { holder, agents } of each) {
    for (const [session, panes] of agents) {
      if (holderFor(live, session, holder) === holder && !out.has(session)) out.set(session, panes);
    }
  }
  return out;
}

/**
 * A pane to name as an example ("name a pane, as in ~/x#1"): the number each holder gives a
 * session's first pane. zellij counts its terminals from 0, hold its panes from 1.
 */
export const firstPane = (holder: HolderKind): number => (holder === 'hold' ? 1 : 0);

/**
 * Lists asked for one after another (a poll, a reload's check, a start) can come back in
 * another order: an answer older than the last one taken says what was before, and counts for
 * nothing.
 */
export class NewestAnswer {
  private asked = 0;
  private taken = 0;
  /** The number of the question being asked now. */
  ask(): number { this.asked += 1; return this.asked; }
  /** Whether the answer to question `n` is to be taken: not when a later one's was. */
  take(n: number): boolean {
    if (n < this.taken) return false;
    this.taken = n;
    return true;
  }
}

export function sessionStatus(live: readonly ListedSession[], name: string): SessionStatus {
  const s = live.find((l) => l.name === name);
  return s === undefined ? 'closed' : s.exited ? 'exited' : 'running';
}

/**
 * The agents after a poll of some of the `running` sessions (`parts`, each its `list-panes`
 * JSON): a session not running any more goes (only running ones are polled); one whose answer
 * can't be read keeps what it had; one with no agent goes.
 */
export function agentsAfterPoll(
  current: ReadonlyMap<string, readonly AgentPane[]>, running: readonly string[], parts: readonly { session: string; json: string }[],
): Map<string, readonly AgentPane[]> {
  const next = new Map([...current].filter(([s]) => running.includes(s)));
  for (const part of parts) {
    const panes = parsePanes(part.session, part.json);
    if (panes === null) continue;
    if (panes.length === 0) next.delete(part.session);
    else next.set(part.session, panes);
  }
  return next;
}

export function sameAgents(a: ReadonlyMap<string, readonly AgentPane[]>, b: ReadonlyMap<string, readonly AgentPane[]>): boolean {
  if (a.size !== b.size) return false;
  for (const [s, panes] of a) {
    const other = b.get(s);
    if (other?.length !== panes.length) return false;
    if (panes.some((p, i) => JSON.stringify(p) !== JSON.stringify(other[i]))) return false;
  }
  return true;
}
