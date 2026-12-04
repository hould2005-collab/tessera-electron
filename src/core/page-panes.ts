// What the app's own page shows of a hold session (M7 step 6, commit 4): the tab bar, the shown
// tab's panes in their cells, and the lines between them, from the layout and the app's focus.
// Pure, so the page (src/renderer/panes.ts) only draws it, and what a click or a drag on it
// asks is decided here.

import { rects, type Area, type Direction, type Focus, type Layout } from './pane-layout';
import { smallestPane } from './pane-page';
import type { PageIntent } from './session-layout';

/** A tab in the bar. */
export interface BarTab {
  id: number;
  /** Its place, from 1, as the keys name it. */
  place: number;
  /** Its name, or its place while it has none. */
  title: string;
  shown: boolean;
}

/** A pane of the shown tab, in the page's cells. */
export interface PagePane { pane: number; x: number; y: number; cols: number; rows: number; focused: boolean }

/**
 * Where two panes meet: a line between them, `before` left of or above it and `after` right of
 * or below it. A vertical line lies at column `x`, the first of `after`'s, over rows `y` to
 * `y + length`; a horizontal one at row `y`, over columns `x` to `x + length`.
 */
export interface PageLine { axis: 'v' | 'h'; x: number; y: number; length: number; before: number; after: number; focused: boolean }

export interface PageView { tabs: BarTab[]; panes: PagePane[]; lines: PageLine[] }

/** The page as the layout and the focus have it, in an area of `area` cells under the bar. */
export function pageView(l: Layout, f: Focus | null, area: Area): PageView {
  const tabs = l.tabs.map((t, i) => ({ id: t.id, place: i + 1, title: t.name !== '' ? t.name : String(i + 1), shown: t.id === f?.tab }));
  const t = l.tabs.find((x) => x.id === f?.tab);
  if (t === undefined || f === null) return { tabs, panes: [], lines: [] };
  // A zoomed pane has the tab to itself.
  const placed = rects(t.zoomed !== null ? { pane: t.zoomed } : t.root, area);
  const panes = [...placed].map(([pane, r]) => ({ pane, ...r, focused: pane === f.pane }));
  return { tabs, panes, lines: linesBetween(panes) };
}

/** Each length of border two panes share, as one line. */
function linesBetween(panes: readonly PagePane[]): PageLine[] {
  const out: PageLine[] = [];
  for (const a of panes) {
    for (const b of panes) {
      const focused = a.focused || b.focused;
      if (a.x + a.cols === b.x) {
        const y = Math.max(a.y, b.y), end = Math.min(a.y + a.rows, b.y + b.rows);
        if (end > y) out.push({ axis: 'v', x: b.x, y, length: end - y, before: a.pane, after: b.pane, focused });
      }
      if (a.y + a.rows === b.y) {
        const x = Math.max(a.x, b.x), end = Math.min(a.x + a.cols, b.x + b.cols);
        if (end > x) out.push({ axis: 'h', x, y: b.y, length: end - x, before: a.pane, after: b.pane, focused });
      }
    }
  }
  return out;
}

/**
 * A line dragged `cells` right or down (negative: left or up): the border moves, as tmux's
 * resize does, by growing the pane on the side it moves away from.
 */
export function lineDrag(line: PageLine, cells: number): PageIntent | null {
  if (!Number.isInteger(cells) || cells === 0) return null;
  const forward: Direction = line.axis === 'v' ? 'right' : 'down';
  const back: Direction = line.axis === 'v' ? 'left' : 'up';
  return cells > 0
    ? { kind: 'resize', pane: line.before, dir: forward, cells }
    : { kind: 'resize', pane: line.after, dir: back, cells: -cells };
}

/**
 * The size a pane's terminal and program are given for its cells: never under 10×3, even on a
 * page too small for its layout. The terminal is then cut by its cells.
 */
export function termSize(r: Area): Area {
  return { cols: Math.max(r.cols, smallestPane.cols), rows: Math.max(r.rows, smallestPane.rows) };
}

/**
 * How far a line may be dragged, in cells (negative: left or up): not so far that a pane beside
 * it would be under 10×3, which the layout refuses; never past a pane that is already smaller.
 */
export function lineRange(v: PageView, line: PageLine): { min: number; max: number } {
  const size = (pane: number) => {
    const p = v.panes.find((x) => x.pane === pane);
    return p === undefined ? 0 : line.axis === 'v' ? p.cols - smallestPane.cols : p.rows - smallestPane.rows;
  };
  return { min: Math.min(0, -size(line.before)), max: Math.max(0, size(line.after)) };
}

/** The cells a line has moved, for the pixels the pointer went: whole cells, within its range. */
export function dragCells(px: number, cell: number, range: { min: number; max: number }): number {
  if (!Number.isFinite(px) || !(cell > 0)) return 0;
  const n = Math.round(px / cell);
  return Math.min(range.max, Math.max(range.min, n)) || 0;
}
