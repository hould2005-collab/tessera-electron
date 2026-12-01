import { describe, expect, test } from 'vitest';
import * as S from '../../src/core/sidebar';
import type { SessionItem } from '../../src/core/store-rules';
import { GPU, MAC, host, session, snapshot } from './snapshot-fixture';

const A = 'A0B1C2D3-E4F5-4677-8899-AABBCCDDEEFF';
const B = '6F1C2D3E-0A1B-4C5D-8E9F-001122334455';
const it = (name: string): SessionItem => ({ name, displayPath: null, status: 'running', lastOpened: null });
const names = (items: readonly SessionItem[]): string[] => items.map((x) => x.name);

describe("the sidebar's words", () => {
  test.each([
    ['~/code/life-ops', 'life-ops', '~/code/'],
    ['~', '~', null],
    ['/', '/', null],
    ['/srv/a', 'a', '/srv/'],
    ['scratch', 'scratch', null],
    ['~/x/', '~/x/', '~/x/'],
  ])('%s: leaf %s, parent %s', (path, leaf, parent) => {
    expect(S.leaf(path)).toBe(leaf);
    expect(S.parent(path)).toBe(parent);
  });
  test('time since', () => {
    expect([0, 59_999, 60_000, 3_599_999, 3_600_000, 86_399_999, 86_400_000, -5].map(S.elapsed))
      .toEqual(['now', 'now', '1m', '59m', '1h', '23h', '1d', 'now']);
  });
  test('rows of a host that share a leaf show their parent', () => {
    const rows = [{ name: 'a', displayPath: '~/x/api' }, { name: 'b', displayPath: '~/y/api' }, { name: 'c', displayPath: '~/web' }];
    expect([...S.sharedLeaves(rows)]).toEqual(['api']);
  });
  test('Copy Path: the full path once the home is known', () => {
    expect(S.pathToCopy('~/x', '/home/me')).toBe('/home/me/x');
    expect(S.pathToCopy('~/x', '')).toBe('~/x');
    expect(S.pathToCopy('/srv/a', '')).toBe('/srv/a');
  });
  test('Waiting on you', () => {
    expect(S.inboxHeadline('Codex', 'needsYou')).toBe('Codex needs you');
    expect(S.inboxHeadline('Codex', 'failed')).toBe('Codex failed');
    expect(S.inboxHeadline('Codex', 'done')).toBe('Codex finished');
    expect(S.inboxPlace('Fix rows', 'x', '~/code/life-ops', 'gpu')).toBe('Fix rows · life-ops · gpu');
    expect(S.inboxPlace(null, 'scratch', null, 'gpu')).toBe('scratch · gpu');
  });
});

