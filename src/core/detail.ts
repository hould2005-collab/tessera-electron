// What the detail shows for the selection (0.2's Detail and SessionDetail), and the window's
// title. The terminal view is shown only in the `terminal` state, and the conversation's view
// only in `agentTab`; the others are drawn by the window's page in the same place.

import type { AgentTabRow, HostRow, SessionRow, Snapshot } from './api';
import { displayPathForName } from './session-name';

export type DetailState =
  | { kind: 'placeholder'; title: string; detail: string }
  /** "Quitting…" or "Deleting…". */
  | { kind: 'ending'; doing: string }
  /** The host isn't ready and none of its sessions has a terminal yet. */
  | { kind: 'host'; host: HostRow }
  | { kind: 'refused'; host: HostRow; session: SessionRow }
  | { kind: 'terminal'; host: HostRow; name: string }
  /** One of the session's agent tabs (M5): it needs the host, not the session running. */
  | { kind: 'agentTab'; host: HostRow; session: SessionRow; tab: AgentTabRow }
  /** Start (closed) or Resume (exited). */
  | { kind: 'start'; host: HostRow; name: string; path: string; exited: boolean };

export const placeholderTexts = {
  noHosts: { title: 'Add a host to begin', detail: 'A host is this Mac or any ssh host. If it has no zellij, the app can install it.' },
  choose: {
    title: 'Choose a session',
    detail: '⌘K goes to any session, folder or agent by a few letters of its name; ⌃⇥ back to the last one; ⌘N starts one in a new folder; ⌘/ lists every shortcut.',
  },
} as const;

export function detailState(s: Snapshot): DetailState {
  const ref = s.selection;
  const host = ref === null ? undefined : s.hosts.find((h) => h.id === ref.host);
  if (ref === null || host === undefined) {
    return { kind: 'placeholder', ...(s.hosts.length === 0 ? placeholderTexts.noHosts : placeholderTexts.choose) };
  }
  const row = host.sessions.find((r) => r.item.name === ref.name);
  if (row?.ending != null) return { kind: 'ending', doing: row.ending };
  const tab = row?.shownTab == null ? undefined : row.agentTabs.find((t) => t.number === row.shownTab);
  if (row !== undefined && tab !== undefined) return { kind: 'agentTab', host, session: row, tab };
  if (host.state.kind !== 'ready' && !host.sessions.some((r) => r.attached)) return { kind: 'host', host };
  if (row?.refused === true) return { kind: 'refused', host, session: row };
  if (row !== undefined && (row.item.status === 'running' || row.attached)) return { kind: 'terminal', host, name: ref.name };
  return { kind: 'start', host, name: ref.name, path: displayPathForName(ref.name) ?? ref.name, exited: row?.item.status === 'exited' };
}

/** The viewer fills the window: the detail's views (a terminal, a conversation) are hidden under it and keep their keys from it. */
export const viewerFills = (s: Pick<Snapshot, 'viewer'>): boolean => s.viewer.tabs.length > 0 && s.viewer.shown && s.viewer.filling;

/** "~/code/api — server", or "Tessera": the Window menu and Mission Control show it. */
export function windowTitle(s: Snapshot): string {
  const ref = s.selection;
  const host = ref === null ? undefined : s.hosts.find((h) => h.id === ref.host);
  if (ref === null || host === undefined) return 'Tessera';
  return `${displayPathForName(ref.name) ?? ref.name} — ${host.name}`;
}

/** What installing zellij does, for its panel and the confirmations (0.2's ZellijInstallNote). */
export function zellijInstallNote(updating: boolean): string {
  return 'Downloads zellij\'s own build from GitHub (about 35 MB), checks it against the release\'s checksum and puts it in ~/.local/bin/zellij. A host without internet gets it from this Mac over ssh. No sudo; nothing else changes.'
    + (updating ? ' Sessions already running keep the old zellij until they\'re quit.' : '');
}

/** The host panel's words (0.2's HostStatusView and ZellijMissingView). */
export const hostPanelTexts = {
  cantReach: (host: string): string => `Can’t reach ${host}`,
  retrying: 'Retrying automatically.',
  needsZellij: (host: string): string => `${host} needs zellij`,
  noBuild: (system: string): string => `zellij has no ready-made build for ${system === '' ? 'this system' : system}. Install it there by hand, then Retry.`,
} as const;

/** The refused panel's words (0.2's RefusedPanel): `clients` is how many terminals are attached, null until known. */
export const refusedTexts = {
  why: 'This session was started outside Tessera, with web sharing off, so it can\'t be shown here yet.',
  stillOff: 'Sharing is still off. Try again, or turn it on by hand below.',
  how: (clients: number | null): string => (clients === 0
    ? 'Tessera attaches to it for a moment, opens zellij\'s share plugin and presses Space there. Nothing is typed into your panes.'
    : 'Tessera opens zellij\'s share plugin in it for a moment and presses Space there. Nothing is typed into your panes.'),
  openIt: (clients: number | null): string => `Open it in a terminal${clients === 0 ? ' (none is attached now):' : ':'}`,
  config: (host: string): string => `Sessions started elsewhere open here directly if config.kdl on ${host} has web_sharing "on".`,
} as const;
