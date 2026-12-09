// What a viewer tab shows and what its page may load: 0.2's FileViewer.Doc and ZMFileScheme,
// as decisions. A tab's files have the address `zmfile://<tab id>/<absolute path>`. The tab's id
// is random and only its own page ever sees it, so a page can ask for nothing but its own tab's
// files, on its own tab's host; 0.2 put the host's id there and served whichever host a page named.

import { deletingLastPathComponent, lastPathComponent, pathExtension } from './ns-path';
import { isText } from './path-preview';
import { lowercased } from './text';
import { byteCount } from './transfer-list';
import type { FileKind } from './viewer';
import { sortedEntries, type FolderEntry } from './viewer-folder';
import { codePage, drawnMarkdownPage, folderPage, imagePage, markdownPage, messagePage, notePage, undrawnMarkdownPage } from './viewer-page';

export const zmfileScheme = 'zmfile';
/** Text is shown up to this much; a PDF, a picture or a page's file is fetched up to `fileLimit`. */
export const textLimit = 8 << 20;
export const fileLimit = 80 << 20;
/**
 * A Markdown file is drawn in a worker thread of main's (src/host/markdown-drawer.ts), which
 * is ended past this much memory or time, the file then shown as its text. An 8 MB file of
 * formulas takes about a second and 400 MB.
 */
export const markdownWorker = { heapMb: 768, ms: 5000 } as const;
/** How often the file on screen is looked at for changes. */
export const watchEveryMs = 2000;
/** How much of a file with an unknown extension is read to see whether it is text. */
export const sniffBytes = 64 << 10;

// The folder's order is viewer-folder.ts', which ⌥⌘→ ⌥⌘← step through too.
export { sortedEntries, type FolderEntry };

export type DocContent =
  | { kind: 'loading' }
  | { kind: 'text'; text: string }
  /** Shown by its address: a picture, an HTML page, a PDF. */
  | { kind: 'url' }
  | { kind: 'folder'; entries: readonly FolderEntry[] }
  | { kind: 'binary'; size: number }
  | { kind: 'failed'; message: string };

export interface Doc {
  /** Its tab's id. */
  id: string;
  host: string;
  path: string;
  line: number | null;
  kind: FileKind;
  content: DocContent;
  /** The file's size and time when it was read. */
  stamp: string;
  /** Goes up on every load, so the view knows to show it again. */
  version: number;
}

export const texts = {
  gone: (display: string, hostName: string): string => `${display} is not on ${hostName} any more.`,
  unreadable: (display: string): string => `Couldn't read ${display}.`,
  truncated: `\n\n… (only the first ${String(textLimit >> 20)} MB are shown)`,
  cantShow: (name: string): string => `Can't show ${name}`,
  binary: (size: number): string => `${byteCount(size)} — not something the viewer shows.`,
  crashed: 'Its page crashed.',
  undrawn: "Couldn't draw this file, so it is shown as text.",
  tryAgain: 'Try Again',
  openOnMac: 'Open on This Mac',
  emptyFolder: 'Empty folder',
} as const;

export const sameEntries = (a: readonly FolderEntry[], b: readonly FolderEntry[]): boolean =>
  a.length === b.length && a.every((e, i) => e.name === b[i]?.name && e.isDirectory === b[i].isDirectory);

/** Whether the start of a file reads as text: no NUL, and UTF-8 unless the cut may have split a character. */
export function looksLikeText(head: Uint8Array, strict: (b: Uint8Array) => string | null): boolean {
  const h = head.subarray(0, 8192);
  return isText(h) && (strict(h) !== null || h.length === 8192);
}

// MARK: Addresses

const encodePath = (path: string): string => path.split('/').map(encodeURIComponent).join('/');

/** The address of a file of a tab's host. */
export function fileURL(tab: string, path: string, query = ''): string {
  return `${zmfileScheme}://${tab}${encodePath(path)}${query === '' ? '' : `?${query}`}`;
}

/** A folder's address ends in "/", which is how a link says what it points to. */
export const folderURL = (tab: string, path: string): string => (path === '/' ? fileURL(tab, '/') : `${fileURL(tab, path)}/`);

