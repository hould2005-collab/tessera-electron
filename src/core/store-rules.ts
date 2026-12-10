// The app's decisions about sessions, the sidebar, getting around, agents and the setup prompt:
// 0.2's AppModel without its state. The store (src/app/store.ts) holds the state and calls these.

import { agentTitle, launchable, type AgentPane } from './agents';
import { finderCompare } from './folder-completion';
import { sessionStatus } from './holder';
import { agentForNewTab, type ToolState } from './host-setup';
import { appendingPathComponent, standardizingPath } from './ns-path';
import type { ListedSession } from './parsing';
import type { RememberedFolder } from './state-file';
import { abbreviate, displayPathForName, expand, nameForDisplayPath } from './session-name';
import { fontSizes } from './terminal-look';
import { hasPrefix, indexOfCharacter, lowercased, trimWhitespace, trimWhitespaceAndNewlines } from './text';
import { pathToken } from './viewer';

/** A session row: the host id and the session's name. */
export interface SessionRef { host: string; name: string }

export const refKey = (r: SessionRef): string => `${r.host}\t${r.name}`;
/** Back from `refKey`: host ids have no tab in them. */
export function refFromKey(k: string): SessionRef {
  const tab = k.indexOf('\t');
  return { host: k.slice(0, tab), name: k.slice(tab + 1) };
}
export const sameRef = (a: SessionRef | null, b: SessionRef | null): boolean =>
  a === b || (a !== null && b !== null && a.host === b.host && a.name === b.name);

export type SessionStatus = 'running' | 'exited' | 'closed';

/** A sidebar row: a remembered folder, a live session, or both. */
export interface SessionItem {
  name: string;
  /** The folder it stands for ("~/x"), null for a session not named after one. */
  displayPath: string | null;
  status: SessionStatus;
  lastOpened: number | null;
  /** Kept by a server of a protocol the app doesn't speak (`ListedSession.startedBy`): it can be ended, not opened. */
  startedBy?: 'older' | 'newer';
}

/** The sidebar rows of a host: its remembered folders merged with its live sessions. */
export function sessionItems(folders: readonly RememberedFolder[], live: readonly { name: string; exited: boolean; startedBy?: 'older' | 'newer' }[]): SessionItem[] {
  const byName = new Map<string, SessionItem>();
  for (const f of folders) {
    const name = nameForDisplayPath(f.path);
    byName.set(name, { name, displayPath: f.path, status: 'closed', lastOpened: f.lastOpened });
  }
  for (const s of live) {
    const item = byName.get(s.name) ?? { name: s.name, displayPath: displayPathForName(s.name), status: 'closed', lastOpened: null };
    byName.set(s.name, { ...item, status: s.exited ? 'exited' : 'running', ...(s.startedBy === undefined ? {} : { startedBy: s.startedBy }) });
  }
  return [...byName.values()].sort((a, b) => {
    if (a.displayPath !== null && b.displayPath !== null) return pathOrder(a.displayPath, b.displayPath);
    if (a.displayPath !== null) return -1;
    if (b.displayPath !== null) return 1;
    return finderCompare(a.name, b.name);
  });
}

/** "~" and paths under it first, then absolute paths; as Finder sorts within. */
export function pathOrder(a: string, b: string): number {
  const ra = hasPrefix(a, '~') ? 0 : 1;
  const rb = hasPrefix(b, '~') ? 0 : 1;
  return ra - rb || finderCompare(a, b);
}

// Remembered folders

/** A folder remembered (or opened again). null when nothing changes. */
export function remember(list: readonly RememberedFolder[], path: string, opened: boolean, now: number): RememberedFolder[] | null {
  const i = list.findIndex((f) => f.path === path);
  if (i < 0) return [...list, { path, lastOpened: opened ? now : null }];
  if (!opened) return null;
  return list.map((f, j) => (j === i ? { ...f, lastOpened: now } : f));
}

export const forget = (list: readonly RememberedFolder[], path: string): RememberedFolder[] => list.filter((f) => f.path !== path);

// Getting around

/** RecentSessions in the settings: "HOST-UUID\tname", most recent first. */
export function parseRecent(lines: readonly unknown[]): SessionRef[] {
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  return lines.flatMap((line) => {
    if (typeof line !== 'string') return [];
    const tab = line.indexOf('\t');
    if (tab < 0) return [];
    const id = line.slice(0, tab);
    return uuid.test(id) ? [{ host: id.toUpperCase(), name: line.slice(tab + 1) }] : [];
  });
}

export const recentLines = (recent: readonly SessionRef[]): string[] => recent.slice(0, 20).map(refKey);

/**
 * At launch the session last looked at is shown again once its host lists its sessions,
 * unless something else was chosen first. `pending` goes false once that is decided.
 * `complete`: every holder of the host that listed has (`Host.listComplete`). Until then the
 * session may be one of a holder still to list, so nothing is decided.
 */
