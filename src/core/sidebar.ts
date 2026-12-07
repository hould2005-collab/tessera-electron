// What the sidebar shows (0.2's SidebarText, ElapsedText and the rows' words) and its order:
// favourites first, then each host's sessions in the order the person dragged them, then the
// ones never placed, in 0.2's order. ⌘1–9, ⌘↑↓, the palette and `tessera` follow this order.

import { startedByOther } from './hold-window';
import { isTabPane } from './agent-tabs';
import { agentTitle, type AgentState } from './agents';
import type { AgentRow, Intent, SessionRow, Snapshot } from './api';
import { expand } from './session-name';
import { parseRecent, refKey, sameRef, type SessionItem, type SessionRef, type SessionStatus } from './store-rules';

/** The agents listed under a session: its panes while it runs, its agent tabs always (a tab needs the host, not zellij). */
export const sessionAgents = (row: Pick<SessionRow, 'item' | 'agents'>): AgentRow[] =>
  row.item.status === 'running' ? row.agents : row.agents.filter((a) => isTabPane(a.paneID));

/**
 * ⌘] ⌘[: the line under a session after (or before) the one on screen, round from the end; the
 * first (or last) when none is on screen. Agents split in one tab are all on screen: the one
 * last stepped to (`last`) counts as the one there, so a step goes on past it. null when there
 * is no other line to go to.
 */
export function agentStep(lines: readonly Pick<AgentRow, 'paneID' | 'shown'>[], delta: 1 | -1, last: number | null): number | null {
  const n = lines.length;
  if (n === 0) return null;
  const shown = lines.flatMap((a, i) => (a.shown ? [i] : []));
  const at = shown.find((i) => lines[i]?.paneID === last) ?? shown[0];
  if (at === undefined) return lines[delta > 0 ? 0 : n - 1]?.paneID ?? null;
  const to = (at + delta + n) % n;
  return to === at ? null : lines[to]?.paneID ?? null;
}

/** A click on a session's row: the selected one, showing an agent tab, goes back to its terminal. */
export function sessionClick(row: Pick<SessionRow, 'ref' | 'shownTab'>, selected: boolean): Intent {
  return selected && row.shownTab !== null ? { kind: 'showAgentTab', ref: row.ref, number: null } : { kind: 'select', ref: row.ref };
}

/** "life-ops" for "~/code/life-ops"; "~" and "/" as they are. */
export function leaf(path: string): string {
  if (path === '~' || path === '/') return path;
  const slash = path.lastIndexOf('/');
  if (slash < 0 || slash === path.length - 1) return path;
  return path.slice(slash + 1);
}

/** "~/code/" for "~/code/life-ops". */
export function parent(path: string): string | null {
  if (path === '~' || path === '/') return null;
  const slash = path.lastIndexOf('/');
  return slash < 0 ? null : path.slice(0, slash + 1);
}

/** A row's title: its folder, else the session's name. */
export const title = (item: Pick<SessionItem, 'name' | 'displayPath'>): string => item.displayPath ?? item.name;

/** "now", "4m", "2h", "3d". */
export function elapsed(ms: number): string {
  const s = Math.max(0, ms / 1000);
  if (s < 60) return 'now';
  if (s < 3600) return `${String(Math.floor(s / 60))}m`;
  if (s < 86400) return `${String(Math.floor(s / 3600))}h`;
  return `${String(Math.floor(s / 86400))}d`;
}

export const stateLabel: Readonly<Record<AgentState, string>> = {
  needsYou: 'needs you', failed: 'failed', done: 'done', working: 'working', idle: 'idle',
};

export const statusLabel: Readonly<Record<SessionStatus, string>> = {
  running: 'Running', exited: 'Ended; resume to bring it back', closed: 'Not running',
};

/** A session kept by a server the app doesn't speak to: its tag in the row, and the row's help. */
export const startedByTag = (s: 'older' | 'newer'): string => `${s} Tessera`;
export const startedByHelp = (s: 'older' | 'newer'): string => `${startedByOther(s)}: it can be ended, not opened here`;

/** The leaves two rows of a host share, which then show their parent folder too. */
export function sharedLeaves(items: readonly Pick<SessionItem, 'name' | 'displayPath'>[]): Set<string> {
  const seen = new Set<string>(), twice = new Set<string>();
  for (const it of items) {
    const l = leaf(title(it));
    if (seen.has(l)) twice.add(l); else seen.add(l);
  }
  return twice;
}

/**
 * What an agent's line under its session calls it. A conversation goes by its agent alone
 * ("Codex · Fix it"), after a chat mark that says it isn't the agent's own pane, so its
 * title has the room; its tooltip and Waiting on you keep the full words ("Codex conversation").
 */
export const lineName = (a: Pick<AgentRow, 'paneID' | 'agent' | 'title'>): string => (isTabPane(a.paneID) ? agentTitle(a.agent) : a.title);

const withLabel = (name: string, label: string): string => `${name}${label === '' ? '' : ` · ${label}`}`;

