// Which words a terminal shows are paths on its host, for hover previews and clicks. The page
// sends the words of some rows with their columns; the host checks the candidates in one
// round trip (`existScript`).
//
// A relative path is tried in the folders of the panes at its spot (focused and floating
// first), or of the pane its row names, then the session's folder, then the other panes'
// folders.

import { abbreviate, expand } from './session-name';
import { hasPrefix, same } from './text';
import { appendingPathComponent, standardizingPath } from './ns-path';
import { foldersAt, pathToken, pathTokenFromFileURL, type PaneSpot, type PathToken } from './viewer';

/** A word on screen, or an OSC 8 file link (`fileLink`, `text` its URI) whose label is there. */
export interface ScreenToken { text: string; column: number; fileLink?: boolean }
/** A row's words. `pane`: the pane they are in, which the app's own page names (`PaneSpot.pane`). */
export interface ScreenRow { row: number; tokens: readonly ScreenToken[]; pane?: number }

/** A path to check: for the `token`th word of the `row`th row given. */
export interface PathTry { row: number; token: number; path: string }

export interface PathTries {
  tries: PathTry[];
  /** Each row's words as parsed (path, line, column), by the row's index. */
  parsed: Map<number, PathToken[]>;
}

/** At most this many folders are tried for one relative path. */
const foldersPerPath = 6;

/**
 * The paths to check, rows in the order given. Stops before passing `limit`, so a screen full
 * of words can't make the host check thousands.
 */
export function pathTries(rows: readonly ScreenRow[], spots: readonly PaneSpot[], sessionFolder: string | null, home: string, limit = 600): PathTries {
  const tries: PathTry[] = [];
  const parsed = new Map<number, PathToken[]>();
  for (const [ri, r] of rows.entries()) {
    const tokens: PathToken[] = [];
    for (const [i, t] of r.tokens.entries()) {
      const token = t.fileLink === true ? pathTokenFromFileURL(t.text) : pathToken(t.text);
      tokens.push(token ?? { path: '', line: null, column: null });
      if (token === null) continue;
      const paths = candidates(token.path, t.column, r.row, spots, sessionFolder, home, r.pane);
      if (tries.length + paths.length > limit) { parsed.set(ri, tokens); return { tries, parsed }; }
      for (const path of paths) tries.push({ row: ri, token: i, path });
    }
    parsed.set(ri, tokens);
  }
  return { tries, parsed };
}

function candidates(p: string, column: number, row: number, spots: readonly PaneSpot[], sessionFolder: string | null, home: string, pane: number | undefined): string[] {
  if (hasPrefix(p, '/')) return [p];
  if (p === '~' || hasPrefix(p, '~/')) return [expand(p, home)];
  const folders = foldersAt(column, row, spots, pane);
  if (sessionFolder !== null && !folders.some((f) => same(f, sessionFolder))) folders.splice(Math.min(1, folders.length), 0, sessionFolder);
  if (folders.length === 0) folders.push(home);
  const rel = hasPrefix(p, './') ? p.slice(2) : p;
  return folders.slice(0, foldersPerPath).map((f) => appendingPathComponent(f, rel));
}

/** A word that is a path on the host. */
export interface PathHit {
  row: number;
  index: number;
  path: string;
  dir: boolean;
  display: string;
  line?: number;
  column?: number;
}

/**
 * The paths that exist, from `existScript`'s "INDEX d|f" lines: for each word the first folder
 * it was found in, in screen order.
 */
export function pathHits(output: string, t: PathTries, rows: readonly ScreenRow[], home: string): PathHit[] {
  const best = new Map<string, { row: number; token: number; path: string; dir: boolean }>();
  for (const line of output.split('\n')) {
    const parts = line.split(' ').filter((s) => s !== '');
    if (parts.length !== 2) continue;
    const k = Number(parts[0]);
    const hit = Number.isInteger(k) ? t.tries[k] : undefined;
    if (hit === undefined) continue;
    const key = `${String(hit.row)} ${String(hit.token)}`;
    if (!best.has(key)) best.set(key, { row: hit.row, token: hit.token, path: standardizingPath(hit.path), dir: parts[1] === 'd' });
  }
  return [...best.values()].sort((a, b) => a.row - b.row || a.token - b.token).map((h) => {
    const out: PathHit = { row: rows[h.row]?.row ?? 0, index: h.token, path: h.path, dir: h.dir, display: abbreviate(h.path, home) };
    const token = t.parsed.get(h.row)?.[h.token];
    if (token !== undefined && token.line !== null) out.line = token.line;
    if (token !== undefined && token.column !== null) out.column = token.column;
    return out;
  });
}
