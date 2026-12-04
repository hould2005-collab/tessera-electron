// The tabs and splits of a hold session (M7 step 6, commit 1): what hold keeps for the session
// as a blob with a revision, and what the app does to it. Nothing here reads hold or draws.
//
// The layout is the session's, shared by every Mac that shows it. Which tab and pane a window
// shows is each app's own (`Focus`), as zellij kept a focus per client; the layout keeps the
// last one only as a hint for a page that first opens the session. An intent is a pure function
// of the layout, so a write refused as stale (another Mac wrote first) is made again on the new
// layout from the same intent.

import { isObject, parseJSON } from './json';
import { usablePane } from './pane-page';
import { graphemes } from './text';
import { utf8Decode, utf8Encode } from './utf8';

/** The layout's form. One of another is shown flat and never written (`readLayout`). */
export const layoutVersion = 1;
/** hold keeps at most this much (`maxLayout` in hold/main.go). */
export const maxLayoutBytes = 64 << 10;
/** A tab's name is cut to this many characters. */
export const maxTabName = 64;
/** Splits nest no deeper than this: deeper, the panes would be too small to use anyway. */
export const maxDepth = 32;
/** A part's share is kept within these, a split's shares at a mean of 1 (`normal`). */
const minShare = 1e-6, maxShare = 1e6;

/** `row`: its parts side by side, left to right; `column`: one above another. */
export type Axis = 'row' | 'column';
export type Direction = 'left' | 'right' | 'up' | 'down';
export interface Leaf { pane: number }
export interface Split { axis: Axis; parts: Part[] }
/** A part's share of its split, against its siblings' (any positive number). */
export interface Part { share: number; node: LayoutNode }
export type LayoutNode = Leaf | Split;
export interface LayoutTab {
  id: number;
  /** '' until it is named: the bar shows its place. */
  name: string;
  root: LayoutNode;
  /** The pane that fills the tab while it is zoomed. */
  zoomed: number | null;
}
export interface Focus { tab: number; pane: number }
export interface Layout {
  tabs: LayoutTab[];
  /** The last focus written, a hint for a page that opens the session. */
  focus: Focus | null;
}
/** A size in cells: the page's for the tab's panes, or a pane's. */
export interface Area { cols: number; rows: number }
export interface Rect { x: number; y: number; cols: number; rows: number }

/** Where a new pane goes, kept by hold with the pane so every Mac places it the same way. */
export type PanePlace = { tab: true } | { of: number; dir: 'right' | 'down' };

export const isLeaf = (n: LayoutNode): n is Leaf => 'pane' in n;

// MARK: Reading and writing

export type LayoutRead =
  /** Nothing written yet. */
  | { kind: 'none' }
  | { kind: 'ok'; layout: Layout }
  /** Another form, from a newer app: shown flat, never written over. */
  | { kind: 'other' }
  /** Not JSON, or this form but not one that can be used: made again from the panes. */
  | { kind: 'broken' };

export function readLayout(blob: Uint8Array): LayoutRead {
  if (blob.length === 0) return { kind: 'none' };
  const o = parseJSON(utf8Decode(blob));
  if (!isObject(o)) return { kind: 'broken' };
  if (o.v !== layoutVersion) return typeof o.v === 'number' && Number.isInteger(o.v) && o.v > layoutVersion ? { kind: 'other' } : { kind: 'broken' };
  if (!Array.isArray(o.tabs) || o.tabs.length === 0) return { kind: 'broken' };
  const seen = new Set<number>();
  const tabs: LayoutTab[] = [];
  for (const t of o.tabs as unknown[]) {
    if (!isObject(t) || !isId(t.id) || tabs.some((x) => x.id === t.id) || typeof t.name !== 'string') return { kind: 'broken' };
    const root = readNode(t.root, seen, 0);
    if (root === null) return { kind: 'broken' };
    tabs.push(fixZoom({ id: t.id, name: cutName(t.name), root, zoomed: isId(t.zoomed) ? t.zoomed : null }));
  }
  const f = o.focus;
  const focus = isObject(f) && isId(f.tab) && isId(f.pane) && tabs.some((t) => t.id === f.tab && panesOf(t.root).includes(f.pane as number)) ? { tab: f.tab, pane: f.pane } : null;
  return { kind: 'ok', layout: { tabs, focus } };
}

