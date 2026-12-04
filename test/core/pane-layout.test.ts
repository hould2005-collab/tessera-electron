// The tabs and splits of a hold session (src/core/pane-layout.ts): the blob hold keeps, the
// intents, hold's panes reconciled, and the geometry.
import { describe, expect, test } from 'vitest';
import * as L from '../../src/core/pane-layout';
import type { Layout, LayoutNode, LayoutTab } from '../../src/core/pane-layout';
import { utf8Decode, utf8Encode } from '../../src/core/utf8';

const p = (pane: number): LayoutNode => ({ pane });
const row = (...nodes: LayoutNode[]): LayoutNode => ({ axis: 'row', parts: nodes.map((node) => ({ share: 1, node })) });
const col = (...nodes: LayoutNode[]): LayoutNode => ({ axis: 'column', parts: nodes.map((node) => ({ share: 1, node })) });
const tab = (id: number, root: LayoutNode, more: Partial<LayoutTab> = {}): LayoutTab => ({ id, name: '', root, zoomed: null, ...more });
const lay = (...tabs: LayoutTab[]): Layout => ({ tabs, focus: null });
const area = { cols: 120, rows: 40 };
const ok = (c: L.Change) => {
  if (!c.ok) throw new Error(c.why);
  return c;
};
/** A tab's tree with its shares left out, to compare shapes. */
const shape = (n: LayoutNode): unknown => (L.isLeaf(n) ? n.pane : { [n.axis]: n.parts.map((x) => shape(x.node)) });
const blob = (o: unknown) => utf8Encode(JSON.stringify(o));

