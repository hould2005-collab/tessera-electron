// The contract between the store and what shows it (M3's renderer, and the store's tests): the
// store sends snapshots, and is sent intents. Plain data only, so it crosses IPC as it is.

import type { AgentState } from './agents';
import type { TabRef } from './agent-tabs';
import type { Appearance } from './appearance';
import type { TerminalMove } from './terminal-moves';
import type { AgentKind } from './conversation';
import type { HostState } from './connection';
import type { ToolState } from './host-setup';
import type { PreviewMode } from './path-preview';
import type { SessionItem, SessionRef } from './store-rules';
import type { TransferItem } from './transfer-list';
import type { FileKind } from './viewer';

export interface AgentRow {
  paneID: number;
  tabID: number;
  /** "claude", "codex", … */
  agent: string;
  /** "Claude", "Codex", … */
  title: string;
  label: string;
  /** What it is working on, when its title says. */
  topic: string | null;
  /** zellij's name for its tab. */
  tabName: string;
  /** Its tab is the one on screen. */
  shown: boolean;
  /** As attention shows it: a finish only until looked at. */
  state: AgentState;
  message: string;
  /** Since when it has been in that state (ms), when known. */
  since: number | null;
  waiting: boolean;
}

/** An agent tab: a conversation with Codex the app draws, beside the session's panes. */
export interface AgentTabRow {
  number: number;
  kind: AgentKind;
  /** Its first prompt; empty before one. */
  title: string;
  /** As attention shows it: a finish only until looked at. */
  state: AgentState;
  waiting: boolean;
  /** What it asks, or last said; empty while it works. */
  message: string;
  /** Its agent's program, when that isn't simply running: starting, or why it stopped. */
  link: string | null;
  /** What the program last wrote on stderr as it went, as host text (`visibleControls`). */
  words: string | null;
  /** Start Again is offered (`Stuck`): what the tab says, and what to ask first when other tabs share the program. */
  startAgain: { note: string; ask: string | null } | null;
}

export interface SessionRow {
  ref: SessionRef;
  item: SessionItem;
  agents: AgentRow[];
  agentTabs: AgentTabRow[];
  /** The agent tab shown in place of the terminal, or null for the terminal. */
  shownTab: number | null;
  /** It turned the web client away (sharing off): shown as a note, not retried. */
  refused: boolean;
  /** "Quitting…" or "Deleting…" while that happens. */
  ending: string | null;
  /** Sharing is being turned on for it. */
  sharing: boolean;
  /** Sharing was tried and the session still refuses. */
  shareTried: boolean;
  /** It has a terminal in the app (opened since launch). */
  attached: boolean;
  /** It is in Favourites: shown there, not in its host's list. */
  favourite: boolean;
  /**
   * For a refused session: the command that attaches to it in a terminal, and how many
   * terminals are attached now (null until known), for the refused panel's steps.
   */
  attach: { command: string; clients: number | null } | null;
}

export interface HostRow {
  id: string;
  name: string;
  kind: 'local' | 'ssh';
  state: HostState;
  /** Its home folder is known (it has connected once). */
  hasHome: boolean;
  /** `uname -sm` there ("Linux x86_64"), once known. */
  system: string;
  /** What Open in Editor runs there ("nvim"), once known. */
  editor: string | null;
  fullAccess: boolean;
  /** What is being installed ("zellij", "claude"), or null. */
  installing: string | null;
  zellijProblem: string | null;
  canInstallZellij: boolean;
  zellijOutdated: boolean;
  tools: Readonly<Record<string, ToolState>>;
  /** Whether a conversation's program would start there, for each agent the last check reported (`parseAgentTools`). */
  launches: Readonly<Record<string, boolean>>;
  /** Its rows in the order the person set, favourites among them. */
  sessions: SessionRow[];
}

/** A tab of the viewer. */
export interface ViewerTabRow {
  id: string;
  host: string;
  path: string;
  /** The path with ~ for home. */
  display: string;
  /** The file's name. */
  name: string;
  line: number | null;
  kind: FileKind['kind'];
  /** The preview tab (VS Code's): the next file opened takes its place. Shown in italics. */
  preview: boolean;
}

export interface ViewerRow {
  tabs: ViewerTabRow[];
  current: string | null;
  shown: boolean;
  /** It covers the sidebar and the terminal. */
  filling: boolean;
  width: number;
}

