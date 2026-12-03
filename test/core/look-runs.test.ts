// Reads and searches together (src/core/look-runs.ts): which items make a run, and its line.

import { describe, expect, test } from 'vitest';
import { makeItem, type Item, type ItemStatus, type Look } from '../../src/core/conversation';
import { lookRuns, looksLine } from '../../src/core/look-runs';

const look = (kind: Look['kind'], name: string): Look => ({ kind, name });
const cmd = (id: string, looks?: Look[], status: ItemStatus = 'done'): Item =>
  makeItem(id, { kind: 'command', command: id, cwd: '/p', output: '', exitCode: 0, ...(looks === undefined ? {} : { looks }) }, status);
const tool = (id: string, looks?: Look[], status: ItemStatus = 'done'): Item =>
  makeItem(id, { kind: 'tool', name: id, detail: '', output: '', ...(looks === undefined ? {} : { looks }) }, status);
const said = (id: string): Item => makeItem(id, { kind: 'agent', text: id }, 'done');
const thought = (id: string): Item => makeItem(id, { kind: 'reasoning', text: id }, 'done');
/** The parts as "id" for an item alone, "[a b: line]" for a run. */
const parts = (items: Item[]) => lookRuns(items).map((p) => (p.kind === 'item' ? p.item.id : `[${p.items.map((i) => i.id).join(' ')}: ${p.line}]`));

describe('looksLine', () => {
  test('one look says what it was', () => {
    expect(looksLine([look('read', '/p/src/parse.ts')])).toBe('Read parse.ts');
    expect(looksLine([look('search', 'TODO')])).toBe('Searched for “TODO”');
    expect(looksLine([look('list', 'src')])).toBe('Listed src');
    expect(looksLine([look('fetch', 'https://example.com')])).toBe('Fetched https://example.com');
    expect(looksLine([look('read', '')])).toBe('Read a file');
    // On one line, held to a length.
    expect(looksLine([look('search', 'a\n  b')])).toBe('Searched for “a b”');
    expect(looksLine([look('search', 'x'.repeat(200))])).toBe(`Searched for “${'x'.repeat(79)}…”`);
    // Its controls and bidi marks shown, not obeyed: the line stands for the command.
    expect(looksLine([look('read', '/a/\u202egnp.exe')])).toBe('Read ⟨U+202E⟩gnp.exe');
    // Not cut inside a character.
    expect(looksLine([look('search', `${'x'.repeat(78)}😀😀`)])).toBe(`Searched for “${'x'.repeat(78)}…”`);
    expect([looksLine([look('search', '')]), looksLine([look('list', '')])]).toEqual(['Searched', 'Listed a folder']);
  });

  test('more: how many of each, a file read twice once', () => {
    expect(looksLine([look('read', '/a'), look('read', '/b'), look('read', '/a'), look('search', 'x'), look('search', 'y')])).toBe('Read 2 files, 2 searches');
    expect(looksLine([look('search', 'x'), look('list', '.'), look('fetch', 'u'), look('fetch', 'v')])).toBe('1 search, 1 listing, 2 fetches');
    expect(looksLine([look('read', '/p/a.ts'), look('read', '/p/a.ts'), look('search', 'x')])).toBe('Read a.ts, 1 search');
    expect(looksLine([look('read', ''), look('read', '')])).toBe('Read 2 files');
    expect(looksLine([look('list', 'a'), look('list', 'b')])).toBe('2 listings');
  });
});

describe('lookRuns', () => {
  test('a run of looks is one part; anything else ends it', () => {
    const r = (x: Look) => [x];
    expect(parts([said('a'), cmd('c1', r(look('read', '/a'))), tool('t1', r(look('search', 'x'))), said('b'), cmd('c2', r(look('read', '/b'))), cmd('c3')])).toEqual([
      'a', '[c1 t1: Read a, 1 search]', 'b', '[c2: Read b]', 'c3',
    ]);
  });

  test('thinking between looks is in the run; after its last, it isn’t', () => {
    expect(parts([cmd('c1', [look('read', '/a')]), thought('r1'), cmd('c2', [look('read', '/b')]), thought('r2'), said('a')])).toEqual([
      '[c1 r1 c2: Read 2 files]', 'r2', 'a',
    ]);
    expect(parts([thought('r0'), cmd('c1', [look('read', '/a')])])).toEqual(['r0', '[c1: Read a]']);
  });

  test('one declined is on its own; one failed (a search that found nothing) is in the run, counted', () => {
    const p = lookRuns([cmd('c1', [look('search', 'x')], 'failed'), cmd('c2', [look('read', '/a')], 'running'), cmd('c3', [look('read', '/b')], 'declined')]);
    expect(p.map((x) => (x.kind === 'item' ? x.item.id : { ids: x.items.map((i) => i.id), failed: x.failed, running: x.running, id: x.id }))).toEqual([
      { ids: ['c1', 'c2'], failed: 1, running: true, id: 'c1' }, 'c3',
    ]);
  });

  test('a command with no looks, or none said, is a command; a file change ends a run', () => {
    const change = makeItem('f', { kind: 'fileChange', changes: [] }, 'done');
    expect(parts([cmd('c1', []), cmd('c2', [look('read', '/a')]), change, tool('t1')])).toEqual(['c1', '[c2: Read a]', 'f', 't1']);
    expect(parts([])).toEqual([]);
  });
});
