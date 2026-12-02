// The sheets' decisions: 0.2's Sheets.swift (Add Host, New Session) and the Open File sheet in
// ViewerViews.swift, without their views.

import type { ScreenPath, Snapshot } from './api';
import { via } from './cli';
import { summary, transportFailed, type CommandResult } from './command-result';
import { isReady } from './connection';
import * as F from './folder-completion';
import { zellijTarget } from './host-setup';
import { probe } from './host-scripts';
import { keyValues, version } from './parsing';
import type { PathHit } from './paths-on-screen';
import { abbreviate, displayPathForName } from './session-name';
import { explainSSHFailure, zellijProblem } from './ssh';
import { graphemes, hasPrefix, lowercased, trimWhitespace } from './text';

/**
 * A key that reached a sheet's page while nothing there had the focus (as the view is shown and
 * given the keys, the field loses its focus for a moment): text is the field's. Not a shortcut,
 * which may be for text selected on the sheet (⌘C), nor Return, Tab or Esc, which would act on
 * the sheet from a field the person never put them in.
 */
export function strayKeyForField(k: { key: string; meta: boolean; ctrl: boolean; alt: boolean; composing: boolean }): boolean {
  return !k.meta && !k.ctrl && !k.alt && !k.composing && graphemes(k.key).length === 1;
}

// MARK: Add Host

export type HostKind = 'local' | 'ssh';

export const addHostNote = (kind: HostKind): string => (kind === 'ssh'
  ? 'Signs in with your ssh keys or agent, using your ~/.ssh/config. If the host has no zellij, the app can install it.'
  : 'Uses the zellij installed on this Mac, or installs one.');

export const destinationPlaceholder = 'alias from ~/.ssh/config, or user@host';

/** The name a host gets when none is typed. */
export function defaultHostName(kind: HostKind, target: string): string {
  const t = trimWhitespace(target);
  return kind === 'local' ? 'This Mac' : t === '' ? 'server' : t;
}

export const hostName = (typed: string, kind: HostKind, target: string): string =>
  (trimWhitespace(typed) === '' ? defaultHostName(kind, target) : trimWhitespace(typed));

/** Why the entry is refused before anything runs, or null. */
export function addHostRefusal(kind: HostKind, target: string, hosts: readonly { kind: HostKind; target: string | null }[]): string | null {
  const t = trimWhitespace(target);
  if (kind === 'local') return hosts.some((h) => h.kind === 'local') ? 'This Mac is already added.' : null;
  if (t === '') return 'Enter a destination, such as server or user@host.';
  if (hasPrefix(t, '-') || /\s/u.test(t)) return 'Enter just the destination, such as server or user@host.';
  if (hosts.some((h) => h.target === t)) return `${t} is already added.`;
  return null;
}

/** The probe, and the host's name for itself, which tells two entries for one machine apart. */
export const addHostProbe = `${probe}\nprintf 'hostname=%s\\n' "$(uname -n 2>/dev/null)"\n`;

/** What an existing host says of itself, for the same comparison. */
export const hostnameScript = 'uname -n 2>/dev/null';

export interface ProbeReport {
  passed: string[];
  problem: string | null;
  /** The problem is zellij, and zellij has a build for this system. */
  canInstall: boolean;
  /** `uname -sm`, for the install. */
  system: string;
  home: string | null;
  hostname: string | null;
}

/** What the check of a new entry found. */
export function addHostReport(kind: HostKind, target: string, r: CommandResult): ProbeReport {
  const t = trimWhitespace(target);
  const out: ProbeReport = { passed: [], problem: null, canInstall: false, system: '', home: null, hostname: null };
  if (kind === 'ssh' && transportFailed(r)) {
    out.problem = r.timedOut ? `${t} didn't answer in time.` : explainSSHFailure(r.stderr, t);
    return out;
  }
  const kv = keyValues(r.stdout);
  const place = kind === 'local' ? 'this Mac' : t;
  const home = kv.home;
  if (home === undefined || home === '') {
    out.problem = `Could not run commands on ${place}: ${summary(r)}`;
    return out;
  }
  out.home = home;
  out.hostname = trimWhitespace(kv.hostname ?? '') || null;
  out.system = kv.system ?? '';
  out.passed.push(kind === 'local' ? 'This Mac is ready' : `Connected to ${t} (${out.system === '' ? 'unknown system' : out.system})`);
  const missing = zellijProblem(kv, place);
  if (missing !== null) {
    out.canInstall = zellijTarget(out.system) !== null;
    out.problem = out.canInstall ? missing
      : `${missing} zellij has no ready-made build for ${out.system === '' ? 'this system' : out.system}, so install it there by hand.`;
    return out;
  }
  const v = version(kv.version ?? '') ?? [0, 0, 0];
  out.passed.push(`Found zellij ${v.join('.')} at ${abbreviate(kv.zellij ?? '', home)}`);
  const zsh = kv.zsh ?? '';
  if (zsh !== '') out.passed.push(`Sessions will run zsh (${abbreviate(zsh, home)})`);
  return out;
}

/**
 * An entry whose home and hostname match one already added is likely the same machine. A
 * program there can then use both entries' sockets, so it has the access of either.
 */