describe('the blob hold keeps', () => {
  const two = lay(tab(1, row(p(1), col(p(2), p(3))), { name: 'build' }), tab(4, p(9), { zoomed: null }));

  test('written and read back as it was, with the focus kept as a hint', () => {
    const l = { ...two, focus: { tab: 1, pane: 3 } };
    const b = L.writeLayout(l);
    expect(b === null ? null : (JSON.parse(utf8Decode(b)) as { v: unknown }).v).toBe(L.layoutVersion);
    expect(b === null ? null : L.readLayout(b)).toEqual({ kind: 'ok', layout: l });
  });

  test("nothing written yet; another app's newer form, never written over; one that can't be used", () => {
    expect(L.readLayout(new Uint8Array())).toEqual({ kind: 'none' });
    expect(L.readLayout(blob({ v: L.layoutVersion + 1, anything: true }))).toEqual({ kind: 'other' });
    const good = { v: 1, tabs: [{ id: 1, name: '', root: { pane: 1 }, zoomed: null }], focus: null };
    const broken = [
      'not json', '[]', '{}', JSON.stringify({ ...good, v: 0 }), JSON.stringify({ ...good, v: '1' }), JSON.stringify({ ...good, tabs: [] }),
      // A pane twice, in two tabs or one; a tab id twice; no id; a share that isn't one; a split of nothing; an axis that isn't one.
      JSON.stringify({ ...good, tabs: [good.tabs[0], { id: 2, name: '', root: { pane: 1 } }] }),
      JSON.stringify({ ...good, tabs: [{ id: 1, name: '', root: { axis: 'row', parts: [{ share: 1, node: { pane: 1 } }, { share: 1, node: { pane: 1 } }] } }] }),
      JSON.stringify({ ...good, tabs: [good.tabs[0], { id: 1, name: '', root: { pane: 2 } }] }),
      JSON.stringify({ ...good, tabs: [{ name: '', root: { pane: 1 } }] }),
      JSON.stringify({ ...good, tabs: [{ id: 1, name: '', root: { axis: 'row', parts: [{ share: 0, node: { pane: 1 } }, { share: 1, node: { pane: 2 } }] } }] }),
      JSON.stringify({ ...good, tabs: [{ id: 1, name: '', root: { axis: 'row', parts: [] } }] }),
      JSON.stringify({ ...good, tabs: [{ id: 1, name: '', root: { axis: 'diagonal', parts: [{ share: 1, node: { pane: 1 } }] } }] }),
      JSON.stringify({ ...good, tabs: [{ id: 1, name: 7, root: { pane: 1 } }] }),
      JSON.stringify({ ...good, tabs: [{ id: 1, name: '', root: { pane: 1.5 } }] }),
    ];
    for (const b of broken) expect([b, L.readLayout(utf8Encode(b)).kind]).toEqual([b, 'broken']);
  });

  test("shares far out of what the app writes are broken; ones it reads are kept at a mean of 1", () => {
    const with2 = (a: number, b: number) => blob({ v: 1, focus: null, tabs: [{ id: 1, name: '', root: { axis: 'row', parts: [{ share: a, node: { pane: 1 } }, { share: b, node: { pane: 2 } }] } }] });
    for (const [a, b] of [[1e308, 1], [5e-324, 1], [1e7, 1], [Number.MAX_VALUE, Number.MAX_VALUE]] as const) expect(L.readLayout(with2(a, b)).kind).toBe('broken');
    const r = L.readLayout(with2(3, 1));
    expect(r.kind === 'ok' ? r.layout.tabs[0]?.root : null).toEqual({ axis: 'row', parts: [{ share: 1.5, node: p(1) }, { share: 0.5, node: p(2) }] });
  });

  test('the boundary of nesting: 32 deep is read, 33 is not', () => {
    const nested = (n: number) => {
      let node: unknown = { pane: 1 };
      for (let i = 0; i < n; i++) node = { axis: 'row', parts: [{ share: 1, node }, { share: 1, node: { pane: i + 2 } }] };
      return blob({ v: 1, tabs: [{ id: 1, name: '', root: node }], focus: null });
    };
    expect([L.readLayout(nested(L.maxDepth)).kind, L.readLayout(nested(L.maxDepth + 1)).kind]).toEqual(['ok', 'broken']);
  });

  test('splits nested too deep are not followed', () => {
    let node: unknown = { pane: 1 };
    for (let i = 0; i < 40; i++) node = { axis: 'row', parts: [{ share: 1, node }, { share: 1, node: { pane: i + 2 } }] };
    expect(L.readLayout(blob({ v: 1, tabs: [{ id: 1, name: '', root: node }], focus: null })).kind).toBe('broken');
  });

  test("read as it can be used: a split of one part is that part; a zoom or a focus on a pane not there, or a zoom of a tab's only pane, is none; names as the bar shows them", () => {
    const r = L.readLayout(blob({
      v: 1, focus: { tab: 1, pane: 5 },
      tabs: [{ id: 1, name: ' a\u0007b\n ', root: { axis: 'column', parts: [{ share: 2, node: { pane: 1 } }] }, zoomed: 5 }, { id: 2, name: '中'.repeat(80) + '👍🏽', root: { pane: 2 }, zoomed: 2 }],
    }));
    expect(r).toEqual({ kind: 'ok', layout: { focus: null, tabs: [tab(1, p(1), { name: 'a b' }), tab(2, p(2), { name: '中'.repeat(64) })] } });
  });

  test("one over hold's 64 KB isn't written", () => {
    const tabs = Array.from({ length: 2000 }, (_, i) => tab(i + 1, p(i + 1), { name: 'x'.repeat(30) }));
    expect(L.writeLayout(lay(...tabs))).toBeNull();
    expect(L.writeLayout(lay(...tabs.slice(0, 100)))).not.toBeNull();
  });

  test("a pane's place, as another Mac's app wrote it", () => {
    expect([L.readPlace({ tab: true }), L.readPlace({ of: 3, dir: 'down' }), L.readPlace({ of: 0, dir: 'down' }), L.readPlace({ of: 3, dir: 'up' }), L.readPlace('x'), L.readPlace(null)])
      .toEqual([{ tab: true }, { of: 3, dir: 'down' }, null, null, null, null]);
  });
});

