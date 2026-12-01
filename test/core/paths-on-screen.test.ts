import { describe, expect, test } from 'vitest';
import * as P from '../../src/core/paths-on-screen';
import type { PaneSpot } from '../../src/core/viewer';
import { appendingPathComponent } from '../../src/core/ns-path';

const spot = (x: number, cwd: string | null, focused = false): PaneSpot => ({ x, y: 1, width: 100, height: 40, cwd, focused, floating: false });
const spots = [spot(0, '/h/a'), spot(100, '/h/b', true)];
const row = (r: number, ...words: [string, number][]): P.ScreenRow => ({ row: r, tokens: words.map(([text, column]) => ({ text, column })) });

describe('the paths to check for the words on screen', () => {
  test('absolute and ~ paths as they are; relative ones in the pane, the session, then the other panes', () => {
    const t = P.pathTries([row(5, ['/etc/hosts:3', 0], ['~/x', 10], ['./src/a.ts', 20])], spots, '/h/proj', '/h');
    expect(t.tries).toEqual([
      { row: 0, token: 0, path: '/etc/hosts' },
      { row: 0, token: 1, path: '/h/x' },
      { row: 0, token: 2, path: '/h/a/src/a.ts' },
      { row: 0, token: 2, path: '/h/proj/src/a.ts' },
      { row: 0, token: 2, path: '/h/b/src/a.ts' },
    ]);
    expect(t.parsed.get(0)?.[0]).toEqual({ path: '/etc/hosts', line: 3, column: null });
  });
  test("the session's folder isn't tried twice", () => {
    expect(P.pathTries([row(5, ['a', 0])], spots, '/h/a', '/h').tries.map((t) => t.path)).toEqual(['/h/a/a', '/h/b/a']);
  });
  test('no panes and no session folder: the home folder', () => {
    expect(P.pathTries([row(0, ['a', 0])], [], null, '/h').tries.map((t) => t.path)).toEqual(['/h/a']);
  });
  test('six folders at most for one word', () => {
    const many = Array.from({ length: 9 }, (_, i) => spot(i * 10, `/f${String(i)}`));
    expect(P.pathTries([row(5, ['a', 0])], many, null, '/h').tries).toHaveLength(6);
  });
  test('it stops before the limit, rows given first tried first', () => {
    const t = P.pathTries([row(1, ['/a', 0], ['/b', 5]), row(2, ['/c', 0])], [], null, '/h', 2);
    expect(t.tries.map((x) => x.path)).toEqual(['/a', '/b']);
    expect(t.parsed.has(1)).toBe(true);
  });
  test('appending a name as NSString does', () => {
    expect([appendingPathComponent('/', 'a'), appendingPathComponent('/h/', 'a'), appendingPathComponent('', 'a')]).toEqual(['/a', '/h/a', 'a']);
  });
});

describe('an OSC 8 file link among the words', () => {
  test('is checked at the path it names, with no line, and keeps its place among the words', () => {
    const rows: P.ScreenRow[] = [{ row: 3, tokens: [
      { text: 'file:///docs/user%20guide.html', column: 2, fileLink: true },
      { text: 'https://example.test/x.md', column: 9, fileLink: true },
      { text: 'notes.md:42', column: 20 },
    ] }];
    const t = P.pathTries(rows, [], '/w', '/h');
    expect(t.tries).toEqual([{ row: 0, token: 0, path: '/docs/user guide.html' }, { row: 0, token: 2, path: '/w/notes.md' }]);
    expect(P.pathHits('0 f\n1 f\n', t, rows, '/h')).toEqual([
      { row: 3, index: 0, path: '/docs/user guide.html', dir: false, display: '/docs/user guide.html' },
      { row: 3, index: 2, path: '/w/notes.md', dir: false, display: '/w/notes.md', line: 42 },
    ]);
  });
  test("a word that only looks like a link's URI is a word", () => {
    expect(P.pathTries([row(0, ['file:///etc/hosts', 0])], [], null, '/h').tries.map((x) => x.path)).toEqual(['/h/file:///etc/hosts']);
  });
});

describe('the paths that exist', () => {
  const rows = [row(7, ['src/a.ts:12:3', 0], ['nope', 20]), row(9, ['~/x/../y', 0])];
  const t = P.pathTries(rows, spots, null, '/h');
  test('the first folder it was found in, in screen order, with its line and column', () => {
    const second = t.tries.findIndex((x) => x.path === '/h/b/src/a.ts');
    const home = t.tries.findIndex((x) => x.path === '/h/x/../y');
    const out = `${String(home)} d\n${String(second)} f\njunk\n99 f\n`;
    expect(P.pathHits(out, t, rows, '/h')).toEqual([
      { row: 7, index: 0, path: '/h/b/src/a.ts', dir: false, display: '~/b/src/a.ts', line: 12, column: 3 },
      { row: 9, index: 0, path: '/h/y', dir: true, display: '~/y' },
    ]);
  });
  test('nothing found', () => { expect(P.pathHits('', t, rows, '/h')).toEqual([]); });
});