/**
 * A line's name for assistive tools: its words as shown, then "conversation" for a tab, so it
 * starts with what is on screen and says what the mark says.
 */
export const lineLabel = (a: Pick<AgentRow, 'paneID' | 'agent' | 'title' | 'label'>): string =>
  `${withLabel(lineName(a), a.label)}${isTabPane(a.paneID) ? ', conversation' : ''}`;

/** A line's tooltip: a conversation's full name and title first, as its line shortens them. */
export function lineHelp(a: Pick<AgentRow, 'paneID' | 'title' | 'label' | 'topic' | 'message' | 'tabName'>): string {
  const name = isTabPane(a.paneID) ? withLabel(a.title, a.label) : null;
  // A tab has no zellij tab (its `tabName` is empty).
  return [name, a.topic, a.message === '' ? null : a.message, a.tabName === '' ? null : `tab “${a.tabName}”`]
    .filter((x): x is string => x !== null).join('\n');
}

/** "Codex needs you", "Claude finished", for Waiting on you. */
export function inboxHeadline(agentTitle: string, state: AgentState): string {
  if (state === 'needsYou') return `${agentTitle} needs you`;
  if (state === 'failed') return `${agentTitle} failed`;
  return `${agentTitle} finished`;
}

/** "Fix sidebar rows · life-ops · server". */
export function inboxPlace(topic: string | null, session: string, sessionPath: string | null, hostName: string): string {
  return [topic, leaf(sessionPath ?? session), hostName].filter((x): x is string => x !== null).join(' · ');
}

/** A session's folder for Copy Path: expanded, or with "~" while the host's home isn't known. */
export const pathToCopy = (displayPath: string, home: string): string => (home === '' ? displayPath : expand(displayPath, home));

// MARK: The order

/** What the order is worked out from: each host's rows, in 0.2's order. */
export interface HostItems { id: string; items: readonly SessionItem[] }

/**
 * A host's rows in the order set by dragging (`order`, refs of every host), the ones never
 * placed after them in the order they came.
 */
export function ordered(host: string, items: readonly SessionItem[], order: readonly SessionRef[]): SessionItem[] {
  const place = new Map<string, number>();
  for (const r of order) if (r.host === host && !place.has(r.name)) place.set(r.name, place.size);
  const placed = items.filter((it) => place.has(it.name)).sort((a, b) => (place.get(a.name) ?? 0) - (place.get(b.name) ?? 0));
  return [...placed, ...items.filter((it) => !place.has(it.name))];
}

/** The favourites that have a row now, in their order. */
export function shownFavourites(favourites: readonly SessionRef[], hosts: readonly HostItems[]): SessionRef[] {
  const exists = new Set(hosts.flatMap((h) => h.items.map((it) => refKey({ host: h.id, name: it.name }))));
  return favourites.filter((f) => exists.has(refKey(f)));
}

/**
 * Every row in the sidebar's order: favourites, then each host's others. `hosts` already in
 * their own order (`ordered`).
 */
export function sidebarRefs(favourites: readonly SessionRef[], hosts: readonly HostItems[]): SessionRef[] {
  const favs = shownFavourites(favourites, hosts);
  const isFav = new Set(favs.map(refKey));
  return [...favs, ...hosts.flatMap((h) => h.items.map((it) => ({ host: h.id, name: it.name })).filter((r) => !isFav.has(refKey(r))))];
}

/** `list` with the element at `from` moved to `to` (its index once moved). */
export function moved<T>(list: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= list.length) return [...list];
  const out = [...list];
  const [x] = out.splice(from, 1);
  if (x === undefined) return [...list];
  out.splice(Math.max(0, Math.min(to, out.length)), 0, x);
  return out;
}

/**
 * The order after a host's row was dragged from `from` to `to` among `names`, the rows as the
 * sidebar shows them (favourites left out). Every row of that host is placed from then on, so
 * sessions started later go after them.
 */
export function moveSession(order: readonly SessionRef[], host: string, names: readonly string[], from: number, to: number): SessionRef[] {
  const placed = moved(names, from, to).map((name) => ({ host, name }));
  const others = order.filter((r) => r.host !== host);
  // The host's rows not shown now (a favourite, a host offline) keep their place after these.
  const shown = new Set(names);
  const hidden = order.filter((r) => r.host === host && !shown.has(r.name));
  return [...others, ...placed, ...hidden];
}

/**
 * The favourites after the shown one at `from` was dragged to `to` among those shown. The ones
 * not shown (their host offline, their folder gone) keep their places.
 */
export function moveFavourite(favourites: readonly SessionRef[], shown: readonly SessionRef[], from: number, to: number): SessionRef[] {
  const order = moved(shown, from, to);
  const isShown = new Set(shown.map(refKey));
  let i = 0;
  return favourites.map((f) => (isShown.has(refKey(f)) ? order[i++] ?? f : f));
}