const isId = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0 && v <= 0xffffffff;

/** A node, its panes added to `seen`; null if it isn't one, or names a pane twice. A split of one part is that part. */
function readNode(v: unknown, seen: Set<number>, depth: number): LayoutNode | null {
  if (!isObject(v) || depth > maxDepth) return null;
  if ('pane' in v) {
    if (!isId(v.pane) || seen.has(v.pane)) return null;
    seen.add(v.pane);
    return { pane: v.pane };
  }
  if ((v.axis !== 'row' && v.axis !== 'column') || !Array.isArray(v.parts) || v.parts.length === 0) return null;
  const parts: Part[] = [];
  for (const p of v.parts as unknown[]) {
    if (!isObject(p) || typeof p.share !== 'number' || !(p.share >= minShare && p.share <= maxShare)) return null;
    const node = readNode(p.node, seen, depth + 1);
    if (node === null) return null;
    parts.push({ share: p.share, node });
  }
  return parts.length === 1 && parts[0] !== undefined ? parts[0].node : { axis: v.axis, parts: normal(parts) };
}

/** A split's shares at a mean of 1, to six places, so none drifts out of what is read. */
function normal(parts: Part[]): Part[] {
  const sum = parts.reduce((a, p) => a + p.share, 0);
  return parts.map((p) => ({ share: Math.min(maxShare, Math.max(minShare, Math.round(((p.share * parts.length) / sum) * 1e6) / 1e6)), node: p.node }));
}

/** How deep a node's splits nest: 0 for a pane. */
export function depth(n: LayoutNode): number {
  return isLeaf(n) ? 0 : 1 + Math.max(...n.parts.map((p) => depth(p.node)));
}

/** A tab's zoom kept only on a pane it has, and only while it has more than one. */
function fixZoom(t: LayoutTab): LayoutTab {
  const zoomed = t.zoomed !== null && !isLeaf(t.root) && panesOf(t.root).includes(t.zoomed) ? t.zoomed : null;
  return zoomed === t.zoomed ? t : { ...t, zoomed };
}

/** The blob hold keeps; null when it would be over hold's limit, or there is no tab to keep. */
export function writeLayout(l: Layout): Uint8Array | null {
  if (l.tabs.length === 0) return null;
  const bytes = utf8Encode(JSON.stringify({ v: layoutVersion, tabs: l.tabs, focus: l.focus }));
  return bytes.length > maxLayoutBytes ? null : bytes;
}

/** A name as the bar shows it: no control characters, trimmed, at most `maxTabName` characters. */
function cutName(name: string): string {
  const chars = graphemes(name.replace(/\p{Cc}/gu, ' ').trim());
  return chars.slice(0, maxTabName).join('');
}

// MARK: Panes and tabs

/** A node's panes, in order: left to right, top to bottom. */
export function panesOf(n: LayoutNode): number[] {
  return isLeaf(n) ? [n.pane] : n.parts.flatMap((p) => panesOf(p.node));
}

export const allPanes = (l: Layout): number[] => l.tabs.flatMap((t) => panesOf(t.root));
export const tabOf = (l: Layout, pane: number): LayoutTab | undefined => l.tabs.find((t) => panesOf(t.root).includes(pane));

/** The pane to show in a tab: its zoomed one, else the one last focused there if it still is, else its first. */
export function paneIn(t: LayoutTab, last?: number): number {
  const panes = panesOf(t.root);
  if (t.zoomed !== null) return t.zoomed;
  return last !== undefined && panes.includes(last) ? last : (panes[0] ?? 0);
}

