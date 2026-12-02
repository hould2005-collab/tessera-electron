// The transfers panel's list, and what pastes, copies and downloads say: 0.2's Transfers and
// the decisions in its Clipboard, without AppKit. The list is told the time rather than keeping
// timers: the store asks `nextChange` when to look again.

import { lastPathComponent, pathExtension, standardizingPath } from './ns-path';
import { abbreviate } from './session-name';
import { copyLimit, pasteAskAbove, placeFor, type FocusedPane, type Place } from './transfer';
import { fileKind } from './viewer';

export type TransferState = 'running' | 'finished' | 'failed';

export interface TransferItem {
  id: string;
  title: string;
  detail: string;
  total: number | null;
  done: number;
  state: TransferState;
  /** A file on this Mac to show in Finder. */
  reveal: string | null;
}

/** A small transfer just happens: it is shown once it takes this long. */
export const showAfterMs = 400;
export const hideFinishedAfterMs = 6000;
export const hideFailedAfterMs = 15_000;

interface Entry { item: TransferItem; started: number; shown: boolean; hideAt: number | null }

export class TransferList {
  private entries: Entry[] = [];

  start(id: string, title: string, total: number | null, now: number): void {
    this.entries.push({ item: { id, title, detail: '', total, done: 0, state: 'running', reveal: null }, started: now, shown: false, hideAt: null });
  }

  progress(id: string, done: number): void {
    const e = this.entry(id);
    if (e) e.item = { ...e.item, done };
  }

  /** `quietly`: a transfer nobody saw going goes without a word. */
  finish(id: string, title: string, detail: string, now: number, o: { reveal?: string; quietly?: boolean } = {}): void {
    const e = this.entry(id);
    if (!e) return;
    if (o.quietly === true && !this.isShown(e, now)) { this.dismiss(id); return; }
    e.item = { ...e.item, state: 'finished', title, detail, reveal: o.reveal ?? null };
    e.shown = true;
    e.hideAt = now + hideFinishedAfterMs;
  }

  fail(id: string, message: string, now: number): void {
    const e = this.entry(id);
    if (!e) return;
    e.item = { ...e.item, state: 'failed', detail: message };
    e.shown = true;
    e.hideAt = now + hideFailedAfterMs;
  }

  dismiss(id: string): void {
    this.entries = this.entries.filter((e) => e.item.id !== id);
  }

  /** What the panel shows now, oldest first. Items past their time go. */
  shown(now: number): TransferItem[] {
    this.entries = this.entries.filter((e) => e.hideAt === null || now < e.hideAt);
    return this.entries.filter((e) => this.isShown(e, now)).map((e) => e.item);
  }

  /** Whether a transfer is still on the list, shown or not. */
  has(id: string): boolean {
    return this.entry(id) !== undefined;
  }

  /** When the panel next changes by itself, or null. */
  nextChange(now: number): number | null {
    const at = this.entries.flatMap((e) => [...(this.isShown(e, now) ? [] : [e.started + showAfterMs]), ...(e.hideAt === null ? [] : [e.hideAt])]);
    return at.length === 0 ? null : Math.max(now, Math.min(...at));
  }

  private isShown(e: Entry, now: number): boolean {
    return e.shown || now >= e.started + showAfterMs;
  }

  private entry(id: string): Entry | undefined {
    return this.entries.find((e) => e.item.id === id);
  }
}

/**
 * A byte count as ByteCountFormatter's `.file` style writes it in English: "Zero KB",
 * "1 byte", "999 bytes", "1 KB", "1.3 MB", "12.35 GB". Decimal units; kilobytes whole,
 * megabytes to one place, larger to two, trailing zeros dropped, halves rounded up, and a
 * value that rounds to 1,000 moves up a unit.
 */
