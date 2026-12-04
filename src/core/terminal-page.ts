// What passes between zellij's page (the terminal preload) and main.

import { type PreviewMode, previewModes } from './path-preview';
import { urlPathComponent } from './session-name';

/** The IPC channels the terminal preload uses. */
export const terminalChannels = {
  /** sendSync, on every load of the page: the current `TerminalValues`. */
  values: 'terminal:values',
  /** send: a message from the page (copy, open, a path clicked, a log line…). */
  message: 'terminal:message',
  /** invoke: which of a row's path-like words exist. */
  paths: 'terminal:paths',
  /** invoke: a hover preview of a path. */
  preview: 'terminal:preview',
  /**
   * send, from the preload's own world only: files dropped on the terminal. The page's world
   * can't reach it, so zellij's page can't make the app send this Mac's files anywhere.
   */
  drop: 'terminal:drop',
} as const;

/**
 * The page's key input has a half in each world (src/preload/key-input.ts, and the shim
 * src/shims/key-input.ts): its element, and the event that carries what it sends.
 */
export const keyInputNames = { element: 'zm-input', event: 'zm-input' } as const;

/**
 * What can change while the app runs, read on every load of the page, so a page that loads
 * again (a reconnect) starts with the current ones, as 0.2's reinstalled scripts do.
 */
export interface TerminalValues { fontDelta: number; previewMode: PreviewMode }

export const defaultTerminalValues: TerminalValues = { fontDelta: 0, previewMode: 'automatic' };

/** main's answer to `values`, or the defaults for anything missing or of the wrong kind. */
export function terminalValues(raw: unknown): TerminalValues {
  if (typeof raw !== 'object' || raw === null) return defaultTerminalValues;
  const { fontDelta, previewMode } = raw as Record<string, unknown>;
  return {
    fontDelta: typeof fontDelta === 'number' && Number.isInteger(fontDelta) ? fontDelta : defaultTerminalValues.fontDelta,
    previewMode: previewModes.find((m) => m === previewMode) ?? defaultTerminalValues.previewMode,
  };
}

/**
 * A host's partition: in memory, one per host, since every host's web server is on 127.0.0.1
 * and cookies ignore ports.
 */
export const hostPartition = (hostID: string): string => `host-${hostID.toLowerCase()}`;

// Main's side of a terminal's page (0.2's TerminalPool), decided here so it can be checked.

/** A session's page on its host's web server, through the tunnel. */
export const sessionURL = (port: number, name: string): string => `http://127.0.0.1:${String(port)}/${urlPathComponent(name)}`;

/** A view this big can hold a terminal: zellij measures the page as it joins (0.2's `isUsable`). */
export const usableTerminal = (r: { width: number; height: number }): boolean => r.width >= 120 && r.height >= 60;

/** What to do with a main-frame load in a terminal's view (0.2's `decidePolicyFor`). */
export type Navigation =
  /** The app's own load of the session's page. */
  | { kind: 'allow' }
  /** The web client's session picker asked for another session: this view stays, that one opens beside it. */
  | { kind: 'switch'; to: string }
  /** The picker's own page, or something else of the web server's: nothing to load. */
  | { kind: 'cancel' }
  /** The page reloading itself, as zellij's client does after its connection drops: only while the session runs. */
  | { kind: 'reload' }
  /** Not the app's page. Links go to the browser through `open`, never by the page leaving. */
  | { kind: 'leave' };