/** What the full-window overlay shows, besides alerts and confirmations. */
export type Overlay =
  | { kind: 'palette'; seed: string; nonce: number }
  | { kind: 'newSession'; host: string }
  | { kind: 'addHost' }
  | { kind: 'openFile' };

/** A question waiting for the person's yes. */
export type Confirm =
  | { kind: 'removeHost'; host: string }
  | { kind: 'fullAccess'; host: string }
  | { kind: 'paste' | 'download'; id: string; title: string; message: string };

export interface Snapshot {
  hosts: HostRow[];
  selection: SessionRef | null;
  /** The agents waiting on the person, most urgent first. */
  waiting: { host: string; session: string; paneID: number }[];
  badge: number;
  alert: string | null;
  /** An install waiting for the person's OK: zellij (agent null) or an agent. */
  confirmInstall: { host: string; agent: string | null } | null;
  transfers: TransferItem[];
  /** install.log, as the install question names it ("~/Library/Logs/…/install.log"). */
  installLog: string;
  settings: { sidebarHidden: boolean; sidebarWidth: number; fontDelta: number; previewMode: PreviewMode; appearance: Appearance };
  /** What ⌘T starts in the selected session, or null when its host has no agent. */
  tabAgent: string | null;
  /** The agent started last, which ⌘T starts where it can. */
  lastAgent: string;
  /** The favourites that have a row, in their order. */
  favourites: SessionRef[];
  /** The sessions looked at, most recent first. */
  recent: SessionRef[];
  viewer: ViewerRow;
  overlay: Overlay | null;
  confirm: Confirm | null;
  /** ⌘ is held: the rows show ⌘1…⌘9. */
  hints: boolean;
}

/** What can be done to a file of a host, from a menu or the viewer. */
export type FileAction =
  | 'view' | 'edit' | 'openOnMac' | 'reveal' | 'copyItem' | 'copyText' | 'download' | 'copyPath' | 'copyPathWithTilde';

export interface FileRef {
  host: string;
  path: string;
  line: number | null;
  isDirectory: boolean;
  /** The session it was seen in: where Edit opens the editor. */
  session: string | null;
}