/** A layout of a tab a pane, in the panes' order: a session with none written, or one of another form. */
export function flatLayout(panes: readonly number[]): Layout {
  const tabs = panes.map((pane, i) => ({ id: i + 1, name: '', root: { pane }, zoomed: null }));
  const first = tabs[0];
  return { tabs, focus: first === undefined ? null : { tab: first.id, pane: first.root.pane } };
}

/** One past the largest tab id, or the smallest free one once that is past what is read. */
function nextTabId(l: Layout): number {
  const ids = new Set(l.tabs.map((t) => t.id));
  const next = Math.max(0, ...ids) + 1;
  if (isId(next)) return next;
  let id = 1;
  while (ids.has(id)) id += 1;
  return id;
}

/** The layout with one tab put in place of its own. */
const withTab = (l: Layout, t: LayoutTab): Layout => ({ ...l, tabs: l.tabs.map((x) => (x.id === t.id ? t : x)) });

/**
 * The node with `pane` gone: null if nothing is left. Its space goes to the part before it, or
 * after it when it was first; a split left with one part is that part.
 */
function without(n: LayoutNode, pane: number): LayoutNode | null {
  if (isLeaf(n)) return n.pane === pane ? null : n;
  const i = n.parts.findIndex((p) => panesOf(p.node).includes(pane));
  const part = n.parts[i];
  if (part === undefined) return n;
  const left = without(part.node, pane);
  let parts: Part[];
  if (left !== null) parts = n.parts.map((p, j) => (j === i ? { share: p.share, node: left } : p));
  else {
    const to = i > 0 ? i - 1 : 1;
    parts = normal(n.parts.flatMap((p, j) => (j === i ? [] : j === to ? [{ share: p.share + part.share, node: p.node }] : [p])));
  }
  if (parts.length === 1 && parts[0] !== undefined) return parts[0].node;
  return { axis: n.axis, parts };
}

/** The node with `pane` beside `of` (after it), on `axis`, sharing `of`'s space half and half. */
function beside(n: LayoutNode, of: number, axis: Axis, pane: number): LayoutNode {
  if (isLeaf(n)) return n.pane === of ? { axis, parts: [{ share: 1, node: n }, { share: 1, node: { pane } }] } : n;
  const i = n.parts.findIndex((p) => isLeaf(p.node) && p.node.pane === of);
  const part = n.parts[i];
  if (part !== undefined && n.axis === axis) {
    const half = part.share / 2;
    return { axis, parts: normal([...n.parts.slice(0, i), { share: half, node: part.node }, { share: half, node: { pane } }, ...n.parts.slice(i + 1)]) };
  }
  return { axis: n.axis, parts: n.parts.map((p) => ({ share: p.share, node: beside(p.node, of, axis, pane) })) };
}

/** The pane nearest a closed one in the part its space goes to (`without`). */
function heir(n: LayoutNode, pane: number): number | null {
  if (isLeaf(n)) return null;
  const i = n.parts.findIndex((p) => panesOf(p.node).includes(pane));
  const part = n.parts[i];
  if (part === undefined) return null;
  // A split has two parts at least: one inside it takes the space.
  if (!isLeaf(part.node)) return heir(part.node, pane);
  const to = n.parts[i > 0 ? i - 1 : 1];
  const ps = to === undefined ? [] : panesOf(to.node);
  return (i > 0 ? ps[ps.length - 1] : ps[0]) ?? null;
}

/** The node with two panes' places swapped. */
function swapped(n: LayoutNode, a: number, b: number): LayoutNode {
  if (isLeaf(n)) return n.pane === a ? { pane: b } : n.pane === b ? { pane: a } : n;
  return { axis: n.axis, parts: n.parts.map((p) => ({ share: p.share, node: swapped(p.node, a, b) })) };
}

// MARK: Geometry

/**
 * Each pane's place in a tab, in whole cells of `area`, tiling it exactly: a split's cells go
 * to its parts by their shares, the remainders to the largest fractions.
 */