/** The address the view loads for a doc: the file itself for an HTML page or a PDF, else the app's page for it. */
export function docURL(d: Doc): string {
  return fileURL(d.id, d.path, `${isOwnPage(d) ? 'v' : 'page'}=${String(d.version)}`);
}

/** An HTML page or a PDF that loaded: the view shows the file itself. */
const isOwnPage = (d: Doc): boolean => d.content.kind === 'url' && (d.kind.kind === 'html' || d.kind.kind === 'pdf');

export interface FileRequest {
  tab: string;
  path: string;
  /** It asks for the app's page for the doc, not the file. */
  page: boolean;
  /** "#L42". */
  line: number | null;
  /** "?mac=1": the note's Open on This Mac, never loaded. */
  mac: boolean;
}

export function parseFileURL(url: string): FileRequest | null {
  const m = /^zmfile:\/\/([^/?#]+)(\/[^?#]*)(?:\?([^#]*))?(?:#(.*))?$/i.exec(url);
  if (!m) return null;
  let path: string;
  try { path = decodeURIComponent(m[2] ?? ''); } catch { return null; }
  // A folder's address may end in "/".
  if (path.length > 1 && path.endsWith('/')) path = path.slice(0, -1);
  if (path.includes('\0') || path.split('/').includes('..')) return null;
  const line = /^L(\d+)$/.exec(m[4] ?? '');
  const query = (m[3] ?? '').split('&');
  return {
    tab: lowercased(m[1] ?? ''), path,
    page: query.some((p) => p.startsWith('page=')),
    line: line ? Number(line[1]) : null,
    mac: query.includes('mac=1'),
  };
}

// MARK: What a page may load

export type Access =
  /** The app's page for the doc. */
  | { kind: 'page' }
  /**
   * A file of the doc's host; with `within`, only inside that folder once links are followed,
   * and not hidden. `sandbox`: it must not run as a page of its own (a frame, a link opened in
   * place), or its script could read the host's files through this tab.
   */
  | { kind: 'file'; within: string | null; sandbox: boolean }
  | { kind: 'refuse' };

/** The policy a sandboxed file is sent with: no script, and an origin of its own. */
export const sandboxPolicy = 'sandbox';

/**
 * What a request from a tab's page gets. `current` is the tab on screen: a tab in the background
 * answers nothing, since its id may have left its page (a Markdown page's pictures send their
 * origin) and a page on screen could then use it. An HTML file runs its own scripts, so it loads
 * only what is in its folder. Markdown runs none (the page's policy), so its pictures may come
 * from anywhere on its host, sandboxed. The other pages need only their own file, or nothing.
 */
export function access(d: Doc, r: FileRequest, current: string | null): Access {
  if (r.tab !== d.id || r.tab !== current) return { kind: 'refuse' };
  const own = r.path === d.path;
  if (r.page && own && !isOwnPage(d)) return { kind: 'page' };
  switch (d.kind.kind) {
    case 'html': return { kind: 'file', within: deletingLastPathComponent(d.path), sandbox: false };
    case 'markdown': return { kind: 'file', within: null, sandbox: true };
    case 'image': return own ? { kind: 'file', within: null, sandbox: true } : { kind: 'refuse' };
    // Shown by Chromium's PDF viewer, which a sandbox would refuse; it is served as a PDF only.
    case 'pdf': return own ? { kind: 'file', within: null, sandbox: false } : { kind: 'refuse' };
    default: return { kind: 'refuse' };
  }
}

const mimeTypes: Readonly<Record<string, string>> = {
  html: 'text/html', htm: 'text/html', xhtml: 'application/xhtml+xml',
  css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  json: 'application/json', map: 'application/json', wasm: 'application/wasm', xml: 'text/xml',
  txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8', csv: 'text/csv; charset=utf-8',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
  ico: 'image/x-icon', bmp: 'image/bmp', avif: 'image/avif', heic: 'image/heic', heif: 'image/heif', tif: 'image/tiff', tiff: 'image/tiff',
  pdf: 'application/pdf',
  woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4',
};

/** A file's type by its extension, else text or bytes by what it holds. */
export function mimeType(path: string, data: Uint8Array): string {
  const ext = lowercased(pathExtension(lastPathComponent(path)));
  const known = Object.hasOwn(mimeTypes, ext) ? mimeTypes[ext] : undefined;
  return known ?? (isText(data.subarray(0, 8192)) ? 'text/plain; charset=utf-8' : 'application/octet-stream');
}

// MARK: The app's page for a doc

/**
 * The page shown for a doc that the app draws: everything but an HTML page or a PDF that
 * loaded. `markdown`: a Markdown file's HTML drawn elsewhere, or null if it couldn't be;
 * without it, the file is drawn here.
 */
export function docPage(d: Doc, name: string, nonce: string, markdown?: string | null): string {
  const c = d.content;
  switch (c.kind) {
    case 'loading': return messagePage('', nonce);
    case 'text':
      if (d.kind.kind !== 'markdown') return codePage(c.text, d.kind.kind === 'code' ? d.kind.lang : 'text', d.line, nonce);
      return markdown === undefined ? markdownPage(c.text, nonce)
        : markdown === null ? undrawnMarkdownPage(c.text, texts.undrawn, nonce) : drawnMarkdownPage(markdown, nonce);
    case 'url': return imagePage(fileURL(d.id, d.path, `v=${String(d.version)}`), name, nonce);
    case 'folder': {
      const at = (e: FolderEntry): string => { const p = `${d.path === '/' ? '' : d.path}/${e.name}`; return e.isDirectory ? folderURL(d.id, p) : fileURL(d.id, p); };
      return folderPage({
        parent: d.path === '/' ? null : folderURL(d.id, deletingLastPathComponent(d.path)),
        entries: c.entries.map((e) => ({ name: e.name, isDirectory: e.isDirectory, href: at(e) })),
        empty: texts.emptyFolder,
      }, nonce);
    }
    case 'binary': return notePage({ title: name, detail: texts.binary(c.size), action: { title: texts.openOnMac, href: fileURL(d.id, d.path, 'mac=1') } }, nonce);
    case 'failed': return notePage({ title: texts.cantShow(name), detail: c.message, action: { title: texts.tryAgain, href: fileURL(d.id, d.path) } }, nonce);
  }
}

// MARK: Links

export type Navigation =
  /** The page loading itself again. */
  | { kind: 'allow' }
  /** A link to a file or folder of the doc's host: the viewer opens it. */
  | { kind: 'follow'; path: string; line: number | null; isDirectory: boolean }
  /** The note's Open on This Mac: the doc's own file, with its Mac app. */
  | { kind: 'openOnMac'; path: string }
  /** A web page or mail link, for the browser. */
  | { kind: 'external'; url: string }
  | { kind: 'cancel' };

/**
 * Where a page's navigation (a link, `location =`, `window.open`) goes. `current` is the
 * address the view shows. `clicked`: the person just clicked or pressed a key in the view; a
 * page's own script gets to send it nowhere. `note`: the view shows the app's note for a file
 * it doesn't show, whose file is `path`. `fromMessage`: the page is one the app wrote from an
 * agent's message (Open in Viewer), which anyone may have written: it opens nothing in the
 * browser, since its script can wait for any click to send the browser where it likes.
 */
export function navigation(url: string, o: { tab: string; current: string; clicked: boolean; note: string | null; fromMessage?: boolean }): Navigation {
  if (url === o.current) return { kind: 'allow' };
  if (!o.clicked) return { kind: 'cancel' };
  if (o.fromMessage === true && !url.toLowerCase().startsWith(`${zmfileScheme}:`)) return { kind: 'cancel' };
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]?.toLowerCase();
  switch (scheme) {
    case zmfileScheme: {
      const r = parseFileURL(url);
      if (r?.tab !== o.tab) return { kind: 'cancel' };
      // Only from the app's note, for its own file: a document (an HTML page's script, a
      // Markdown link) can't open a file with its Mac app, which could run it.
      if (r.mac) return r.path === o.note ? { kind: 'openOnMac', path: r.path } : { kind: 'cancel' };
      return { kind: 'follow', path: r.path, line: r.line, isDirectory: /^[^?#]*\/(?:[?#]|$)/.test(url) };
    }
    case 'http': case 'https': return /^https?:\/\/[^\s/?#]+/i.test(url) ? { kind: 'external', url } : { kind: 'cancel' };
    case 'mailto': return { kind: 'external', url };
    default: return { kind: 'cancel' };
  }
}