export function byteCount(n: number): string {
  if (n < 0) return `-${byteCount(-n)}`;
  if (n === 0) return 'Zero KB';
  if (n < 1000) return n === 1 ? '1 byte' : `${String(n)} bytes`;
  const units = ['KB', 'MB', 'GB', 'TB', 'PB', 'EB'];
  const places = [0, 1, 2, 2, 2, 2];
  const bytes = BigInt(Math.round(n));
  for (let k = 0; k < units.length; k++) {
    const unit = 1000n ** BigInt(k + 1);
    const scale = 10n ** BigInt(places[k] ?? 2);
    // Rounded half up, in hundredths (or tenths, or units) of the unit.
    const scaled = (bytes * scale * 2n + unit) / (2n * unit);
    if (scaled < 1000n * scale || k === units.length - 1) {
      const whole = scaled / scale;
      const frac = scale === 1n ? '' : (scaled % scale).toString().padStart(places[k] ?? 2, '0').replace(/0+$/, '');
      return `${whole.toLocaleString('en-US')}${frac === '' ? '' : `.${frac}`} ${units[k] ?? ''}`;
    }
  }
  return '';
}

/** The panel's line under a running transfer. */
export const progressText = (done: number, total: number | null): string =>
  total === null ? byteCount(done) : `${byteCount(done)} of ${byteCount(total)}`;

// Pasting files into a terminal

/**
 * ⌘V and drops choose from the pane (`smart`); Edit ▸ Paste into Current Folder uses the pane's
 * folder whatever runs there; Edit ▸ Paste as Paths makes temporary copies whatever runs there.
 */
export type PasteMode = 'smart' | 'intoFolder' | 'asPaths';

export const pasteNotConnected = (hostName: string): string => `${hostName} isn't connected, so nothing was pasted.`;

/** Where a paste goes. Paste as Paths doesn't need to ask the pane. */
export function pastePlace(mode: PasteMode, pane: FocusedPane | null): Place | { problem: string } {
  switch (mode) {
    case 'smart': return placeFor(pane);
    case 'asPaths': return { kind: 'temporary' };
    case 'intoFolder':
      return typeof pane?.cwd === 'string' ? { kind: 'folder', path: pane.cwd } : { problem: "Couldn't tell which folder this pane is in, so nothing was pasted." };
  }
}

/** This Mac's own files, for a program to read: their own paths will do, nothing is copied. */
export const typesOwnPaths = (isLocal: boolean, place: Place, allFiles: boolean): boolean => isLocal && place.kind === 'temporary' && allFiles;

/** “name” for one item, "N items" for more. */
export const pasteWhat = (names: readonly string[]): string => (names.length === 1 ? `“${names[0] ?? ''}”` : `${String(names.length)} items`);

export const placeText = (place: Place, home: string): string => (place.kind === 'folder' ? abbreviate(place.path, home) : 'a temporary folder');

/** A big paste asks first. null: it just goes. */
export function pasteAsk(what: string, size: number, hostName: string, place: Place, home: string): { message: string; detail: string } | null {
  if (size <= pasteAskAbove) return null;
  return {
    message: `Paste ${what} (${byteCount(size)}) into ${hostName}?`,
    detail: place.kind === 'temporary' ? 'They are copied to a temporary folder there.' : `They are copied into ${placeText(place, home)}.`,
  };
}

export const pasteTitle = (isLocal: boolean, what: string, place: Place, home: string, hostName: string): string =>
  isLocal ? `Copying ${what} into ${placeText(place, home)}` : `Sending ${what} to ${hostName}`;

/** After the copies are made: what is typed into the pane, and what the panel says. */
export function pasted(what: string, place: Place, paths: readonly string[], hostName: string, home: string): { typed: string[]; title: string; detail: string; quietly: boolean } {
  if (place.kind === 'temporary') {
    return { typed: [...paths], title: `Pasted ${what}`, detail: `As paths to temporary copies on ${hostName}`, quietly: true };
  }
  const names = paths.map((p) => (p.startsWith(`${place.path}/`) ? p.slice(place.path.length + 1) : p));
  return { typed: names, title: `Pasted ${what} into ${placeText(place, home)}`, detail: names.join(', '), quietly: false };
}

export const pasteFailed = (e: string): string => `Nothing was pasted: ${e}`;

// Copying, opening and downloading a host's files on this Mac

/** A file's name as the Mac side shows it; "Root" for "/". */
export function displayName(path: string): string {
  const n = lastPathComponent(standardizingPath(path));
  return n === '' || n === '/' ? 'Root' : n;
}

export const couldNotRead = (name: string, hostName: string): string => `Couldn't read ${name} on ${hostName}.`;
export const couldNotCopy = (name: string): string => `Couldn't copy ${name}.`;

