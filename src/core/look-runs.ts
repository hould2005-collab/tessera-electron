// Reads and searches together (M6): a run of a turn's commands and tool calls that only look
// (read files, list folders, search, fetch pages) is one row, "Read 4 files, 2 searches", which
// opens to them. Codex says what a command does (`commandActions`), ACP a tool call's kind.

import type { Item, Look } from './conversation';
import { visibleControls } from './conversation-page';

export interface LookRun {
  kind: 'looks';
  /** Its first item's id, for a key. */
  id: string;
  /** Its looks, and any thinking between them, in order. */
  items: Item[];
  line: string;
  running: boolean;
  /** How many of them failed: a search that finds nothing fails as a command. */
  failed: number;
}

export type TurnPart = { kind: 'item'; item: Item } | LookRun;

/** An item's looks, when all it does is look and it wasn't declined. One with pictures is a row of its own, in view. */
function looksOf(i: Item): Look[] | null {
  if ((i.kind !== 'command' && i.kind !== 'tool') || i.looks === undefined || i.looks.length === 0) return null;
  if (i.kind === 'tool' && (i.pictures?.length ?? 0) > 0) return null;
  return i.status === 'declined' ? null : i.looks;
}

/** The end of a path, for a line: "parse.ts". */
const baseName = (p: string): string => p.replace(/\/+$/, '').split('/').at(-1) ?? p;

/**
 * A name in a line: on one line, not so long it pushes the rest out, and its controls and bidi
 * marks shown, not obeyed: the line stands for the command until the run is opened.
 */
function inLine(s: string): string {
  const one = s.replace(/\s+/g, ' ').trim();
  if (one.length <= 80) return visibleControls(one);
  let end = 79;
  const c = one.charCodeAt(end - 1);
  if (c >= 0xd800 && c <= 0xdbff) end -= 1;
  return `${visibleControls(one.slice(0, end))}…`;
}

const plural = (n: number, one: string, many: string): string => `${String(n)} ${n === 1 ? one : many}`;

/**
 * "Read parse.ts", "Searched for “TODO”", or for more than one, "Read 4 files, 2 searches, 1
 * listing, 1 fetch": files counted once however often read, one file by its name.
 */
export function looksLine(looks: readonly Look[]): string {
  const only = looks.length === 1 ? looks[0] : undefined;
  if (only !== undefined) {
    const name = inLine(only.kind === 'read' ? baseName(only.name) : only.name);
    switch (only.kind) {
      case 'read': return name === '' ? 'Read a file' : `Read ${name}`;
      case 'list': return name === '' ? 'Listed a folder' : `Listed ${name}`;
      case 'search': return name === '' ? 'Searched' : `Searched for “${name}”`;
      case 'fetch': return name === '' ? 'Fetched a page' : `Fetched ${name}`;
    }
  }
  const of = (k: Look['kind']) => looks.filter((l) => l.kind === k);
  const reads = of('read');
  const named = [...new Set(reads.filter((l) => l.name !== '').map((l) => l.name))];
  const files = named.length + reads.filter((l) => l.name === '').length;
  const one = files === 1 && named[0] !== undefined ? inLine(baseName(named[0])) : '';
  const parts = [
    files === 0 ? '' : one !== '' ? `Read ${one}` : `Read ${plural(files, 'file', 'files')}`,
    of('search').length === 0 ? '' : plural(of('search').length, 'search', 'searches'),
    of('list').length === 0 ? '' : plural(of('list').length, 'listing', 'listings'),
    of('fetch').length === 0 ? '' : plural(of('fetch').length, 'fetch', 'fetches'),
  ].filter((p) => p !== '');
  const line = parts.join(', ');
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/**
 * A turn's items, its runs of looks each one part: from a look to the last look after it with
 * only looks and thinking between. Thinking after a run's last look isn't in it.
 */
export function lookRuns(items: readonly Item[]): TurnPart[] {
  const parts: TurnPart[] = [];
  let run: Item[] = [];
  let thinking: Item[] = [];
  const close = (): void => {
    if (run.length > 0) {
      const looks = run.flatMap((i) => looksOf(i) ?? []);
      parts.push({
        kind: 'looks', id: run[0]?.id ?? '', items: run, line: looksLine(looks),
        running: run.some((i) => i.status === 'running'), failed: run.filter((i) => i.status === 'failed').length,
      });
    }
    for (const t of thinking) parts.push({ kind: 'item', item: t });
    run = [];
    thinking = [];
  };
  for (const i of items) {
    if (looksOf(i) !== null) {
      run.push(...thinking, i);
      thinking = [];
    } else if (i.kind === 'reasoning' && run.length > 0) {
      thinking.push(i);
    } else {
      close();
      parts.push({ kind: 'item', item: i });
    }
  }
  close();
  return parts;
}
