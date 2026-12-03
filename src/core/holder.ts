// What the app asks of a holder of sessions on a host (M7 step 3): the programs kept running
// while the app is away, their output kept for when it comes back. zellij today; steps 4 to 6
// add another kind beside it. Read off what the app asked of zellij, itself or through the
// host's own verbs built on these (an agent's or an editor's tab on `newTab`, paths on screen
// on `paneSpots`): sessions and their state, the agents in their panes, focus and the
// terminal's moves, writing to a pane and reading its screen, and how a session's terminal is
// shown.
//
// Not in it: the connection (ssh, channels, the budget), files and transfers, installs, and
// what zellij's way of showing a terminal (its web client) needs of the app: the web server,
// tokens and cookies, refusals, sharing, clients, Day and Night. Those stay zellij's. Resize,
// close and a tree of tabs and panes have no caller yet: step 6 adds them once step 4 says
// what the chosen holder reports.

import { parsePanes, type AgentPane } from './agents';
import type { Result } from './cli';
import type { ListedSession } from './parsing';
import type { TerminalMove } from './terminal-moves';
import type { FocusedPane } from './transfer';
import type { PaneSpot } from './viewer';

export type HolderKind = 'zellij';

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
 * on this Mac (the tunnel's, on an ssh host).
 */
export interface TerminalView { kind: 'page'; port: number; url: string }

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