export type Intent =
  | { kind: 'select'; ref: SessionRef | null }
  | { kind: 'open'; ref: SessionRef }
  | { kind: 'back' } | { kind: 'forward' } | { kind: 'lastSession' }
  | { kind: 'neighbour'; delta: number }
  /** ⌘] ⌘[: the next or previous agent or conversation under the selected session (`agentStep`). */
  | { kind: 'agentStep'; delta: 1 | -1 }
  | { kind: 'selectIndex'; index: number }
  | { kind: 'newSession'; host: string; folder: string }
  | { kind: 'start'; ref: SessionRef }
  | { kind: 'quit'; ref: SessionRef }
  | { kind: 'delete'; ref: SessionRef }
  | { kind: 'forget'; host: string; path: string }
  | { kind: 'turnOnSharing'; ref: SessionRef; cols: number; rows: number }
  | { kind: 'focusAgent'; host: string; session: string; paneID: number }
  | { kind: 'nextWaiting' }
  | { kind: 'markAllSeen' }
  | { kind: 'newAgentTab'; ref: SessionRef; command: string }
  | { kind: 'newTabWithLastAgent' }
  /** One of the terminal's own moves in the selected session (M7): a zellij tab or pane. */
  /** `repeat`: the key is held down. */
  | { kind: 'terminalMove'; move: TerminalMove; repeat?: boolean }
  /** An agent tab (M5): a conversation the app draws, in the session's folder. */
  | { kind: 'newConversation'; ref: SessionRef; agent: AgentKind }
  /** Shows one of the session's agent tabs, or its terminal (null). */
  | { kind: 'showAgentTab'; ref: SessionRef; number: number | null }
  | { kind: 'agentSend'; tab: TabRef; text: string }
  | { kind: 'agentInterrupt'; tab: TabRef }
  /** Approve (once) or Deny the question with `key`. */
  | { kind: 'agentAnswer'; tab: TabRef; key: string; approve: boolean }
  /** Start Again on a stuck tab: its host's program for its agent, ended and started afresh. */
  | { kind: 'agentStartAgain'; tab: TabRef }
  | { kind: 'closeAgentTab'; tab: TabRef }
  | { kind: 'addHost'; name: string; kindOf: 'local' | 'ssh'; target: string | null }
  | { kind: 'removeHost'; host: string }
  | { kind: 'moveHost'; from: number; to: number }
  | { kind: 'setFullAccess'; host: string; on: boolean }
  | { kind: 'askInstall'; host: string; agent: string | null }
  | { kind: 'confirmInstall'; yes: boolean }
  /** Installs at once: the zellij panel's button, which says what it does beside it. */
  | { kind: 'install'; host: string; agent: string | null }
  | { kind: 'copySetupPrompt'; host: string } | { kind: 'editSetupPrompt' }
  | { kind: 'fontStep'; by: number } | { kind: 'fontReset' }
  | { kind: 'previewMode'; mode: PreviewMode }
  /** View ▸ Appearance: follow macOS, Day or Night. */
  | { kind: 'appearance'; value: Appearance }
  | { kind: 'sidebar'; hidden?: boolean; width?: number }
  | { kind: 'dismissAlert' }
  | { kind: 'cancelTransfer'; id: string } | { kind: 'dismissTransfer'; id: string }
  /** A finished download's file, in Finder. */
  | { kind: 'revealTransfer'; id: string }
  | { kind: 'palette'; seed: string }
  | { kind: 'sheet'; sheet: 'addHost' | 'openFile' }
  | { kind: 'sheet'; sheet: 'newSession'; host: string | null }
  | { kind: 'closeOverlay' }
  | { kind: 'confirm'; yes: boolean }
  | { kind: 'reconnect'; host: string }
  | { kind: 'file'; action: FileAction; file: FileRef }
  | { kind: 'favourite'; ref: SessionRef; on: boolean; at?: number }
  | { kind: 'moveSession'; host: string; from: number; to: number }
  | { kind: 'moveFavourite'; from: number; to: number }
  /** `fill` turns filling the window on and off; `unfill` (Esc) only off. */
  | { kind: 'viewer'; action: 'toggle' | 'hide' | 'fill' | 'unfill' | 'closeAll' }
  | { kind: 'viewerTab'; id: string; action: 'select' | 'close' | 'keep' | 'reload' | 'edit' }
  | { kind: 'viewerWidth'; width: number }
  /** ⌥⌘→ ⌥⌘←: the tab on screen goes to the next or previous file in its folder. `repeat`: the key is held down. */
  | { kind: 'viewerStep'; delta: 1 | -1; repeat?: boolean }
  /** The name's menu: tab `id` goes to the file `name` of its folder. */
  | { kind: 'viewerSibling'; id: string; name: string }
  | { kind: 'hints'; shown: boolean }
  | { kind: 'markSeen'; host: string; session: string; paneID: number }
  | { kind: 'copySessionPath'; ref: SessionRef }
  | { kind: 'askRemoveHost'; host: string }
  | { kind: 'askFullAccess'; host: string }
  /** A refused session: attach to it in the user's terminal app, copy that command, or try the web client again. */
  | { kind: 'openInTerminal'; ref: SessionRef }
  | { kind: 'copyAttachCommand'; ref: SessionRef }
  | { kind: 'tryAgain'; ref: SessionRef };

/** A file or folder a terminal shows, for Open File. */
export interface ScreenPath { path: string; display: string; line: number | null; isDirectory: boolean }

/** What Add Host's check found. */
export interface HostCheck {
  passed: string[];
  problem: string | null;
  /** A note that doesn't stop it (the same machine as another entry). */
  warning: string | null;
  /** zellij can be installed there, and the sheet offers to. */
  canInstall: boolean;
  /** It was added. */
  added: boolean;
}

/** Questions with answers: the store answers each, without a snapshot. */
export type Query =
  | { kind: 'run'; command: string; argument: string }
  | { kind: 'folders'; host: string; parent: string }
  | { kind: 'newSession'; host: string; folder: string }
  | { kind: 'screenPaths' }
  | { kind: 'openFile'; input: string }
  | { kind: 'checkHost'; kindOf: 'local' | 'ssh'; target: string; name: string; install: boolean; anyway: boolean };

export interface Answers {
  /** A problem, or null when it was done. */
  run: string | null;
  folders: string[];
  newSession: string | null;
  screenPaths: ScreenPath[];
  openFile: string | null;
  checkHost: HostCheck;
}

export type AnswerTo<Q extends Query> = Answers[Q['kind']];