export function rects(root: LayoutNode, area: Area): Map<number, Rect> {
  const out = new Map<number, Rect>();
  walk(root, { x: 0, y: 0, cols: area.cols, rows: area.rows }, (leaf, r) => { out.set(leaf.pane, r); }, () => undefined);
  return out;
}

function walk(n: LayoutNode, r: Rect, leaf: (l: Leaf, r: Rect) => void, split: (s: Split, r: Rect, parts: Rect[]) => void): void {
  if (isLeaf(n)) { leaf(n, r); return; }
  const along = n.axis === 'row' ? r.cols : r.rows;
  const sizes = shareOut(along, n.parts.map((p) => p.share));
  let at = 0;
  const parts = sizes.map((size) => {
    const pr = n.axis === 'row' ? { x: r.x + at, y: r.y, cols: size, rows: r.rows } : { x: r.x, y: r.y + at, cols: r.cols, rows: size };
    at += size;
    return pr;
  });
  split(n, r, parts);
  n.parts.forEach((p, i) => { walk(p.node, parts[i] as Rect, leaf, split); });
}

/** `total` whole cells in proportion to `shares`, summing to `total` (largest remainders). */
export function shareOut(total: number, shares: readonly number[]): number[] {
  const sum = shares.reduce((a, b) => a + b, 0);
  const exact = shares.map((s) => (total * s) / sum);
  const sizes = exact.map(Math.floor);
  let left = total - sizes.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => ({ i, f: e - Math.floor(e) })).sort((a, b) => b.f - a.f || a.i - b.i);
  for (const { i } of order) {
    if (left <= 0) break;
    sizes[i] = (sizes[i] ?? 0) + 1;
    left -= 1;
  }
  return sizes;
}

/**
 * Every pane of the tab after a change at least as big as a page lets a pane be
 * (`usablePane`), or no smaller than before it: a Mac whose page is smaller than the one that
 * laid the tab out may still make a small pane bigger.
 */
function fits(before: LayoutNode, after: LayoutNode, area: Area): boolean {
  const was = rects(before, area);
  return [...rects(after, area)].every(([pane, r]) => {
    const w = was.get(pane);
    return usablePane(r) || (w !== undefined && r.cols >= w.cols && r.rows >= w.rows);
  });
}

/** Large enough that every pane has cells of its own, to tell what is next to what. */
const nominal: Area = { cols: 10_000, rows: 10_000 };

/**
 * The pane next to `from` in a direction: of those whose edge touches its own on that side,
 * the one that shares most of its length, then the first. Null at the tab's edge.
 */
export function neighbour(root: LayoutNode, from: number, dir: Direction): number | null {
  const all = rects(root, nominal);
  const f = all.get(from);
  if (f === undefined) return null;
  let best: { pane: number; overlap: number; start: number } | null = null;
  for (const [pane, r] of all) {
    if (pane === from || r.cols === 0 || r.rows === 0) continue;
    const touches = dir === 'right' ? r.x === f.x + f.cols : dir === 'left' ? r.x + r.cols === f.x : dir === 'down' ? r.y === f.y + f.rows : r.y + r.rows === f.y;
    if (!touches) continue;
    const across = dir === 'left' || dir === 'right'
      ? Math.min(r.y + r.rows, f.y + f.rows) - Math.max(r.y, f.y)
      : Math.min(r.x + r.cols, f.x + f.cols) - Math.max(r.x, f.x);
    const start = dir === 'left' || dir === 'right' ? r.y : r.x;
    if (across > 0 && (best === null || across > best.overlap || (across === best.overlap && start < best.start))) best = { pane, overlap: across, start };
  }
  return best?.pane ?? null;
}

// MARK: Intents

/** What an intent did: the layout (the same object when unchanged) and the app's focus after it; or why it couldn't. */
export type Change = { ok: true; layout: Layout; focus: Focus | null } | { ok: false; why: string };

const done = (layout: Layout, focus: Focus | null): Change => ({ ok: true, layout, focus });
const refused = (why: string): Change => ({ ok: false, why });

