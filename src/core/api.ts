// The contract between the store and what shows it (M3's renderer, and the store's tests): the
// store sends snapshots, and is sent intents. Plain data only, so it crosses IPC as it is.

import type { AgentState } from './agents';
import type { HostState } from './connection';
import type { ToolState } from './host-setup';
import type { PreviewMode } from './path-preview';
import type { SessionItem, SessionRef } from './store-rules';
import type { TransferItem } from './transfer-list';

export interface AgentRow {
  paneID: number;
  tabID: number;
  /** "claude", "codex", … */
  agent: string;
  /** "Claude", "Codex", … */
  title: string;
  label: string;
  /** As attention shows it: a finish only until looked at. */
  state: AgentState;
  message: string;
  /** Since when it has been in that state (ms), when known. */
  since: number | null;
  waiting: boolean;
}

export interface SessionRow {
  ref: SessionRef;
  item: SessionItem;
  agents: AgentRow[];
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
}

export interface HostRow {
  id: string;
  name: string;
  kind: 'local' | 'ssh';
  state: HostState;
  fullAccess: boolean;
  /** What is being installed ("zellij", "claude"), or null. */
  installing: string | null;
  zellijProblem: string | null;
  canInstallZellij: boolean;
  zellijOutdated: boolean;
  tools: Readonly<Record<string, ToolState>>;
  sessions: SessionRow[];
}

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
  settings: { sidebarHidden: boolean; sidebarWidth: number; fontDelta: number; previewMode: PreviewMode };
  /** What ⌘T starts in the selected session, or null when its host has no agent. */
  tabAgent: string | null;
}

export type Intent =
  | { kind: 'select'; ref: SessionRef | null }
  | { kind: 'open'; ref: SessionRef }
  | { kind: 'back' } | { kind: 'forward' } | { kind: 'lastSession' }
  | { kind: 'neighbour'; delta: number }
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
  | { kind: 'addHost'; name: string; kindOf: 'local' | 'ssh'; target: string | null }
  | { kind: 'removeHost'; host: string }
  | { kind: 'moveHost'; from: number; to: number }
  | { kind: 'setFullAccess'; host: string; on: boolean }
  | { kind: 'askInstall'; host: string; agent: string | null }
  | { kind: 'confirmInstall'; yes: boolean }
  | { kind: 'copySetupPrompt'; host: string } | { kind: 'editSetupPrompt' }
  | { kind: 'fontStep'; by: number } | { kind: 'fontReset' }
  | { kind: 'previewMode'; mode: PreviewMode }
  | { kind: 'sidebar'; hidden?: boolean; width?: number }
  | { kind: 'dismissAlert' }
  | { kind: 'cancelTransfer'; id: string } | { kind: 'dismissTransfer'; id: string };