export function restoreOnListed(o: { pending: boolean; selected: boolean; last: SessionRef | undefined; lastHostKnown: boolean; listed: string; complete: boolean; exists: boolean }): { pending: boolean; select: SessionRef | null } {
  if (!o.pending || o.selected || o.last === undefined) return { pending: o.pending, select: null };
  if (!o.lastHostKnown) return { pending: false, select: null };
  if (o.last.host !== o.listed || !o.complete) return { pending: true, select: null };
  return { pending: false, select: o.exists ? o.last : null };
}

/**
 * zellij switched a terminal to another session: from inside it (`moved`), or its picker asked
 * for one. `show`: select the new one. `keep`: it isn't the one on screen, so it stays connected
 * under its new name without jumping to it.
 */
export function followSwitch(moved: boolean, oldIsSelected: boolean): 'show' | 'keep' {
  return moved && !oldIsSelected ? 'keep' : 'show';
}

/**
 * A host's pages are about to load again, from a new tunnel, cookie or web server: the open
 * sessions that no longer run lose their views first. Loaded again, zellij would start them.
 */
export function endedViews(open: Iterable<string>, status: (name: string) => 'running' | 'exited' | 'closed'): string[] {
  return [...open].filter((n) => status(n) !== 'running');
}

/**
 * A host's complete list against the last one: the zellij sessions that ran then and are listed
 * as ended now (`ended`), whose views go, as a zellij page can stay painted after its last tab
 * closes, without reloading; and, for the next list, the ones running now and those of the last
 * that are missing from this one (`running`), so a list zellij failed to make forgets nothing.
 * - Only a change counts: a page Resume opens attaches to a session still listed as ended, and
 *   is left to attach.
 * - Only one listed as ended: a name not listed at all may be a list zellij failed to make (its
 *   script ends with 0, and an error reads as no sessions) or a session renamed in zellij, whose
 *   page shows it under its new name. A session that is gone ends its page the old way, when
 *   the page loads again and the host says it isn't there (`mayReload`).
 */
export function zellijEnded(before: readonly string[], live: readonly ListedSession[]): { ended: string[]; running: string[] } {
  return {
    ended: before.filter((n) => sessionStatus(live, n) === 'exited'),
    running: [
      ...live.filter((s) => s.holder === 'zellij' && !s.exited).map((s) => s.name),
      ...before.filter((n) => sessionStatus(live, n) === 'closed'),
    ],
  };
}

/** ⌃↓ / ⌃↑ through the rows, round the ends. null when there are none. */
export function neighbour(count: number, selected: number | null, delta: number): number | null {
  if (count === 0) return null;
  const i = selected ?? (delta > 0 ? -1 : count);
  return (((i + delta) % count) + count) % count;
}

/** ⌘1…⌘9. */
export const rowAt = (count: number, index: number): number | null => (index >= 0 && index < count ? index : null);

/** The host the Host menu acts on: the selected session's (even when it is gone), or the only one. */
export function menuHost<H extends { id: string }>(hosts: readonly H[], selectedHost: string | null): H | null {
  if (selectedHost !== null) return hosts.find((h) => h.id === selectedHost) ?? null;
  return hosts.length === 1 ? (hosts[0] ?? null) : null;
}

/**
 * The host a palette argument names ("server:~/x", any case), else the selected session's,
 * else the first one connected; with the rest of the argument and the "server:" part.
 */
export function hostAndPath<H extends { name: string }>(arg: string, hosts: readonly H[], fallback: H | null): { host: H | null; path: string; prefix: string } {
  const colon = indexOfCharacter(arg, ':');
  if (colon >= 0) {
    const name = lowercased(arg.slice(0, colon));
    const h = hosts.find((x) => lowercased(x.name) === name);
    if (h !== undefined) return { host: h, path: arg.slice(colon + 1), prefix: arg.slice(0, colon + 1) };
  }
  return { host: fallback, path: arg, prefix: '' };
}

/**
 * A file to open in the viewer: "~/x", "/x", or relative to the absolute folder `base` (else
 * home), with an optional ":line".
 */
export function fileToOpen(input: string, home: string, base: string | null): { path: string; line: number | null } | { problem: string } {
  const t = pathToken(trimWhitespace(input));
  if (t.path === '') return { problem: 'Which file?' };
  let full = t.path;
  if (full === '~' || hasPrefix(full, '~/')) full = expand(full, home);
  else if (!hasPrefix(full, '/')) full = appendingPathComponent(base ?? home, full);
  return { path: standardizingPath(full), line: t.line };
}

export const notOnHost = (path: string, home: string, hostName: string): string => `${abbreviate(path, home)} isn't on ${hostName}.`;

/** The folder of the selected session, when it is on this host: where relative paths start. */
export function openFileBase(selected: SessionRef | null, host: string, home: string): string | null {
  if (selected?.host !== host) return null;
  const path = displayPathForName(selected.name);
  return path === null ? null : expand(path, home);
}