/** The focus's tab, if the focus is in the layout. */
function focused(l: Layout, f: Focus | null): LayoutTab | null {
  if (f === null) return null;
  const t = l.tabs.find((x) => x.id === f.tab);
  return t !== undefined && panesOf(t.root).includes(f.pane) ? t : null;
}

/** A new tab, last, with the new pane; focus goes to it. */
export function newTab(l: Layout, pane: number): Change {
  if (!isId(pane)) return refused('no pane');
  if (allPanes(l).includes(pane)) return refused('pane already placed');
  const t: LayoutTab = { id: nextTabId(l), name: '', root: { pane }, zoomed: null };
  return done({ ...l, tabs: [...l.tabs, t] }, { tab: t.id, pane });
}

/** The new pane beside the focused one, right or below; refused when a pane would be too small in `area`. */
export function split(l: Layout, f: Focus | null, dir: 'right' | 'down', pane: number, area: Area): Change {
  const t = focused(l, f);
  if (t === null || f === null) return refused('no focus');
  if (!isId(pane)) return refused('no pane');
  if (allPanes(l).includes(pane)) return refused('pane already placed');
  const root = beside(t.root, f.pane, dir === 'right' ? 'row' : 'column', pane);
  if (depth(root) > maxDepth) return refused('too deep');
  if (!fits(t.root, root, area)) return refused('too small');
  return done(withTab(l, { ...t, root, zoomed: null }), { tab: t.id, pane });
}

/**
 * The pane out of the layout. The focus, if it was there, goes to the pane that took its space,
 * else to the tab before (after, for the first); null when no tab is left.
 */
export function close(l: Layout, f: Focus | null, pane: number): Change {
  const t = tabOf(l, pane);
  if (t === undefined) return done(l, f);
  const next = heir(t.root, pane);
  const root = without(t.root, pane);
  const i = l.tabs.indexOf(t);
  const tabs = root === null ? l.tabs.filter((x) => x !== t) : l.tabs.map((x) => (x === t ? fixZoom({ ...t, root }) : x));
  const hint = l.focus?.pane === pane ? null : l.focus;
  const out = { tabs, focus: hint };
  if (f?.pane !== pane) return done(out, f);
  if (root !== null) return done(out, next === null ? null : { tab: t.id, pane: next });
  const to = tabs[Math.max(0, i - 1)];
  return done(out, to === undefined ? null : { tab: to.id, pane: paneIn(to) });
}

/** Focus moves to the pane next to the focused one; unchanged at the tab's edge, or while it is zoomed. */
export function focusToward(l: Layout, f: Focus | null, dir: Direction): Change {
  const t = focused(l, f);
  if (t === null || f === null || t.zoomed !== null) return done(l, f);
  const to = neighbour(t.root, f.pane, dir);
  return done(l, to === null ? f : { tab: t.id, pane: to });
}

/** Focus moves to the tab's next pane, in order, round to the first. */
export function nextPane(l: Layout, f: Focus | null): Change {
  const t = focused(l, f);
  if (t === null || f === null || t.zoomed !== null) return done(l, f);
  const order = panesOf(t.root);
  const to = order[(order.indexOf(f.pane) + 1) % order.length] ?? f.pane;
  return done(l, { tab: t.id, pane: to });
}

/** The focused pane swaps places with the one before it, or after it, in order, round the ends. */
export function movePane(l: Layout, f: Focus | null, way: 'back' | 'on'): Change {
  const t = focused(l, f);
  if (t === null || f === null) return done(l, f);
  const order = panesOf(t.root);
  if (order.length < 2) return done(l, f);
  const i = order.indexOf(f.pane);
  const other = order[(i + (way === 'on' ? 1 : order.length - 1)) % order.length];
  if (other === undefined) return done(l, f);
  return done(withTab(l, { ...t, root: swapped(t.root, f.pane, other) }), f);
}

