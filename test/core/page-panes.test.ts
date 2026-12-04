// What the app's own page shows of a hold session (src/core/page-panes.ts): the bar, the shown
// tab's panes and the lines between them, and what a click or a drag on them asks.
import { describe, expect, test } from 'vitest';
import type * as L from '../../src/core/pane-layout';
import { dragCells, lineDrag, lineRange, pageView, termSize } from '../../src/core/page-panes';
import { intentDo } from '../../src/core/session-layout';
import { rects } from '../../src/core/pane-layout';

const row = (...nodes: L.LayoutNode[]): L.LayoutNode => ({ axis: 'row', parts: nodes.map((node) => ({ share: 1, node })) });
const col = (...nodes: L.LayoutNode[]): L.LayoutNode => ({ axis: 'column', parts: nodes.map((node) => ({ share: 1, node })) });
const p = (pane: number): L.LayoutNode => ({ pane });
const area = { cols: 100, rows: 30 };

// Tab 1: pane 1 on the left; panes 2 over 3 on the right. Tab 2, named: pane 4.
const layout: L.Layout = {
  tabs: [{ id: 1, name: '', root: row(p(1), col(p(2), p(3))), zoomed: null }, { id: 5, name: 'logs', root: p(4), zoomed: null }],
  focus: null,
};

describe("the page's view of a hold session", () => {
  test('the bar names each tab by its name, or its place while it has none, and marks the shown one', () => {
    expect(pageView(layout, { tab: 5, pane: 4 }, area).tabs).toEqual([
      { id: 1, place: 1, title: '1', shown: false },
      { id: 5, place: 2, title: 'logs', shown: true },
    ]);
    // No focus yet: the tabs, none shown, and no panes.
    expect(pageView(layout, null, area)).toEqual({ tabs: [{ id: 1, place: 1, title: '1', shown: false }, { id: 5, place: 2, title: 'logs', shown: false }], panes: [], lines: [] });
    // A focus on a tab the layout no longer has: likewise.
    expect(pageView(layout, { tab: 9, pane: 1 }, area).panes).toEqual([]);
  });

  test("the shown tab's panes in their rects, the focused one marked, and a line wherever two meet", () => {
    const v = pageView(layout, { tab: 1, pane: 3 }, area);
    expect(v.panes).toEqual([
      { pane: 1, x: 0, y: 0, cols: 50, rows: 30, focused: false },
      { pane: 2, x: 50, y: 0, cols: 50, rows: 15, focused: false },
      { pane: 3, x: 50, y: 15, cols: 50, rows: 15, focused: true },
    ]);
    // Pane 1 meets 2 and 3 along two lengths; 2 meets 3 along one. Each line is marked when
    // either side is focused.
    expect(v.lines).toEqual([
      { axis: 'v', x: 50, y: 0, length: 15, before: 1, after: 2, focused: false },
      { axis: 'v', x: 50, y: 15, length: 15, before: 1, after: 3, focused: true },
      { axis: 'h', x: 50, y: 15, length: 50, before: 2, after: 3, focused: true },
    ]);
  });

  test('a zoomed pane has the whole area to itself, with no lines', () => {
    const zoomed: L.Layout = { ...layout, tabs: layout.tabs.map((t) => (t.id === 1 ? { ...t, zoomed: 2 } : t)) };
    expect(pageView(zoomed, { tab: 1, pane: 2 }, area)).toMatchObject({ panes: [{ pane: 2, x: 0, y: 0, cols: 100, rows: 30, focused: true }], lines: [] });
  });

  test('a pane is never given less than 10×3, even on a page too small for its layout', () => {
    expect([termSize({ cols: 50, rows: 15 }), termSize({ cols: 8, rows: 2 }), termSize({ cols: 0, rows: 40 })]).toEqual([
      { cols: 50, rows: 15 }, { cols: 10, rows: 3 }, { cols: 10, rows: 40 },
    ]);
  });

  test('a line dragged moves the border: the pane on the side it moves away from grows', () => {
    const v = pageView(layout, { tab: 1, pane: 1 }, area);
    const [beside, , under] = v.lines;
    if (beside === undefined || under === undefined) throw new Error('no lines');
    expect(lineDrag(beside, 3)).toEqual({ kind: 'resize', pane: 1, dir: 'right', cells: 3 });
    expect(lineDrag(beside, -2)).toEqual({ kind: 'resize', pane: 2, dir: 'left', cells: 2 });
    expect(lineDrag(under, 4)).toEqual({ kind: 'resize', pane: 2, dir: 'down', cells: 4 });
    expect(lineDrag(under, -1)).toEqual({ kind: 'resize', pane: 3, dir: 'up', cells: 1 });
    expect([lineDrag(beside, 0), lineDrag(beside, 0.5), lineDrag(beside, Number.NaN)]).toEqual([null, null, null]);
  });

  test("a line dragged moves the border it lies on, even in a nested tree, and the focus stays", () => {
    const v = pageView(layout, { tab: 1, pane: 1 }, area);
    const under = v.lines[2];
    if (under === undefined) throw new Error('no line');
    // The line between 2 and 3, four rows down: 2 grows, 3 shrinks, 1 is as it was.
    const d = intentDo(lineDrag(under, 4) ?? { kind: 'zoom' }, layout, { tab: 1, pane: 1 }, area, () => undefined);
    if (d.do !== 'layout') throw new Error(d.do);
    const c = d.intent(layout);
    if (!c.ok) throw new Error(c.why);
    expect([...rects(c.layout.tabs[0]?.root ?? { pane: 0 }, area)]).toEqual([
      [1, { x: 0, y: 0, cols: 50, rows: 30 }], [2, { x: 50, y: 0, cols: 50, rows: 19 }], [3, { x: 50, y: 19, cols: 50, rows: 11 }],
    ]);
    expect(c.focus).toBeNull();
  });

  test('a line is dragged only as far as leaves the panes beside it 10×3; whole cells of the pointer', () => {
    const v = pageView(layout, { tab: 1, pane: 1 }, area);
    const [beside, , under] = v.lines;
    if (beside === undefined || under === undefined) throw new Error('no lines');
    expect(lineRange(v, beside)).toEqual({ min: -40, max: 40 });
    expect(lineRange(v, under)).toEqual({ min: -12, max: 12 });
    // A pane already under the smallest size isn't made smaller.
    const small = pageView(layout, { tab: 1, pane: 1 }, { cols: 16, rows: 4 });
    expect(lineRange(small, small.lines[2] ?? under)).toEqual({ min: 0, max: 0 });
    const r = { min: -3, max: 5 };
    expect([dragCells(41, 8, r), dragCells(43, 8, r), dragCells(-100, 8, r), dragCells(3, 8, r), dragCells(-3, 8, r)]).toEqual([5, 5, -3, 0, 0]);
    expect([dragCells(Number.NaN, 8, r), dragCells(16, 0, r)]).toEqual([0, 0]);
  });
});