/** Adds `ref` to the favourites at `at` (the end without one); moves it there if it is one. */
export function addFavourite(favourites: readonly SessionRef[], ref: SessionRef, at: number | null = null): SessionRef[] {
  const rest = favourites.filter((f) => !sameRef(f, ref));
  const i = at === null ? rest.length : Math.max(0, Math.min(at, rest.length));
  return [...rest.slice(0, i), ref, ...rest.slice(i)];
}

export const removeFavourite = (favourites: readonly SessionRef[], ref: SessionRef): SessionRef[] =>
  favourites.filter((f) => !sameRef(f, ref));

export const isFavourite = (favourites: readonly SessionRef[], ref: SessionRef): boolean => favourites.some((f) => sameRef(f, ref));

/** Without the rows of a removed host. */
export const withoutHost = (list: readonly SessionRef[], host: string): SessionRef[] => list.filter((r) => r.host !== host);

/** Without a deleted session, or a forgotten folder's row. */
export const withoutRef = (list: readonly SessionRef[], ref: SessionRef): SessionRef[] => list.filter((r) => !sameRef(r, ref));

/** Most refs the settings keep in a list: more than any sidebar has. */
export const refListLimit = 500;

/** The settings' form: "host-uuid\tname" lines, as RecentSessions. */
export const refLines = (list: readonly SessionRef[]): string[] => list.slice(0, refListLimit).map(refKey);

export function parseRefLines(lines: unknown): SessionRef[] {
  if (!Array.isArray(lines)) return [];
  const seen = new Set<string>();
  return parseRecent(lines).filter((r) => {
    const k = refKey(r);
    if (r.name === '' || seen.has(k)) return false;
    seen.add(k);
    return true;
  }).slice(0, refListLimit);
}

/** A snapshot's rows in the sidebar's order (the store's `allRefs`): ⌘1–9's hints go by it. */
export function snapshotOrder(s: Pick<Snapshot, 'favourites' | 'hosts'>): SessionRef[] {
  return [...s.favourites, ...s.hosts.flatMap((h) => h.sessions.filter((r) => !r.favourite).map((r) => r.ref))];
}

// MARK: Dragging

/** What is being dragged in the sidebar: a session's row, or a host by its header. */
export type Dragged = { kind: 'session'; ref: SessionRef } | { kind: 'host'; host: string };

/**
 * Where it would land: before the row at `index` of Favourites or of a host's list (as shown,
 * the dragged row among them), or before the host at `index`.
 */
export type DropPlace = { kind: 'favourites'; index: number } | { kind: 'host'; host: string; index: number } | { kind: 'hosts'; index: number };

/** The place among rows whose middles are at `mids`, top to bottom, that a pointer at `y` is before. */
export function insertionIndex(mids: readonly number[], y: number): number {
  const i = mids.findIndex((m) => y < m);
  return i < 0 ? mids.length : i;
}

/** Its index once moved, for the element at `from` put before the one at `before`. */
const landing = (from: number, before: number): number => (from < before ? before - 1 : before);

/**
 * What a drop does, as intents: none where it can't go (a session onto another host, a host
 * among sessions) or when it lands where it was.
 * - In Favourites: a favourite moves among them; another session becomes one, there.
 * - In its host's list: the row moves; a favourite leaves Favourites and goes there.
 * - A host among the hosts.
 */
export function dropIntents(d: Dragged, place: DropPlace, s: Pick<Snapshot, 'favourites' | 'hosts'>): Intent[] {
  if (d.kind === 'host') {
    const from = s.hosts.findIndex((h) => h.id === d.host);
    if (place.kind !== 'hosts' || from < 0) return [];
    const to = landing(from, place.index);
    return to === from ? [] : [{ kind: 'moveHost', from, to }];
  }
  if (place.kind === 'hosts') return [];
  if (place.kind === 'favourites') {
    const from = s.favourites.findIndex((f) => sameRef(f, d.ref));
    if (from < 0) return [{ kind: 'favourite', ref: d.ref, on: true, at: place.index }];
    const to = landing(from, place.index);
    return to === from ? [] : [{ kind: 'moveFavourite', from, to }];
  }
  const h = s.hosts.find((x) => x.id === place.host);
  if (place.host !== d.ref.host || h === undefined) return [];
  const shown = h.sessions.filter((r) => !r.favourite).map((r) => r.ref.name);
  const from = shown.indexOf(d.ref.name);
  if (from >= 0) {
    const to = landing(from, place.index);
    return to === from ? [] : [{ kind: 'moveSession', host: h.id, from, to }];
  }
  // A favourite: once it leaves Favourites the host's list has it at `was`, and the rows the
  // place counted are the others.
  const names = h.sessions.filter((r) => !r.favourite || sameRef(r.ref, d.ref)).map((r) => r.ref.name);
  const was = names.indexOf(d.ref.name);
  if (was < 0) return [];
  const off: Intent = { kind: 'favourite', ref: d.ref, on: false };
  return was === place.index ? [off] : [off, { kind: 'moveSession', host: h.id, from: was, to: place.index }];
}