/** The focused pane out of its tab into a new one after it; refused when it is the tab's only pane. */
export function breakPane(l: Layout, f: Focus | null): Change {
  const t = focused(l, f);
  if (t === null || f === null) return refused('no focus');
  const root = without(t.root, f.pane);
  if (root === null) return refused('alone');
  const made: LayoutTab = { id: nextTabId(l), name: '', root: { pane: f.pane }, zoomed: null };
  const tabs = l.tabs.flatMap((x) => (x === t ? [fixZoom({ ...t, root }), made] : [x]));
  const moved = { tab: made.id, pane: f.pane };
  return done({ tabs, focus: l.focus?.pane === f.pane ? moved : l.focus }, moved);
}

/** The focused pane fills its tab, or no longer does. A tab of one pane has nothing to zoom. */
export function zoom(l: Layout, f: Focus | null): Change {
  const t = focused(l, f);
  if (t === null || f === null || isLeaf(t.root)) return done(l, f);
  return done(withTab(l, { ...t, zoomed: t.zoomed === null ? f.pane : null }), f);
}

/** A pane zoomed in its tab, and focused (a pane opened over another); refused for one the layout hasn't. */
export function zoomOn(l: Layout, pane: number): Change {
  const t = tabOf(l, pane);
  if (t === undefined) return refused('gone');
  const f = { tab: t.id, pane };
  return isLeaf(t.root) || t.zoomed === pane ? done(l, f) : done(withTab(l, { ...t, zoomed: pane }), f);
}

/**
 * A border of the focused pane moves `cells` toward `dir`, as tmux's resize does: the one on
 * that side, so the pane grows, else the one on the other side, so it shrinks. Refused when a
 * pane would be too small in `area`; unchanged when the pane has no border that way.
 */
export function resize(l: Layout, f: Focus | null, dir: Direction, cells: number, area: Area): Change {
  const t = focused(l, f);
  if (t === null || f === null || t.zoomed !== null || !Number.isInteger(cells) || cells <= 0) return done(l, f);
  const axis: Axis = dir === 'left' || dir === 'right' ? 'row' : 'column';
  const forward = dir === 'right' || dir === 'down';
  // The innermost split on the axis with a part beside the pane's on the side asked, else on the other.
  const splits: { s: Split; i: number; sizes: number[] }[] = [];
  walk(t.root, { x: 0, y: 0, cols: area.cols, rows: area.rows }, () => undefined, (s, _r, parts) => {
    const i = s.parts.findIndex((p) => panesOf(p.node).includes(f.pane));
    if (i >= 0 && s.axis === axis) splits.push({ s, i, sizes: parts.map((p) => (axis === 'row' ? p.cols : p.rows)) });
  });
  const inner = [...splits].reverse();
  const grow = inner.find((x) => (forward ? x.i < x.s.parts.length - 1 : x.i > 0));
  const shrink = inner.find((x) => (forward ? x.i > 0 : x.i < x.s.parts.length - 1));
  const at = grow ?? shrink;
  if (at === undefined) return done(l, f);
  // The border between parts a and a+1 moves `cells` toward `dir`.
  const a = grow !== undefined ? (forward ? at.i : at.i - 1) : (forward ? at.i - 1 : at.i);
  const move = forward ? cells : -cells;
  const sa = at.sizes[a] ?? 0, sb = at.sizes[a + 1] ?? 0;
  const na = sa + move, nb = sb - move;
  if (na <= 0 || nb <= 0) return refused('too small');
  const pa = at.s.parts[a], pb = at.s.parts[a + 1];
  if (pa === undefined || pb === undefined) return done(l, f);
  const both = pa.share + pb.share;
  const parts = normal(at.s.parts.map((p, j) => (j === a ? { share: (both * na) / (na + nb), node: p.node } : j === a + 1 ? { share: (both * nb) / (na + nb), node: p.node } : p)));
  const root = replaced(t.root, at.s, { axis: at.s.axis, parts });
  if (!fits(t.root, root, area)) return refused('too small');
  return done(withTab(l, { ...t, root }), f);
}