export function navigation(url: string, o: { port: number; name: string; appLoad: boolean }): Navigation {
  // By hand: src/core has no URL. The app's own pages are only ever this shape.
  const m = /^http:\/\/127\.0\.0\.1:(\d+)(\/[^?#]*)?(?:[?#].*)?$/.exec(url);
  if (m?.[1] !== String(o.port)) return { kind: 'leave' };
  const path = m[2] ?? '/';
  const last = path === '/' ? '' : path.slice(path.lastIndexOf('/') + 1);
  let target: string;
  try { target = decodeURIComponent(last); } catch { return { kind: 'cancel' }; }
  if (target !== o.name) return target === '' ? { kind: 'cancel' } : { kind: 'switch', to: target };
  return o.appLoad ? { kind: 'allow' } : { kind: 'reload' };
}

/** Where a link from a terminal goes: web pages and mail to the browser, file links to the viewer. */
export function linkTarget(text: string): { kind: 'browser'; url: string } | { kind: 'file'; path: string } | null {
  const t = text.trim();
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(t)?.[1]?.toLowerCase();
  switch (scheme) {
    case 'http': case 'https': return /^https?:\/\/[^\s/?#]+/i.test(t) ? { kind: 'browser', url: t } : null;
    case 'mailto': return { kind: 'browser', url: t };
    case 'file': {
      // OSC 8 file links name a host (this Mac's name, or the remote's): the path is the session's host's.
      const m = /^file:(?:\/\/[^/?#]*)?([^?#]*)/i.exec(t);
      let path: string;
      try { path = decodeURIComponent(m?.[1] ?? ''); } catch { return null; }
      return path.startsWith('/') ? { kind: 'file', path } : null;
    }
    default: return null;
  }
}

/** A path the page found on screen (`PathHit`), as it sends it. */
export interface PageHit { path: string; line: number | null; dir: boolean }

/**
 * What zellij's page tells main, checked: the page is the web server's, so nothing it sends is
 * taken on trust. Unknown or malformed messages are null.
 */
export type TerminalMessage =
  | { kind: 'copy'; text: string }
  | { kind: 'open'; link: string }
  | { kind: 'openPath'; hit: PageHit }
  | { kind: 'pathMenu'; hit: PageHit }
  | { kind: 'switched'; to: string }
  | { kind: 'refused' }
  | { kind: 'log'; level: string; text: string }
  | { kind: 'cell'; width: number; height: number };

function pageHit(x: unknown): PageHit | null {
  if (typeof x !== 'object' || x === null) return null;
  const { path, line, dir } = x as Record<string, unknown>;
  if (typeof path !== 'string' || !path.startsWith('/')) return null;
  return { path, line: typeof line === 'number' && Number.isInteger(line) && line > 0 ? line : null, dir: dir === true };
}

export function terminalMessage(body: unknown): TerminalMessage | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as Record<string, unknown>;
  if (typeof b.copy === 'string') return { kind: 'copy', text: b.copy };
  if (typeof b.open === 'string') return { kind: 'open', link: b.open };
  if ('openPath' in b) { const hit = pageHit(b.openPath); return hit === null ? null : { kind: 'openPath', hit }; }
  if ('pathMenu' in b) { const hit = pageHit(b.pathMenu); return hit === null ? null : { kind: 'pathMenu', hit }; }
  if (typeof b.switched === 'string' && b.switched !== '') return { kind: 'switched', to: b.switched };
  if (b.refused === true) return { kind: 'refused' };
  if (typeof b.log === 'string') return { kind: 'log', level: b.log.slice(0, 20), text: typeof b.text === 'string' ? b.text.slice(0, 2000) : '' };
  if (Array.isArray(b.cell) && b.cell.length === 2) {
    const [w, h] = b.cell as unknown[];
    if (typeof w === 'number' && typeof h === 'number' && w > 2 && h > 4) return { kind: 'cell', width: w, height: h };
  }
  return null;
}

/** The cell size in a logged socket address (`…/ws/terminal/…cell_width=8.4…cell_height=17`), as 0.2 read it. */
export function cellFromLog(level: string, text: string): { width: number; height: number } | null {
  if (level !== 'ws' || !text.startsWith('open ') || !text.includes('/ws/terminal/')) return null;
  const n = (k: string) => { const m = new RegExp(`${k}=([0-9.]+)`).exec(text); return m?.[1] === undefined ? null : Number(m[1]); };
  const w = n('cell_width'), h = n('cell_height');
  return w !== null && h !== null && w > 2 && h > 4 ? { width: w, height: h } : null;
}

/** A row of words a page asks about, as main takes it. */
export interface PathRequest { row: number; tokens: { text: string; column: number; fileLink: boolean }[]; pane?: number }

/**
 * A row of words the page asks about (`zmpath`), checked and capped at 40 words as 0.2 did.
 * `pane`: the pane the row is in, taken only from the app's own page (`ownPage`); zellij's page
 * has one terminal for all its panes.
 */
export function pathRequest(body: unknown, ownPage = false): PathRequest | null {
  if (typeof body !== 'object' || body === null) return null;
  const { row, tokens, pane } = body as Record<string, unknown>;
  if (typeof row !== 'number' || !Number.isInteger(row) || !Array.isArray(tokens)) return null;
  const out: { text: string; column: number; fileLink: boolean }[] = [];
  for (const t of tokens.slice(0, 40) as unknown[]) {
    if (typeof t !== 'object' || t === null) continue;
    const { text, col, fileLink } = t as Record<string, unknown>;
    if (typeof text === 'string' && text.length <= 4096 && typeof col === 'number' && Number.isInteger(col)) out.push({ text, column: col, fileLink: fileLink === true });
  }
  const named = ownPage && typeof pane === 'number' && Number.isInteger(pane) && pane >= 0 && pane <= 0xffffffff;
  return named ? { row, tokens: out, pane } : { row, tokens: out };
}

/** The columns and rows a session's terminal will have in an area (Turn On Sharing's size, 0.2's `terminalGrid`). */
export function terminalGrid(area: { width: number; height: number } | null, cell: { width: number; height: number }): { cols: number; rows: number } {
  if (area === null || area.width <= 100 || area.height <= 60) return { cols: 120, rows: 36 };
  return { cols: Math.max(40, Math.floor(area.width / cell.width)), rows: Math.max(10, Math.floor(area.height / cell.height)) };
}

/** Calls into the page's world that main makes. */
export const pageCalls = {
  fontDelta: (n: number): string => `window.__zmSetFontDelta && window.__zmSetFontDelta(${String(Math.trunc(n))})`,
  resizeHold: (on: boolean): string => `window.__zmResizeHold && window.__zmResizeHold(${on ? 'true' : 'false'})`,
  paste: (text: string): string => `window.term && window.term.paste(${JSON.stringify(text)})`,
  cursor: 'window.__zmCursor ? window.__zmCursor() : null',
  screenPaths: 'window.__zmScreenPaths ? window.__zmScreenPaths() : []',
} as const;

/** What `__zmScreenPaths` gave (Open File's list): each row checked as a `zmpath` request, at most 200 rows. */
export function screenRows(raw: unknown, ownPage = false): PathRequest[] {
  if (!Array.isArray(raw)) return [];
  return (raw as unknown[]).slice(0, 200).flatMap((r) => {
    const x = pathRequest(r, ownPage);
    return x === null || x.tokens.length === 0 ? [] : [x];
  });
}