describe('geometry', () => {
  test('cells go by share, the rest to the largest fractions, always adding up', () => {
    expect(L.shareOut(10, [1, 1, 1])).toEqual([4, 3, 3]);
    expect(L.shareOut(10, [2, 1, 1])).toEqual([5, 3, 2]);
    expect(L.shareOut(7, [0.5, 0.25, 0.25])).toEqual([3, 2, 2]);
    for (const total of [0, 1, 3, 97, 120]) expect(L.shareOut(total, [3, 0.1, 7, 1]).reduce((a, b) => a + b, 0)).toBe(total);
  });

  test("each pane's place tiles the tab exactly", () => {
    const r = L.rects(row(p(1), col(p(2), p(3), p(4))), { cols: 121, rows: 40 });
    expect([...r.entries()]).toEqual([
      [1, { x: 0, y: 0, cols: 61, rows: 40 }],
      [2, { x: 61, y: 0, cols: 60, rows: 14 }],
      [3, { x: 61, y: 14, cols: 60, rows: 13 }],
      [4, { x: 61, y: 27, cols: 60, rows: 13 }],
    ]);
  });

  test("the pane next to one: touching that side, the one sharing most of its length, then the first; none at the edge", () => {
    //  1 | 2
    //  --+--
    //  3   | 4    (3 is wider than 1)
    const root = col({ axis: 'row', parts: [{ share: 1, node: p(1) }, { share: 1, node: p(2) }] }, { axis: 'row', parts: [{ share: 3, node: p(3) }, { share: 1, node: p(4) }] });
    expect([L.neighbour(root, 1, 'right'), L.neighbour(root, 1, 'down'), L.neighbour(root, 2, 'down'), L.neighbour(root, 4, 'up'), L.neighbour(root, 3, 'up')]).toEqual([2, 3, 3, 2, 1]);
    expect([L.neighbour(root, 1, 'left'), L.neighbour(root, 1, 'up'), L.neighbour(root, 4, 'right'), L.neighbour(root, 9, 'left')]).toEqual([null, null, null, null]);
    // Two touching equally: the first, from the top.
    expect(L.neighbour(row(p(1), col(p(2), p(3))), 1, 'right')).toBe(2);
    // A pane with no cells is nobody's neighbour, and nothing is its own.
    const thin: LayoutNode = { axis: 'row', parts: [{ share: 1, node: p(1) }, { share: 1e-6, node: p(2) }, { share: 1, node: p(3) }] };
    expect([L.neighbour(thin, 3, 'left'), L.neighbour(thin, 2, 'right')]).toEqual([1, 3]);
  });
});

