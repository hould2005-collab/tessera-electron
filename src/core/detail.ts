// What the detail shows for the selection (0.2's Detail and SessionDetail), and the window's
// title. The terminal view is shown only in the `terminal` state; the others are drawn by the
// window's page in the same place.

import type { HostRow, SessionRow, Snapshot } from './api';
import { displayPathForName } from './session-name';

export type DetailState =
  | { kind: 'placeholder'; title: string; detail: string }
  /** "Quitting…" or "Deleting…". */
  | { kind: 'ending'; doing: string }
  /** The host isn't ready and none of its sessions has a terminal yet. */
  | { kind: 'host'; host: HostRow }
  | { kind: 'refused'; host: HostRow; session: SessionRow }
  | { kind: 'terminal'; host: HostRow; name: string }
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
  if (host.state.kind !== 'ready' && !host.sessions.some((r) => r.attached)) return { kind: 'host', host };
  if (row?.refused === true) return { kind: 'refused', host, session: row };
  if (row !== undefined && (row.item.status === 'running' || row.attached)) return { kind: 'terminal', host, name: ref.name };
  return { kind: 'start', host, name: ref.name, path: displayPathForName(ref.name) ?? ref.name, exited: row?.item.status === 'exited' };
}

/** "~/code/api — server", or "Tessera": the Window menu and Mission Control show it. */
export function windowTitle(s: Snapshot): string {
  const ref = s.selection;
  const host = ref === null ? undefined : s.hosts.find((h) => h.id === ref.host);
  if (ref === null || host === undefined) return 'Tessera';
  return `${displayPathForName(ref.name) ?? ref.name} — ${host.name}`;
}
