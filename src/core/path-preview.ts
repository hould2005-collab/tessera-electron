import { finderCompare } from './folder-completion';
import { count, graphemes } from './text';
import { shq } from './shell';

// What resting the pointer on a path in a terminal shows: a few lines of a text file (around
// the line a `file:42` reference names), a picture of an image or a PDF's first page, or a
// folder's first entries. A click still opens the file in the viewer.

/** Lines of text shown. */
export const lineCount = 14;
/** Characters of a line shown; the rest is cut. */
export const lineWidth = 240;
/** Bytes of text fetched at most (a minified file is one long line). */
export const textLimit = 64 << 10;
/**
 * Images and PDFs bigger than this aren't fetched for a preview: from this Mac, and over ssh,
 * where a big one would hold up the link for a card nobody asked for.
 */
export const imageLimit = 12 << 20;
export const pdfLimit = 24 << 20;
export const sshImageLimit = 4 << 20;
export const sshPDFLimit = 8 << 20;

/** When previews come up (View ▸ Hover Previews). */
export type PreviewMode = 'automatic' | 'option' | 'off';
export const previewModes: readonly PreviewMode[] = ['automatic', 'option', 'off'];
export const previewModeTitles: Record<PreviewMode, string> = {
  automatic: 'Automatically',
  option: 'While ⌥ Is Held',
  off: 'Off',
};

/** Script that tells a terminal page the mode (0.2 ran it at load and when it changed). */
export function modeScript(mode: PreviewMode): string {
  return `window.__zmPreviewMode = "${mode}"; window.__zmDropHover && window.__zmDropHover();`;
}

/**
 * Files whose contents a preview leaves out, though a click still opens them: a preview shows
 * up without being asked for, perhaps while the screen is shared.
 */
export function mayHoldSecrets(path: string): boolean {
  const parts = path.toLowerCase().split('/').filter((p) => p !== '');
  const folders = new Set(['.ssh', '.gnupg', '.aws', '.kube', '.docker', '.password-store', '.secrets']);
  if (parts.slice(0, -1).some((p) => folders.has(p))) return true;
  const name = parts.at(-1);
  if (name === undefined) return false;
  if (['.env', 'id_', 'credentials', '.secret'].some((p) => name.startsWith(p))) return true;
  if (['.netrc', '.pgpass', '.npmrc', '.pypirc', '.git-credentials', '.secrets'].includes(name)) return true;
  return ['.pem', '.key', '.p12', '.pfx', '.keystore', '.jks', '.kdbx'].some((s) => name.endsWith(s));
}

/** The lines to fetch: from the top, or around `line` (a few above it). [first, last] */
export function previewWindow(line: number | null): [number, number] {
  if (line === null || line <= 5) return [1, lineCount];
  const first = line - 4;
  return [first, first + lineCount - 1];
}

/** Prints lines `range` of a file, at most `textLimit` bytes, and stops reading there. */
export function linesScript(path: string, [from, to]: [number, number]): string {
  return `sed -n '${from},${to}p;${to}q' < ${shq(path)} | head -c ${textLimit}`;
}

/** Whether fetched bytes are text: no NUL among them. */
export function isText(data: Uint8Array): boolean {
  return !data.includes(0);
}

/* eslint-disable no-control-regex -- control characters are what these match */
const escapeCode = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const control = /[\u0000-\u001f\u007f]/gu;
/* eslint-enable no-control-regex */

/**
 * The fetched text as lines to show: at most `lineCount`, tabs as spaces, terminal escape codes
 * and other control characters left out, long lines cut.
 */
export function previewLines(text: string): string[] {
  // \r\n ends a line too. 0.2 split on "\n" alone, which in Swift doesn't match "\r\n" (one
  // Character), so a file with Windows line endings showed as one long line.
  const all = text.split(/\r?\n/);
  if (text.endsWith('\n')) all.pop();
  return all.slice(0, lineCount).map((raw) => {
    const l = raw.replace(escapeCode, '').replaceAll('\t', '    ').replace(control, '');
    return count(l) > lineWidth ? `${graphemes(l).slice(0, lineWidth).join('')}…` : l;
  });
}

export interface Entry { name: string; isDirectory: boolean }

/** A folder's entries for a preview: folders first, then files, hidden ones last; how many didn't fit. */
export function previewEntries(list: readonly Entry[], limit = lineCount): { shown: Entry[]; more: number } {
  const sorted = [...list].sort((a, b) => {
    const ha = a.name.startsWith('.'), hb = b.name.startsWith('.');
    if (ha !== hb) return ha ? 1 : -1;
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
    return finderCompare(a.name, b.name);
  });
  return { shown: sorted.slice(0, limit), more: Math.max(0, sorted.length - limit) };
}