describe('intents', () => {
  const one = lay(tab(1, p(1)));
  const f = (tab: number, pane: number) => ({ tab, pane });

  test('a new tab goes last, with focus on it', () => {
    const c = ok(L.newTab(lay(tab(1, p(1)), tab(5, p(2))), 3));
    expect([c.layout.tabs.map((t) => t.id), c.focus]).toEqual([[1, 5, 6], f(6, 3)]);
    expect(L.newTab(one, 1)).toEqual({ ok: false, why: 'pane already placed' });
  });

  test("a split puts the new pane beside the focused one, sharing its space, into a split of that way if it is in one", () => {
    const a = ok(L.split(one, f(1, 1), 'right', 2, area));
    expect([shape(a.layout.tabs[0]?.root ?? p(0)), a.focus]).toEqual([{ row: [1, 2] }, f(1, 2)]);
    // Right again from 2: a third part of the same row, 2's space halved.
    const b = ok(L.split(a.layout, a.focus, 'right', 3, area));
    // Shares are kept at a mean of 1 a split.
    expect(b.layout.tabs[0]?.root).toEqual({ axis: 'row', parts: [{ share: 1.5, node: p(1) }, { share: 0.75, node: p(2) }, { share: 0.75, node: p(3) }] });
    // Down from 1: a column in 1's place.
    const c = ok(L.split(b.layout, f(1, 1), 'down', 4, area));
    expect(shape(c.layout.tabs[0]?.root ?? p(0))).toEqual({ row: [{ column: [1, 4] }, 2, 3] });
  });

  test("a split that would leave a pane too small is refused; so is one with no focus, or of a pane placed already; a zoomed tab is unzoomed", () => {
    expect(L.split(one, f(1, 1), 'right', 2, { cols: 19, rows: 10 })).toEqual({ ok: false, why: 'too small' });
    expect(ok(L.split(one, f(1, 1), 'right', 2, { cols: 20, rows: 10 })).layout.tabs.length).toBe(1);
    expect(L.split(one, f(1, 1), 'down', 2, { cols: 80, rows: 5 })).toEqual({ ok: false, why: 'too small' });
    expect([L.split(one, null, 'down', 2, area), L.split(one, f(1, 7), 'down', 2, area), L.split(one, f(1, 1), 'down', 1, area)])
      .toEqual([{ ok: false, why: 'no focus' }, { ok: false, why: 'no focus' }, { ok: false, why: 'pane already placed' }]);
    const zoomed = lay(tab(1, row(p(1), p(2)), { zoomed: 1 }));
    expect(ok(L.split(zoomed, f(1, 1), 'down', 3, area)).layout.tabs[0]?.zoomed).toBeNull();
  });

  test('a pane closed: its space goes to the part before it (after, for the first), a split of one is that one, and the focus goes where the space went', () => {
    const l = lay(tab(1, { axis: 'row', parts: [{ share: 1, node: p(1) }, { share: 2, node: p(2) }, { share: 3, node: p(3) }] }));
    const a = ok(L.close(l, f(1, 2), 2));
    expect([a.layout.tabs[0]?.root, a.focus]).toEqual([{ axis: 'row', parts: [{ share: 1, node: p(1) }, { share: 1, node: p(3) }] }, f(1, 1)]);
    const b = ok(L.close(a.layout, f(1, 1), 1));
    expect([b.layout.tabs[0]?.root, b.focus]).toEqual([p(3), f(1, 3)]);
    // Another pane's focus stays where it is.
    expect(ok(L.close(l, f(1, 3), 1)).focus).toEqual(f(1, 3));
  });

  test("a tab's last pane closed: the tab goes, the focus to the tab before (after, for the first); the hint on it goes too; a pane not there changes nothing", () => {
    const l = { ...lay(tab(1, p(1)), tab(2, p(2)), tab(3, p(3))), focus: f(2, 2) };
    const a = ok(L.close(l, f(2, 2), 2));
    expect([a.layout.tabs.map((t) => t.id), a.focus, a.layout.focus]).toEqual([[1, 3], f(1, 1), null]);
    expect(ok(L.close(l, f(1, 1), 1)).focus).toEqual(f(2, 2));
    expect(ok(L.close(lay(tab(1, p(1))), f(1, 1), 1))).toEqual({ ok: true, layout: { tabs: [], focus: null }, focus: null });
    const same = L.close(l, f(1, 1), 9);
    expect(same.ok && same.layout === l).toBe(true);
    // A zoom on the pane that went goes with it.
    expect(ok(L.close(lay(tab(1, row(p(1), p(2), p(3)), { zoomed: 2 })), null, 2)).layout.tabs[0]?.zoomed).toBeNull();
  });

  test('the focus goes to the pane that took the space, not the one before in order', () => {
    // 2 was first in its column: 3 takes its space.
    expect(ok(L.close(lay(tab(1, row(p(1), col(p(2), p(3))))), f(1, 2), 2)).focus).toEqual(f(1, 3));
    // 4 was after a column: that column's last pane, 3, is beside it.
    expect(ok(L.close(lay(tab(1, row(col(p(2), p(3)), p(4)))), f(1, 4), 4)).focus).toEqual(f(1, 3));
  });

  test("a tab left with one pane isn't zoomed, so it can't be stuck so", () => {
    const l = lay(tab(1, row(p(1), p(2)), { zoomed: 1 }));
    expect([ok(L.close(l, f(1, 1), 2)).layout.tabs[0]?.zoomed, ok(L.breakPane(l, f(1, 2))).layout.tabs[0]?.zoomed]).toEqual([null, null]);
  });

  test("a pane broken out takes the focus hint with it", () => {
    const l = { ...lay(tab(1, row(p(1), p(2)))), focus: f(1, 2) };
    expect(ok(L.breakPane(l, f(1, 2))).layout.focus).toEqual(f(2, 2));
  });

  test('a tab id past what is read: the smallest free one', () => {
    expect(ok(L.newTab(lay(tab(0xffffffff, p(1)), tab(1, p(2))), 3)).focus).toEqual(f(2, 3));
  });

  test("ids that aren't hold's are refused; a layout of no tabs isn't written", () => {
    expect([L.newTab(one, 0), L.split(one, f(1, 1), 'right', 1.5, area)]).toEqual([{ ok: false, why: 'no pane' }, { ok: false, why: 'no pane' }]);
    expect(L.writeLayout(lay())).toBeNull();
  });

  test('splits no deeper than is read', () => {
    // 31 deep, each outer part tiny, so the innermost pane has room to split.
    let node: unknown = { pane: 1 };
    for (let i = 0; i < L.maxDepth - 1; i++) node = { axis: i % 2 === 0 ? 'row' : 'column', parts: [{ share: 1e-3, node: { pane: i + 2 } }, { share: 1, node }] };
    const r = L.readLayout(blob({ v: 1, tabs: [{ id: 1, name: '', root: node }], focus: null }));
    if (r.kind !== 'ok') throw new Error(r.kind);
    const big = { cols: 0xffff, rows: 0xffff };
    // The innermost split is a row: down from 1 nests one more.
    const c = ok(L.split(r.layout, f(1, 1), 'down', 99, big));
    expect(L.depth(c.layout.tabs[0]?.root ?? p(0))).toBe(L.maxDepth);
    const b = L.writeLayout(c.layout);
    expect(b === null ? null : L.readLayout(b).kind).toBe('ok');
    expect(L.split(c.layout, c.focus, 'right', 100, big)).toEqual({ ok: false, why: 'too deep' });
  });

  test('focus by direction, and to the next pane round the tab; neither while zoomed', () => {
    const l = lay(tab(1, row(p(1), col(p(2), p(3)))));
    expect([ok(L.focusToward(l, f(1, 1), 'right')).focus, ok(L.focusToward(l, f(1, 3), 'up')).focus, ok(L.focusToward(l, f(1, 1), 'left')).focus]).toEqual([f(1, 2), f(1, 2), f(1, 1)]);
    expect([ok(L.nextPane(l, f(1, 1))).focus, ok(L.nextPane(l, f(1, 3))).focus]).toEqual([f(1, 2), f(1, 1)]);
    const z = lay(tab(1, row(p(1), p(2)), { zoomed: 1 }));
    expect([ok(L.focusToward(z, f(1, 1), 'right')).focus, ok(L.nextPane(z, f(1, 1))).focus]).toEqual([f(1, 1), f(1, 1)]);
  });

  test('a pane moved back or on swaps places with the one before or after it, round the ends; the focus stays on it', () => {
    const l = lay(tab(1, row(p(1), col(p(2), p(3)))));
    const on = ok(L.movePane(l, f(1, 1), 'on'));
    expect([shape(on.layout.tabs[0]?.root ?? p(0)), on.focus]).toEqual([{ row: [2, { column: [1, 3] }] }, f(1, 1)]);
    expect(shape(ok(L.movePane(l, f(1, 1), 'back')).layout.tabs[0]?.root ?? p(0))).toEqual({ row: [3, { column: [2, 1] }] });
    expect(ok(L.movePane(one, f(1, 1), 'on')).layout).toBe(one);
  });

  test('a pane broken out goes to a new tab after its own, with the focus; the only pane of a tab is refused', () => {
    const l = lay(tab(1, row(p(1), p(2))), tab(2, p(3)));
    const c = ok(L.breakPane(l, f(1, 2)));
    expect([c.layout.tabs.map((t) => [t.id, shape(t.root)]), c.focus]).toEqual([[[1, 1], [3, 2], [2, 3]], f(3, 2)]);
    expect(L.breakPane(l, f(2, 3))).toEqual({ ok: false, why: 'alone' });
  });

  test('zoom on and off; a tab of one pane has nothing to zoom', () => {
    const l = lay(tab(1, row(p(1), p(2))));
    const on = ok(L.zoom(l, f(1, 2)));
    expect(on.layout.tabs[0]?.zoomed).toBe(2);
    expect(ok(L.zoom(on.layout, f(1, 2))).layout.tabs[0]?.zoomed).toBeNull();
    expect(ok(L.zoom(one, f(1, 1))).layout).toBe(one);
  });

  describe('resize', () => {
    const cols = (l: Layout, w = area) => [...L.rects(l.tabs[0]?.root ?? p(0), w).entries()].map(([pane, r]) => [pane, r.cols]);
    const l = lay(tab(1, row(p(1), p(2), p(3))));

    test('the border on the side asked moves that way, so the pane grows; at that edge, the one on the other side, so it shrinks', () => {
      expect(cols(l)).toEqual([[1, 40], [2, 40], [3, 40]]);
      expect(cols(ok(L.resize(l, f(1, 2), 'right', 5, area)).layout)).toEqual([[1, 40], [2, 45], [3, 35]]);
      expect(cols(ok(L.resize(l, f(1, 2), 'left', 5, area)).layout)).toEqual([[1, 35], [2, 45], [3, 40]]);
      // 3 has no border on its right: its left one moves right.
      expect(cols(ok(L.resize(l, f(1, 3), 'right', 5, area)).layout)).toEqual([[1, 40], [2, 45], [3, 35]]);
      expect(cols(ok(L.resize(l, f(1, 1), 'left', 5, area)).layout)).toEqual([[1, 35], [2, 45], [3, 40]]);
    });

    test('a small pane may grow on a page smaller than the one that laid it out; cells that are no whole number change nothing', () => {
      const small = lay(tab(1, { axis: 'row', parts: [{ share: 1, node: p(1) }, { share: 19, node: p(2) }] }));
      expect(cols(small)).toEqual([[1, 6], [2, 114]]);
      expect(cols(ok(L.resize(small, f(1, 1), 'right', 2, area)).layout)).toEqual([[1, 8], [2, 112]]);
      expect(L.resize(small, f(1, 1), 'left', 2, area)).toEqual({ ok: false, why: 'too small' });
      for (const n of [0, -2, 0.5, Number.NaN]) expect(ok(L.resize(l, f(1, 2), 'right', n, area)).layout).toBe(l);
    });

    test('the innermost split that has the border; none that way changes nothing; too small is refused', () => {
      const nested = lay(tab(1, row(p(1), col(p(2), row(p(3), p(4))))));
      const c = ok(L.resize(nested, f(1, 3), 'right', 4, area));
      expect(cols(c.layout)).toEqual([[1, 60], [2, 60], [3, 34], [4, 26]]);
      expect(ok(L.resize(l, f(1, 2), 'up', 3, area)).layout).toBe(l);
      expect(L.resize(l, f(1, 2), 'right', 31, area)).toEqual({ ok: false, why: 'too small' });
      expect(L.resize(l, f(1, 2), 'right', 40, area)).toEqual({ ok: false, why: 'too small' });
    });
  });

  test('rename: the focused tab, cut as the bar shows names; the same name changes nothing', () => {
    const l = lay(tab(1, p(1)), tab(2, p(2)));
    const c = ok(L.rename(l, f(2, 2), '  logs\t'));
    expect([c.layout.tabs.map((t) => t.name), c.focus]).toEqual([['', 'logs'], f(2, 2)]);
    expect(ok(L.rename(c.layout, f(2, 2), 'logs')).layout).toBe(c.layout);
    expect(L.rename(l, null, 'x')).toEqual({ ok: false, why: 'no focus' });
  });

  test('a tab by its place, the next or previous round the ends, with the pane last focused there if it still is', () => {
    const l = lay(tab(4, row(p(1), p(2))), tab(7, p(3)), tab(9, row(p(5), p(6)), { zoomed: 6 }));
    const last = (t: number) => (t === 4 ? 2 : undefined);
    expect([L.tabAt(l, 1, last), L.tabAt(l, 1), L.tabAt(l, 3), L.tabAt(l, 4)]).toEqual([f(4, 2), f(4, 1), f(9, 6), null]);
    expect([L.tabBeside(l, f(4, 1), 'next'), L.tabBeside(l, f(9, 6), 'next', last), L.tabBeside(l, f(4, 1), 'previous'), L.tabBeside(l, null, 'next')])
      .toEqual([f(7, 3), f(4, 2), f(9, 6), f(4, 1)]);
  });

  test('the focus kept as a hint only when it is in the layout and new', () => {
    const l = lay(tab(1, row(p(1), p(2))));
    const h = L.withFocusHint(l, f(1, 2));
    expect([h.focus, L.withFocusHint(h, f(1, 2)), L.withFocusHint(l, f(1, 9)), L.withFocusHint(l, null)]).toEqual([f(1, 2), h, l, l]);
  });
});