describe('the order', () => {
  const items = [it('a'), it('b'), it('c'), it('d')];
  test('nothing placed: as they came', () => { expect(names(S.ordered(A, items, []))).toEqual(['a', 'b', 'c', 'd']); });
  test('placed first, in their order; the rest after, as they came', () => {
    expect(names(S.ordered(A, items, [{ host: A, name: 'c' }, { host: B, name: 'a' }, { host: A, name: 'a' }, { host: A, name: 'gone' }])))
      .toEqual(['c', 'a', 'b', 'd']);
  });
  test('a drag places every row of that host; other hosts keep theirs', () => {
    const order = [{ host: B, name: 'x' }, { host: A, name: 'd' }];
    const next = S.moveSession(order, A, ['d', 'a', 'b', 'c'], 0, 2);
    expect(next).toEqual([{ host: B, name: 'x' }, { host: A, name: 'a' }, { host: A, name: 'b' }, { host: A, name: 'd' }, { host: A, name: 'c' }]);
    // A session started later goes after the ones placed.
    expect(names(S.ordered(A, [...items, it('e')], next))).toEqual(['a', 'b', 'd', 'c', 'e']);
  });
  test("a host's rows not shown (favourites) keep their places after the shown ones", () => {
    const next = S.moveSession([{ host: A, name: 'fav' }, { host: A, name: 'a' }], A, ['a', 'b'], 1, 0);
    expect(next).toEqual([{ host: A, name: 'b' }, { host: A, name: 'a' }, { host: A, name: 'fav' }]);
  });
  test('moving', () => {
    expect(S.moved(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(S.moved(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b']);
    expect(S.moved(['a', 'b', 'c'], 1, 9)).toEqual(['a', 'c', 'b']);
    expect(S.moved(['a', 'b', 'c'], 5, 0)).toEqual(['a', 'b', 'c']);
  });
});

describe('favourites', () => {
  const hosts = [{ id: A, items: [it('a'), it('b'), it('c')] }, { id: B, items: [it('a'), it('x')] }];
  test('first, across hosts, then each host without them; gone ones kept but not shown', () => {
    const favs = [{ host: B, name: 'x' }, { host: A, name: 'gone' }, { host: A, name: 'b' }];
    expect(S.shownFavourites(favs, hosts)).toEqual([{ host: B, name: 'x' }, { host: A, name: 'b' }]);
    expect(S.sidebarRefs(favs, hosts)).toEqual([
      { host: B, name: 'x' }, { host: A, name: 'b' }, { host: A, name: 'a' }, { host: A, name: 'c' }, { host: B, name: 'a' },
    ]);
  });
  test('added at a place, or moved there when it is one; removed', () => {
    const f = [{ host: A, name: 'a' }, { host: A, name: 'b' }];
    expect(S.addFavourite(f, { host: B, name: 'x' })).toEqual([...f, { host: B, name: 'x' }]);
    expect(S.addFavourite(f, { host: B, name: 'x' }, 0)).toEqual([{ host: B, name: 'x' }, ...f]);
    expect(S.addFavourite(f, { host: A, name: 'b' }, 0)).toEqual([{ host: A, name: 'b' }, { host: A, name: 'a' }]);
    expect(S.removeFavourite(f, { host: A, name: 'a' })).toEqual([{ host: A, name: 'b' }]);
    expect(S.isFavourite(f, { host: A, name: 'b' })).toBe(true);
    expect(S.isFavourite(f, { host: B, name: 'b' })).toBe(false);
  });
  test('a removed host, a deleted session', () => {
    const f = [{ host: A, name: 'a' }, { host: B, name: 'a' }];
    expect(S.withoutHost(f, A)).toEqual([{ host: B, name: 'a' }]);
    expect(S.withoutRef(f, { host: B, name: 'a' })).toEqual([{ host: A, name: 'a' }]);
  });
  test('kept in the settings as RecentSessions is: "HOST\\tname" lines', () => {
    const f = [{ host: A, name: 'a b' }, { host: B, name: '~∕x' }];
    expect(S.refLines(f)).toEqual([`${A}\ta b`, `${B}\t~∕x`]);
    expect(S.parseRefLines(S.refLines(f))).toEqual(f);
    expect(S.parseRefLines([`${A.toLowerCase()}\ta`, `${A}\ta`, 'nohost\tx', `${A}\t`, 7, null])).toEqual([{ host: A, name: 'a' }]);
    expect(S.parseRefLines('x')).toEqual([]);
    expect(S.parseRefLines(Array.from({ length: 600 }, (_, i) => `${A}\t${String(i)}`))).toHaveLength(S.refListLimit);
  });
});

test("a snapshot's order: favourites, then each host's others (⌘1–9's hints)", () => {
  const fav = { ...session(GPU, 'b'), favourite: true };
  const s = snapshot({
    favourites: [fav.ref],
    hosts: [host(MAC, 'This Mac', [session(MAC, 'a'), session(MAC, 'c')]), host(GPU, 'gpu', [session(GPU, 'a'), fav])],
  });
  expect(S.snapshotOrder(s).map((r) => `${r.host === MAC ? 'mac' : 'gpu'}:${r.name}`)).toEqual(['gpu:b', 'mac:a', 'mac:c', 'gpu:a']);
});