/** The tree with one split (by identity) put in place of another. */
function replaced(n: LayoutNode, from: Split, to: Split): LayoutNode {
  if (n === from) return to;
  if (isLeaf(n)) return n;
  return { axis: n.axis, parts: n.parts.map((p) => ({ share: p.share, node: replaced(p.node, from, to) })) };
}

/** The focused tab named, its name cut to `maxTabName`; '' takes the name away. */
export function rename(l: Layout, f: Focus | null, name: string): Change {
  const t = focused(l, f);
  if (t === null) return refused('no focus');
  const cut = cutName(name);
  return cut === t.name ? done(l, f) : done(withTab(l, { ...t, name: cut }), f);
}

/** The tab at a place, from 1, as the bar shows them, with the pane to show there. */
export function tabAt(l: Layout, place: number, last?: (tab: number) => number | undefined): Focus | null {
  const t = l.tabs[place - 1];
  return t === undefined ? null : { tab: t.id, pane: paneIn(t, last?.(t.id)) };
}

/** The tab after the focused one, or before it, round the ends. */
export function tabBeside(l: Layout, f: Focus | null, way: 'next' | 'previous', last?: (tab: number) => number | undefined): Focus | null {
  const i = l.tabs.findIndex((t) => t.id === f?.tab);
  if (i < 0) return tabAt(l, 1, last);
  const n = l.tabs.length;
  return tabAt(l, ((i + (way === 'next' ? 1 : n - 1)) % n) + 1, last);
}

/** The layout with the focus kept as its hint, for a page that opens the session next. */
export function withFocusHint(l: Layout, f: Focus | null): Layout {
  return f === null || (l.focus?.tab === f.tab && l.focus.pane === f.pane) || focused(l, f) === null ? l : { ...l, focus: f };
}

// MARK: hold's panes

/** A place as hold keeps it with a pane: anything, since another Mac's app wrote it. */
export function readPlace(v: unknown): PanePlace | null {
  if (!isObject(v)) return null;
  if (v.tab === true) return { tab: true };
  return isId(v.of) && (v.dir === 'right' || v.dir === 'down') ? { of: v.of, dir: v.dir } : null;
}

/** A pane as hold lists it, with where its opener said it goes. */
export interface PlacedPane { id: number; place: PanePlace | null }

/**
 * The layout as hold's panes have it now: a pane it no longer has goes (`close`'s way); one it
 * has that the layout doesn't is put where its place says, if that pane is there, else in a
 * tab of its own, in the order of their ids. Every Mac does the same, so one that hears of a
 * pane before the layout that places it shows what the other will write. With no layout,
 * the same from a tab for each pane placed nowhere else. The same object when nothing changed.
 */
export function reconcile(l: Layout | null, all: readonly PlacedPane[]): Layout {
  const panes = all.filter((p) => isId(p.id)).sort((a, b) => a.id - b.id);
  const have = new Set(panes.map((p) => p.id));
  // With none written, a tab for each pane placed nowhere else, then the rest placed as below:
  // the layout the Mac that made them writes.
  let out = l ?? flatLayout(panes.filter((p) => p.place === null || !('of' in p.place) || !have.has(p.place.of)).map((p) => p.id));
  for (const pane of allPanes(out)) {
    if (!have.has(pane)) {
      const c = close(out, null, pane);
      if (c.ok) out = c.layout;
    }
  }
  const placed = new Set(allPanes(out));
  for (const p of panes) {
    if (placed.has(p.id)) continue;
    const t = p.place !== null && 'of' in p.place ? tabOf(out, p.place.of) : undefined;
    const root = t !== undefined && p.place !== null && 'of' in p.place ? beside(t.root, p.place.of, p.place.dir === 'right' ? 'row' : 'column', p.id) : null;
    if (t !== undefined && root !== null && depth(root) <= maxDepth) {
      out = withTab(out, { ...t, root, zoomed: null });
    } else {
      const c = newTab(out, p.id);
      if (c.ok) out = c.layout;
    }
    placed.add(p.id);
  }
  return out;
}