describe("hold's panes reconciled", () => {
  const pane = (id: number, place: L.PanePlace | null = null) => ({ id, place });

  test('with no layout: a tab a pane, in the order of their ids; one with a place goes there, as the Mac that made it writes', () => {
    expect(L.reconcile(null, [pane(3), pane(1)])).toEqual({ tabs: [tab(1, p(1)), tab(2, p(3))], focus: { tab: 1, pane: 1 } });
    expect(L.flatLayout([])).toEqual({ tabs: [], focus: null });
    const theirs = ok(L.split(L.reconcile(null, [pane(1)]), { tab: 1, pane: 1 }, 'right', 2, area)).layout;
    expect(L.reconcile(null, [pane(1), pane(2, { of: 1, dir: 'right' })]).tabs).toEqual(theirs.tabs);
    // A place beside a pane hold doesn't have: a tab of its own. An id that isn't hold's: passed over.
    expect(L.reconcile(null, [pane(1), pane(2, { of: 9, dir: 'right' }), pane(0)]).tabs.map((t) => shape(t.root))).toEqual([1, 2]);
  });

  test('a place that would nest too deep: a tab of its own', () => {
    const panes = [pane(1), ...Array.from({ length: 40 }, (_, i) => pane(i + 2, { of: i + 1, dir: i % 2 === 0 ? 'right' : 'down' }))];
    const r = L.reconcile(null, panes);
    expect(Math.max(...r.tabs.map((t) => L.depth(t.root)))).toBeLessThanOrEqual(L.maxDepth);
    const b = L.writeLayout(r);
    expect(b === null ? null : L.readLayout(b).kind).toBe('ok');
  });

  test("a pane gone goes from the tree; one new goes where its place says, else to a tab of its own; nothing changed is the same layout", () => {
    const l = lay(tab(1, row(p(1), p(2))), tab(2, p(3)));
    expect(L.reconcile(l, [pane(1), pane(2), pane(3)])).toBe(l);
    const r = L.reconcile(l, [pane(1), pane(3), pane(5, { of: 3, dir: 'down' }), pane(4, { of: 2, dir: 'right' }), pane(6, { tab: true })]);
    expect(r.tabs.map((t) => [t.id, shape(t.root)])).toEqual([[1, 1], [2, { column: [3, 5] }], [3, 4], [4, 6]]);
  });

  test("two Macs: one that hears of the other's split before its layout shows what the other writes", () => {
    const l = lay(tab(1, row(p(1), p(2))));
    const mine = ok(L.split(l, { tab: 1, pane: 2 }, 'down', 7, area)).layout;
    const theirs = L.reconcile(l, [pane(1), pane(2), pane(7, { of: 2, dir: 'down' })]);
    expect(theirs.tabs).toEqual(mine.tabs);
    // And the layout once written changes nothing more.
    expect(L.reconcile(mine, [pane(1), pane(2), pane(7, { of: 2, dir: 'down' })])).toBe(mine);
  });
});

