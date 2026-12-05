import { describe, expect, test } from 'vitest';
import * as S from '../../src/core/sidebar';
import type { SessionItem } from '../../src/core/store-rules';
import { GPU, MAC, agent, host, session, snapshot } from './snapshot-fixture';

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
  test('a conversation’s line goes by its agent alone, so its title has the room; its tooltip keeps the full words', () => {
    const tab = agent({ paneID: -2, agent: 'agy', title: 'Antigravity conversation', label: 'Fix the rows', tabName: '', message: 'Turn complete' });
    const pane = agent({ paneID: 7, agent: 'codex', topic: 'Split the routes', tabName: 'refactor' });
    expect([S.lineName(tab), S.lineName(agent({ paneID: -1, agent: 'codex', title: 'Codex conversation' })), S.lineName(pane)])
      .toEqual(['Antigravity', 'Codex', 'Codex']);
    expect(S.lineHelp(tab)).toBe('Antigravity conversation · Fix the rows\nTurn complete');
    // Its name for assistive tools starts with what is shown.
    expect([S.lineLabel(tab), S.lineLabel({ ...tab, label: '' }), S.lineLabel({ ...pane, label: 'tests' })])
      .toEqual(['Antigravity · Fix the rows, conversation', 'Antigravity, conversation', 'Codex · tests']);
    expect(S.lineHelp({ ...tab, label: '', message: '' })).toBe('Antigravity conversation');
    // A pane's as before: what it works on, what it said, its zellij tab.
    expect(S.lineHelp(pane)).toBe('Split the routes\ntab “refactor”');
    // Waiting on you names it in full.
    expect(S.inboxHeadline(tab.title, 'needsYou')).toBe('Antigravity conversation needs you');
  });
});