export function sameMachine(home: string, hostname: string | null, others: readonly { name: string; home: string; hostname: string | null }[]): string | null {
  if (hostname === null) return null;
  const other = others.find((o) => o.home === home && o.hostname !== null && lowercased(o.hostname) === lowercased(hostname));
  return other === undefined ? null
    : `This looks like the same machine as ${other.name} (the same home folder and hostname). A program there can use both entries, so it gets the access either one has, full access included.`;
}

/** A new host's id must not share its socket's name (`via`) with another's. */
export const viaTaken = (id: string, ids: readonly string[]): boolean => ids.some((x) => x !== id && via(x) === via(id));

// MARK: New Session

export const newSessionNote = 'One session per folder. The session is named after the folder, so opening the same folder again returns to the same session.';

export interface FolderField {
  folder: string;
  /** A row chosen with the arrows or Tab. Typing lets go of it. */
  picked: number | null;
  /** The folders in the parent typed, once listed. */
  names: readonly string[] | null;
}

export const fieldMatches = (f: FolderField): string[] => (f.names === null ? [] : F.matches(f.names, F.splitTyped(f.folder).leaf));

/** What Tab puts in the field, also shown as the ghost: the picked row, or the name finished. */
export function tabResult(f: FolderField): string | null {
  const m = fieldMatches(f);
  const parent = F.splitTyped(f.folder).parent;
  if (f.picked !== null && f.picked >= 0 && f.picked < m.length) return `${parent}${m[f.picked] ?? ''}/`;
  return F.tab(f.folder, m);
}

export type FieldKey = 'up' | 'down' | 'tab' | 'backTab' | 'acceptGhost';

/** A key in the folder field: the field's new state, and whether to beep. Null: not handled (⇧⇥ moves focus). */
export function folderKey(key: FieldKey, f: FolderField): { field: FolderField; beep: boolean } | null {
  const m = fieldMatches(f);
  switch (key) {
    case 'down':
      return { field: m.length === 0 ? f : { ...f, picked: Math.min((f.picked ?? -1) + 1, m.length - 1) }, beep: false };
    case 'up': case 'backTab':
      if (f.picked === null) return key === 'up' ? { field: f, beep: false } : null;
      return { field: { ...f, picked: f.picked === 0 ? null : f.picked - 1 }, beep: false };
    case 'tab': {
      const t = tabResult(f);
      if (t !== null) return { field: { ...f, folder: t, picked: null }, beep: false };
      if (m.length > 0) return { field: { ...f, picked: 0 }, beep: false };
      return { field: f, beep: f.names !== null };
    }
    case 'acceptGhost': {
      const t = tabResult(f);
      return { field: t === null ? f : { ...f, folder: t, picked: null }, beep: false };
    }
  }
}

/** What Open starts: the picked row, the one folder a partial name starts, or as typed. */
export const folderTarget = (f: FolderField): string => F.target(trimWhitespace(f.folder), fieldMatches(f), f.picked);

/** Under the list, when it has nothing. */
export function emptyFolderNote(folder: string): string {
  const { parent, leaf } = F.splitTyped(folder);
  return leaf === '' ? `No folders in ${parent}` : `No folder in ${parent} fits.`;
}

// MARK: Open File

export const openFilePlaceholder = 'Filter the list, or type a path: src/app.ts:42, ~/notes';

/** The host Open File looks on: the selected session's, else the first one connected. */
export function openFileHost(s: Snapshot): string | null {
  if (s.selection !== null && s.hosts.some((h) => h.id === s.selection?.host)) return s.selection.host;
  return s.hosts.find((h) => isReady(h.state))?.id ?? null;
}

/** The folder relative paths start in, as shown ("~/x"): the selected session's, on that host. */
export function openFileBase(s: Snapshot, host: string | null): string | null {
  return s.selection !== null && s.selection.host === host ? displayPathForName(s.selection.name) : null;
}

export function openFileNote(hostName: string | null, base: string | null): string {
  if (hostName === null) return 'Add a host first.';
  return `A file or folder on ${hostName}${base === null ? '' : `, relative to ${base}`}.`;
}

export const screenLabel = (p: ScreenPath): string =>
  `${p.display}${p.isDirectory ? '/' : ''}${p.line === null ? '' : `:${String(p.line)}`}`;

export const openFileListLimit = 14;

/** The paths on screen that hold what is typed, newest first, at most 14. */
export function openFileMatches(onScreen: readonly ScreenPath[], typed: string): ScreenPath[] {
  const q = lowercased(trimWhitespace(typed));
  return (q === '' ? onScreen : onScreen.filter((p) => lowercased(screenLabel(p)).includes(q))).slice(0, openFileListLimit);
}

/** What the host found of the words on screen, as Open File lists them: the lowest row (the newest output) first, left to right, each path and line once. */
export function screenPathList(hits: readonly PathHit[]): ScreenPath[] {
  const sorted = [...hits].sort((a, b) => (a.row !== b.row ? b.row - a.row : a.index - b.index));
  const seen = new Set<string>();
  const out: ScreenPath[] = [];
  for (const h of sorted) {
    const p: ScreenPath = { path: h.path, display: h.display, line: h.line ?? null, isDirectory: h.dir };
    const id = `${p.path}:${String(p.line ?? 0)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(p);
  }
  return out;
}

/** ↑↓ go round the list. */
export const moveChosen = (chosen: number, step: number, count: number): number => (count === 0 ? 0 : (chosen + step + count) % count);