test('every intent, in a long run of them, leaves a layout that is written and read back as it is', () => {
  // A fixed sequence from a small generator, so a failure is the same each run.
  let seed = 7;
  const rand = (n: number) => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed % n; };
  const dirs = ['left', 'right', 'up', 'down'] as const;
  const a = { cols: 200, rows: 60 };
  let l = L.flatLayout([1]);
  let f: L.Focus | null = { tab: 1, pane: 1 };
  let next = 2, most = 0;
  for (let step = 0; step < 600; step++) {
    const c: L.Change = [
      () => L.split(l, f, rand(2) === 0 ? 'right' : 'down', next++, a),
      () => L.newTab(l, next++),
      () => L.close(l, f, f?.pane ?? 0),
      () => L.focusToward(l, f, dirs[rand(4)] ?? 'left'),
      () => L.nextPane(l, f),
      () => L.movePane(l, f, rand(2) === 0 ? 'back' : 'on'),
      () => L.breakPane(l, f),
      () => L.zoom(l, f),
      () => L.resize(l, f, dirs[rand(4)] ?? 'left', 1 + rand(5), a),
      () => L.rename(l, f, `t${String(step)}`),
    ][rand(10)]?.() ?? { ok: false, why: '' };
    if (!c.ok) continue;
    l = c.layout;
    f = c.focus ?? L.tabAt(l, 1);
    if (l.tabs.length === 0) { l = L.flatLayout([next]); f = { tab: 1, pane: next++ }; }
    const b = L.writeLayout(l);
    const back = b === null ? null : L.readLayout(b);
    expect(back?.kind, `step ${String(step)}`).toBe('ok');
    const panes = L.allPanes(l);
    expect(new Set(panes).size).toBe(panes.length);
    expect(l.tabs.every((t) => t.zoomed === null || (!L.isLeaf(t.root) && L.panesOf(t.root).includes(t.zoomed)))).toBe(true);
    expect(f === null || L.tabOf(l, f.pane)?.id === f.tab).toBe(true);
    most = Math.max(most, ...l.tabs.map((t) => L.panesOf(t.root).length));
  }
  // It got somewhere: tabs of several panes, not every split refused.
  expect(most).toBeGreaterThanOrEqual(5);
});
