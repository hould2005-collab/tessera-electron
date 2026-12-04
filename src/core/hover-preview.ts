// A hover preview's answer (0.2's `HostRuntime.preview`): what to fetch for a path, and the card
// the page draws from what came back. The fetching is the app's (src/app/hover-preview.ts); the
// limits and the text's lines are path-preview.ts'.

import * as P from './path-preview';
import { abbreviate } from './session-name';
import { byteCount } from './transfer-list';
import { utf8Decode } from './utf8';
import { lastPathComponent, pathExtension } from './ns-path';
import { fileKind } from './viewer';

/** What the page draws: the page's `PreviewData` (src/shims/page.d.ts) takes each of these. */
export type PreviewCard =
  | { kind: 'note'; display: string; text: string }
  | { kind: 'folder'; display: string; entries: { name: string; dir: boolean }[]; more: number }
  | { kind: 'image'; display: string; src: string; caption: string }
  | { kind: 'text'; display: string; first: number; mark?: number; lines: string[] };

export const previewTexts = {
  folderUnreadable: "Can't read this folder.",
  emptyFolder: 'Empty folder',
  secret: 'Not previewed, as it may hold secrets. Click to open it.',
  unreadable: "Can't read this file.",
  tooBig: (what: Picture, size: number): string => `${pictureWord[what]}, ${byteCount(size)}: too big to preview. Click to open it.`,
  cantShow: (what: Picture, size: number): string => `Can't show this ${pictureWord[what].toLowerCase()} (${byteCount(size)}).`,
  noLine: (line: number): string => `The file has no line ${String(line)}.`,
  emptyFile: 'Empty file',
  binary: (size: number | null): string => `Binary file${size === null ? '' : `, ${byteCount(size)}`}. Click to open it.`,
};

export type Picture = 'image' | 'pdf';
const pictureWord: Record<Picture, string> = { image: 'Image', pdf: 'PDF' };

/** What a picture is: an image's pixels, a PDF's pages (`Platform.thumbnail`). */
export type PictureWhat = { kind: 'image'; width: number; height: number } | { kind: 'pdf'; pages: number };

/**
 * The extension the picture's copy on this Mac gets, by which QuickLook knows how to draw it:
 * letters and digits only, as it becomes part of a file name.
 */
export function pictureExtension(path: string, picture: Picture): string {
  const ext = pathExtension(lastPathComponent(path).toLowerCase());
  if (picture === 'pdf') return 'pdf';
  return /^[a-z0-9]{1,8}$/.test(ext) ? ext : 'png';
}

/** A card as the page gets it from main, checked enough to be drawn; null for anything else. */
export function previewCardOf(x: unknown): PreviewCard | null {
  if (typeof x !== 'object' || x === null) return null;
  const c = x as Record<string, unknown>;
  const strings = (v: unknown) => Array.isArray(v) && v.every((s) => typeof s === 'string');
  if (typeof c.display !== 'string') return null;
  switch (c.kind) {
    case 'note': return typeof c.text === 'string' ? c as unknown as PreviewCard : null;
    // Drawn from main's PNG only: nothing the page would fetch.
    case 'image': return typeof c.src === 'string' && c.src.startsWith('data:image/png;base64,') && typeof c.caption === 'string' ? c as unknown as PreviewCard : null;
    case 'text': return typeof c.first === 'number' && strings(c.lines) && (c.mark === undefined || typeof c.mark === 'number') ? c as unknown as PreviewCard : null;
    case 'folder': return typeof c.more === 'number' && Array.isArray(c.entries)
      && c.entries.every((e: unknown) => typeof e === 'object' && e !== null && typeof (e as Record<string, unknown>).name === 'string' && typeof (e as Record<string, unknown>).dir === 'boolean')
      ? c as unknown as PreviewCard : null;
    default: return null;
  }
}

/** What a terminal's page asks (zmpreview), checked: an absolute path; a line of 0 or less is none. */
export function previewRequest(body: unknown): { path: string; isDirectory: boolean; line: number | null } | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as Record<string, unknown>;
  if (typeof b.path !== 'string' || !b.path.startsWith('/') || b.path.includes('\0') || typeof b.dir !== 'boolean') return null;
  const line = typeof b.line === 'number' && Number.isInteger(b.line) && b.line > 0 ? b.line : null;
  return { path: b.path, isDirectory: b.dir, line };
}

/** What to fetch for a path. A line of 0 or less names none, as the page sends it. */
export type PreviewPlan =
  | { kind: 'folder' }
  | { kind: 'note'; text: string }
  | { kind: 'picture'; picture: Picture; limit: number }
  | { kind: 'lines'; range: [number, number]; mark: number | null };

export function previewPlan(path: string, isDirectory: boolean, isLocal: boolean, line: number | null): PreviewPlan {
  if (isDirectory) return { kind: 'folder' };
  if (P.mayHoldSecrets(path)) return { kind: 'note', text: previewTexts.secret };
  const k = fileKind(path).kind;
  if (k === 'pdf') return { kind: 'picture', picture: 'pdf', limit: isLocal ? P.pdfLimit : P.sshPDFLimit };
  if (k === 'image') return { kind: 'picture', picture: 'image', limit: isLocal ? P.imageLimit : P.sshImageLimit };
  const mark = line !== null && line > 0 ? line : null;
  return { kind: 'lines', range: P.previewWindow(mark), mark };
}

export const shownPath = (path: string, home: string): string => abbreviate(path, home);

export function folderCard(display: string, list: readonly P.Entry[] | null): PreviewCard {
  if (list === null) return { kind: 'note', display, text: previewTexts.folderUnreadable };
  if (list.length === 0) return { kind: 'note', display, text: previewTexts.emptyFolder };
  const { shown, more } = P.previewEntries(list);
  return { kind: 'folder', display, entries: shown.map((e) => ({ name: e.name, dir: e.isDirectory })), more };
}

/** A picture's card: "1200×800 · 2.1 MB", "PDF, 3 pages · 80 KB". */
export const pictureCard = (display: string, pngBase64: string, what: string, size: number): PreviewCard =>
  ({ kind: 'image', display, src: `data:image/png;base64,${pngBase64}`, caption: `${what} · ${byteCount(size)}` });

/** What a picture is called beside its size: its pixels, or a PDF's pages. */
export function pictureWhat(p: PictureWhat | null): string {
  if (p === null) return 'Image';
  if (p.kind === 'pdf') return p.pages === 1 ? 'PDF, 1 page' : `PDF, ${String(p.pages)} pages`;
  return p.width > 0 && p.height > 0 ? `${String(p.width)}×${String(p.height)}` : 'Image';
}

/**
 * The card for lines fetched (`linesScript`), or 'binary' when they aren't text: the app then
 * asks the file's size for the note. null data: it couldn't be read.
 */
export function linesCard(display: string, data: Uint8Array | null, plan: { range: [number, number]; mark: number | null }): PreviewCard | 'binary' {
  if (data === null) return { kind: 'note', display, text: previewTexts.unreadable };
  if (data.length === 0) return { kind: 'note', display, text: plan.mark === null ? previewTexts.emptyFile : previewTexts.noLine(plan.mark) };
  if (!P.isText(data)) return 'binary';
  return { kind: 'text', display, first: plan.range[0], ...(plan.mark === null ? {} : { mark: plan.mark }), lines: P.previewLines(utf8Decode(data)) };
}
