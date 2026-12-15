// The files beside the one the viewer shows, stepped through as Quick Look and Preview do:
// ⌥⌘→ ⌥⌘←, View's Next and Previous File in Folder, and the menu on the file's name in the
// viewer's bar. Only to look: the viewer is no file manager. The order is the one the viewer
// lists that folder in (`sortedEntries`), files only, hidden ones too as its listing has them.
// A step stops at either end. It never changes a kept tab: it browses in the preview tab.

import type { ViewerRow } from './api';
import { deletingLastPathComponent } from './ns-path';

/** How long a folder's listing is used for the next step: a held key over ssh lists it once. */
export const listingKeptMs = 3000;
/** The most files the name's menu holds: past that, those around the shown one. */
export const menuMost = 200;

export const texts = {
  cantList: (display: string, hostName: string): string => `Couldn't list ${display} on ${hostName}.`,
  noFile: 'No file is shown in the viewer.',
  moreBefore: (n: number): string => `${String(n)} more before`,
  moreAfter: (n: number): string => `${String(n)} more after`,
} as const;

export interface FolderEntry { name: string; isDirectory: boolean }

const finder = new Intl.Collator(undefined, { numeric: true, sensitivity: 'accent' });

/** Folders first, then by name as Finder orders them: the viewer's order for a folder. */
export function sortedEntries(entries: readonly FolderEntry[]): FolderEntry[] {
  return [...entries].sort((a, b) => (a.isDirectory !== b.isDirectory ? (a.isDirectory ? -1 : 1) : finder.compare(a.name, b.name)));
}

/** The files of a listing, in the viewer's order. */
export function folderFiles(entries: readonly FolderEntry[]): string[] {
  return sortedEntries(entries).filter((e) => !e.isDirectory).map((e) => e.name);
}

/** Where `name` is among `names`, or, when it isn't listed (renamed, deleted), where it would go. */
function place(names: readonly string[], name: string): { at: number; listed: boolean } {
  const at = names.indexOf(name);
  if (at >= 0) return { at, listed: true };
  const all = folderFiles([...names, name].map((n) => ({ name: n, isDirectory: false })));
  return { at: all.indexOf(name), listed: false };
}

export type Step = { kind: 'to'; name: string } | { kind: 'end' };

/** The file a step from `name` goes to; one no longer listed steps from where it was. */
export function stepFrom(names: readonly string[], name: string, delta: 1 | -1): Step {
  const p = place(names, name);
  // An unlisted name sits before the one at its place.
  const to = p.listed || delta < 0 ? p.at + delta : p.at;
  const n = to >= 0 ? names[to] : undefined;
  return n === undefined ? { kind: 'end' } : { kind: 'to', name: n };
}

/** A step that can't go: a press beeps, once; its key's repeats do nothing, not even beep. */
export const cantGo = (repeat: boolean): 'beep' | 'skip' => (repeat ? 'skip' : 'beep');

/**
 * Whether a tab shows a file, or null while that isn't known. A path is a file or a folder
 * only once its host has said (its first read), whatever its name; one reached from its
 * folder's listing (a step, the name's menu) is a file from the start.
 */
export function tabFile(t: { directory: boolean; read: boolean; listed: boolean }): boolean | null {
  if (t.directory) return false;
  return t.read || t.listed ? true : null;
}

/**
 * What a step does now: with no file on screen (the viewer hidden, no tab, a folder, a path
 * not yet known to be a file) it can't go; a held key's repeat waits until the last step's
 * file has shown, so it goes as fast as files show, and reads over ssh don't pile up behind it.
 */
export function stepNow(f: { shown: boolean; file: boolean | null; loading: boolean; repeat: boolean }): 'beep' | 'skip' | 'go' {
  if (!f.shown || f.file !== true) return cantGo(f.repeat);
  return f.repeat && f.loading ? 'skip' : 'go';
}

/** The viewer shows a file: what the menu's and the palette's steps need. */
export function fileShown(v: Pick<ViewerRow, 'shown' | 'current' | 'tabs'>): boolean {
  const t = v.tabs.find((x) => x.id === v.current);
  return v.shown && t !== undefined && t.kind !== 'directory';
}

/** The path of the file `name` beside `path`, or null for anything that isn't a plain name there. */
export function besidePath(path: string, name: string): string | null {
  if (name === '' || name === '.' || name === '..' || name.includes('/') || name.includes('\0')) return null;
  const folder = deletingLastPathComponent(path);
  return folder === '' ? null : `${folder === '/' ? '' : folder}/${name}`;
}

/** The names the name's menu shows: all of them, or `most` around the shown one, with how many are left out on each side. */
export function menuNames(names: readonly string[], name: string, most = menuMost): { names: string[]; before: number; after: number } {
  if (names.length <= most) return { names: [...names], before: 0, after: 0 };
  const start = Math.max(0, Math.min(place(names, name).at - Math.floor(most / 2), names.length - most));
  return { names: names.slice(start, start + most), before: start, after: names.length - start - most };
}