/**
 * Copy “name” of a picture puts the picture there too, so apps that take pictures paste it:
 * under 50 MB, as PNG data when it is a PNG (and as TIFF always). null: the file alone.
 */
export function copyPicture(path: string, isDirectory: boolean, size: number | null): { png: boolean } | null {
  if (isDirectory || size === null || size >= 50 << 20 || fileKind(path).kind !== 'image') return null;
  return { png: pathExtension(lastPathComponent(path).toLowerCase()) === 'png' };
}

/** Too big for the clipboard or the cache: offered as a download instead. */
export function offerDownload(name: string, size: number, purpose: 'copy' | 'open'): { message: string; detail: string } {
  const why = purpose === 'copy'
    ? `Copies to the clipboard are limited to ${byteCount(copyLimit)}.`
    : `Files bigger than ${byteCount(copyLimit)} are downloaded first.`;
  return { message: `“${name}” is ${byteCount(size)}`, detail: `${why} Download it to your Downloads folder instead?` };
}

/** Copies from an ssh host stay a week in the cache. */
export const cacheKeepMs = 7 * 86_400_000;

/** What the cache key of a file hashes (SHA-256, first 12 bytes in hex): it changes with the file. Folders get a new key each time. */
export const cacheKeyText = (path: string, bytes: number, stamp: string): string => `${path}\n${String(bytes)}\n${stamp}`;

/** The cache folder of a host: the first 8 characters of its id. */
export const cacheHostFolder = (hostID: string): string => hostID.slice(0, 8);

export function cacheTexts(name: string, hostName: string, purpose: 'copy' | 'open'): { title: string; done: string; detail: string } {
  return purpose === 'copy'
    ? { title: `Copying “${name}” from ${hostName}`, done: `Copied “${name}”`, detail: 'On the clipboard, ready to paste' }
    : { title: `Fetching “${name}” from ${hostName}`, done: `Fetched “${name}”`, detail: 'Opened on this Mac' };
}

export const fetchFailed = (e: string): string => `Couldn't fetch it: ${e}`;
export const noRoomFor = (name: string, e: string): string => `Couldn't make room for ${name}: ${e}`;

export const downloadTitle = (name: string, isLocal: boolean, hostName: string): string => `Downloading “${name}”${isLocal ? '' : ` from ${hostName}`}`;
export const downloaded = (name: string, saved: string): { title: string; detail: string } => ({ title: `Downloaded “${name}”`, detail: `In Downloads as “${saved}”` });
export const downloadFailed = (e: string): string => `Download failed: ${e}`;
/** A download is written beside its final name, hidden, then renamed. */
export const downloadPart = (name: string, tag: string): string => `.${name}.tessera-${tag.slice(0, 6)}`;

/**
 * What the Mac's pasteboard holds that a terminal takes as files (0.2's PasteSource): files and
 * folders (Finder's Copy), or a picture with no text beside it. null: it pastes as text.
 * `output` is the pasteboard helper's JSON (src/app/pasteboard.ts).
 */
export function pasteSource(output: string): { kind: 'files'; paths: string[] } | { kind: 'image'; ext: string; base64: string } | null {
  let v: unknown;
  try { v = JSON.parse(output); } catch { return null; }
  if (typeof v !== 'object' || v === null) return null;
  const { files, image } = v as { files?: unknown; image?: unknown };
  if (Array.isArray(files)) {
    const paths = files.filter((f): f is string => typeof f === 'string' && f.startsWith('/'));
    return paths.length > 0 ? { kind: 'files', paths } : null;
  }
  if (typeof image === 'object' && image !== null) {
    const { ext, base64 } = image as { ext?: unknown; base64?: unknown };
    if (typeof ext === 'string' && /^[a-z]{2,4}$/.test(ext) && typeof base64 === 'string' && base64 !== '') return { kind: 'image', ext, base64 };
  }
  return null;
}

/** "pasted-20261126-143005.png" (local time); a second paste in the same second gets "-2" on the host. */
export function pastedImageName(ext: string, at: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `pasted-${String(at.getFullYear())}${p(at.getMonth() + 1)}${p(at.getDate())}-${p(at.getHours())}${p(at.getMinutes())}${p(at.getSeconds())}.${ext}`;
}