// Sessions

/** The folder to start a session in: only a closed one named after a folder is started. */
export const startFolder = (status: SessionStatus, name: string): string | null => (status === 'closed' ? displayPathForName(name) : null);

/** What the sidebar says while a session ends. Its terminal stays away meanwhile: zellij's page would start it again. */
export const ending = { quit: 'Quitting…', delete: 'Deleting…' } as const;

export const unknownHost = 'Unknown host.';
/** A session that has no row any more (deleted, forgotten, or ended outside the app). */
export const noSuchSession = (name: string): string => `There’s no session ${displayPathForName(name) ?? name} any more.`;

// Agents

/**
 * Going to an agent, in order. The tab is marked about to be shown before the selection
 * changes: until zellij has switched, the terminal still shows the tab it showed last, and an
 * agent there would count as looked at ("⌘J cleared two", 0.2). A session that turned the web
 * client away is someone's terminal: its tabs are left be.
 */
export function focusSteps(refused: boolean, tab = false): ('willShow' | 'open' | 'showTab' | 'markSeen' | 'focus')[] {
  // An agent tab is the app's own: nothing to ask of zellij, and no terminal needed.
  if (tab) return ['showTab', 'markSeen'];
  return refused ? ['open', 'markSeen'] : ['willShow', 'open', 'markSeen', 'focus'];
}

/** From a notification: the agent may have moved on, so it is looked up again. null: open the session. */
export const agentToJump = (agents: readonly AgentPane[] | undefined, paneID: number): AgentPane | null =>
  agents?.find((a) => a.paneID === paneID) ?? null;

/**
 * The agent ⌘T starts in the selected session: the one last started if its host has it, else one
 * the host has. null when it has none. With nothing selected, the last one.
 */
export function tabAgent(last: string, tools: Readonly<Record<string, ToolState>> | null): string | null {
  return tools === null ? last : agentForNewTab(last, tools);
}

export const noAgent = (hostName: string | null): string =>
  `No agent is installed on ${hostName ?? 'this host'}. Host ▸ Install Agent installs one.`;

/** Why `command` can't start on a host, from what its shell found. */
export function agentProblem(command: string, hostName: string, tool: ToolState | undefined): string | null {
  const title = launchable.find((l) => l.command === command)?.title ?? agentTitle(command);
  switch (tool?.kind) {
    case 'missing': return `${title} isn't installed on ${hostName}. Host ▸ Install Agent installs it.`;
    case 'offPath': return `${title} is installed on ${hostName}, but its shell doesn't find it (not on PATH).`;
    default: return null;
  }
}

// Settings

/** What a missing setting reads as (the keys are settings-file.ts's). */
export const settingsDefaults = {
  SidebarHidden: false,
  SidebarWidth: 260,
  TerminalFontDelta: 0,
  HoverPreviewMode: 'automatic',
  LastAgent: 'claude',
  RecentSessions: [] as string[],
} as const;

export const sidebarWidths = { min: 200, max: 420 } as const;

/** px added to the terminals' usual 13 px, within the sizes the terminal takes. */
export const fontDeltas = { min: fontSizes.min - 13, max: fontSizes.max - 13 } as const;

export const clamp = (n: number, r: { min: number; max: number }): number => Math.min(Math.max(n, r.min), r.max);

// The shell setup prompt

/** Put at the top of "Setup Prompt.md" when Edit Shell Setup Prompt makes it. */
export const setupPromptNote = `<!-- Tessera's shell setup prompt, used by Host ▸ Copy Shell Setup Prompt.
     Filled in per host: {{HOST}} {{SYSTEM}} {{ZSH}} {{P10K}} {{CONFIG}} {{REACH}} {{SSH}}.
     This note isn't copied. Delete the file to go back to the built-in prompt. -->

`;

export const setupPromptFile = (template: string): string => `${setupPromptNote}${template}\n`;

/** The template in the user's file: without the note at its top. */
export function setupTemplate(file: string): string {
  if (!hasPrefix(file, '<!--')) return file;
  const end = file.indexOf('-->');
  return end < 0 ? file : trimWhitespaceAndNewlines(file.slice(end + 3));
}

/** Said once the prompt is on the clipboard. The agent runs on this Mac. */
export function setupPromptCopied(hostName: string, isLocal: boolean, hasLocalHost: boolean): string {
  const start = hasLocalHost ? " (a This Mac session's Session ▸ New Agent Tab starts one)" : ', in any terminal here';
  return isLocal
    ? `The shell setup prompt for this Mac is on the clipboard. Paste it into Claude Code, Codex or Antigravity running on this Mac${start}.`
    : `The shell setup prompt for ${hostName} is on the clipboard. Paste it into Claude Code, Codex or Antigravity running on this Mac${start}. It sets up ${hostName} over ssh and changes nothing on this Mac.`;
}