describe("a session's agents", () => {
  const panes = [agent({ paneID: 2, agent: 'claude' }), agent({ paneID: -1, agent: 'codex' })];
  test('while it runs, its panes and its agent tabs; else its agent tabs only, which need the host, not zellij', () => {
    expect(S.sessionAgents(session(MAC, '~/x', 'running', { agents: panes })).map((a) => a.paneID)).toEqual([2, -1]);
    expect(S.sessionAgents(session(MAC, '~/x', 'exited', { agents: panes })).map((a) => a.paneID)).toEqual([-1]);
    expect(S.sessionAgents(session(MAC, '~/x', 'closed', { agents: panes })).map((a) => a.paneID)).toEqual([-1]);
  });
  test('a click on the selected row showing a conversation brings its terminal back; else it selects', () => {
    const r = session(MAC, '~/x', 'running', { shownTab: 1 });
    expect(S.sessionClick(r, true)).toEqual({ kind: 'showAgentTab', ref: r.ref, number: null });
    expect(S.sessionClick(r, false)).toEqual({ kind: 'select', ref: r.ref });
    expect(S.sessionClick({ ...r, shownTab: null }, true)).toEqual({ kind: 'select', ref: r.ref });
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
  test("moved among those shown; one not shown keeps its place, so it's back where it was", () => {
    const off = { host: B, name: 'off' }, a = { host: A, name: 'a' }, b = { host: A, name: 'b' }, c = { host: A, name: 'c' };
    expect(S.moveFavourite([a, off, b, c], [a, b, c], 2, 0)).toEqual([c, off, a, b]);
    expect(S.moveFavourite([off, a, b], [a, b], 0, 1)).toEqual([off, b, a]);
    expect(S.moveFavourite([a, b], [a, b], 5, 0)).toEqual([a, b]);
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

describe('a drop in the sidebar', () => {
  const fav = { ...session(GPU, 'f'), favourite: true };
  const s = snapshot({
    favourites: [fav.ref, { host: MAC, name: 'm' }],
    hosts: [
      host(MAC, 'This Mac', [session(MAC, 'a'), { ...session(MAC, 'm'), favourite: true }, session(MAC, 'b'), session(MAC, 'c')]),
      host(GPU, 'gpu', [session(GPU, 'x'), fav, session(GPU, 'y')]),
    ],
  });
  const row = (host: string, name: string): S.Dragged => ({ kind: 'session', ref: { host, name } });
  test("the place a pointer is before: by the rows' middles", () => {
    expect([0, 9, 10, 25, 31, 99].map((y) => S.insertionIndex([10, 30, 50], y))).toEqual([0, 0, 1, 1, 2, 3]);
    expect(S.insertionIndex([], 5)).toBe(0);
  });
  test("within a host's list (as shown: without its favourites)", () => {
    expect(S.dropIntents(row(MAC, 'a'), { kind: 'host', host: MAC, index: 3 }, s)).toEqual([{ kind: 'moveSession', host: MAC, from: 0, to: 2 }]);
    expect(S.dropIntents(row(MAC, 'c'), { kind: 'host', host: MAC, index: 0 }, s)).toEqual([{ kind: 'moveSession', host: MAC, from: 2, to: 0 }]);
    // Where it was: just before itself, or just after.
    expect(S.dropIntents(row(MAC, 'b'), { kind: 'host', host: MAC, index: 1 }, s)).toEqual([]);
    expect(S.dropIntents(row(MAC, 'b'), { kind: 'host', host: MAC, index: 2 }, s)).toEqual([]);
  });
  test('onto another host: nothing', () => {
    expect(S.dropIntents(row(MAC, 'a'), { kind: 'host', host: GPU, index: 0 }, s)).toEqual([]);
    expect(S.dropIntents(row(GPU, 'f'), { kind: 'host', host: MAC, index: 0 }, s)).toEqual([]);
  });
  test('into Favourites: a session becomes one there; a favourite moves among them', () => {
    expect(S.dropIntents(row(GPU, 'x'), { kind: 'favourites', index: 1 }, s)).toEqual([{ kind: 'favourite', ref: { host: GPU, name: 'x' }, on: true, at: 1 }]);
    expect(S.dropIntents(row(GPU, 'f'), { kind: 'favourites', index: 2 }, s)).toEqual([{ kind: 'moveFavourite', from: 0, to: 1 }]);
    expect(S.dropIntents(row(MAC, 'm'), { kind: 'favourites', index: 0 }, s)).toEqual([{ kind: 'moveFavourite', from: 1, to: 0 }]);
    expect(S.dropIntents(row(GPU, 'f'), { kind: 'favourites', index: 1 }, s)).toEqual([]);
  });
  test("a favourite dropped in its host's list leaves Favourites and goes where it was dropped", () => {
    // Once it leaves, This Mac's list is a m b c: m is at 1.
    expect(S.dropIntents(row(MAC, 'm'), { kind: 'host', host: MAC, index: 3 }, s)).toEqual([
      { kind: 'favourite', ref: { host: MAC, name: 'm' }, on: false }, { kind: 'moveSession', host: MAC, from: 1, to: 3 },
    ]);
    expect(S.dropIntents(row(MAC, 'm'), { kind: 'host', host: MAC, index: 1 }, s)).toEqual([{ kind: 'favourite', ref: { host: MAC, name: 'm' }, on: false }]);
  });
  test('a host among the hosts, and nowhere else', () => {
    expect(S.dropIntents({ kind: 'host', host: MAC }, { kind: 'hosts', index: 2 }, s)).toEqual([{ kind: 'moveHost', from: 0, to: 1 }]);
    expect(S.dropIntents({ kind: 'host', host: GPU }, { kind: 'hosts', index: 0 }, s)).toEqual([{ kind: 'moveHost', from: 1, to: 0 }]);
    expect(S.dropIntents({ kind: 'host', host: GPU }, { kind: 'hosts', index: 1 }, s)).toEqual([]);
    expect(S.dropIntents({ kind: 'host', host: GPU }, { kind: 'favourites', index: 0 }, s)).toEqual([]);
    expect(S.dropIntents(row(MAC, 'a'), { kind: 'hosts', index: 0 }, s)).toEqual([]);
  });
});

describe('⌘] ⌘[: the lines under a session in turn', () => {
  const lines = (shown: number[]) => [1, 2, -1, -2].map((paneID) => ({ paneID, shown: shown.includes(paneID) }));
  test('from the one on screen to the next and back, round from the end', () => {
    expect(S.agentStep(lines([1]), 1, null)).toBe(2);
    expect(S.agentStep(lines([2]), 1, null)).toBe(-1);
    // A conversation on screen: from its line.
    expect(S.agentStep(lines([-1]), 1, null)).toBe(-2);
    expect(S.agentStep(lines([-2]), 1, null)).toBe(1);
    expect(S.agentStep(lines([1]), -1, null)).toBe(-2);
    expect(S.agentStep(lines([-1]), -1, null)).toBe(2);
  });
  test('none on screen (a shell tab): the first, or going back the last', () => {
    expect(S.agentStep(lines([]), 1, null)).toBe(1);
    expect(S.agentStep(lines([]), -1, null)).toBe(-2);
  });
  test('agents split in one tab: the one last gone to is where a step goes on from', () => {
    expect(S.agentStep(lines([1, 2]), 1, null)).toBe(2);
    expect(S.agentStep(lines([1, 2]), 1, 2)).toBe(-1);
    expect(S.agentStep(lines([1, 2]), -1, 2)).toBe(1);
    // One that has gone since, or isn't on screen now, doesn't count.
    expect(S.agentStep(lines([1, 2]), 1, 9)).toBe(2);
    expect(S.agentStep(lines([1, 2]), 1, -1)).toBe(2);
  });
  test('nowhere to go: no lines, or only the one on screen', () => {
    expect(S.agentStep([], 1, null)).toBeNull();
    expect(S.agentStep([{ paneID: 3, shown: true }], 1, null)).toBeNull();
    expect(S.agentStep([{ paneID: 3, shown: false }], -1, null)).toBe(3);
  });
});
