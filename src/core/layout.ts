// Where everything in the window goes, from its size and the settings: the renderer draws the
// sidebar and the chrome, and main puts the views (terminal, viewer, overlays) at these
// bounds. 0.2's ContentView, ViewerSplit and the transfer panel's corner.

import { clamp, sidebarWidths } from './store-rules';

export interface Rect { x: number; y: number; width: number; height: number }

/** The band at the top: the sidebar's first row (beside the window's buttons), or the detail's when the sidebar is hidden. */
export const stripHeight = 32;
/** The line between the sidebar and the detail. */
export const sidebarHandle = 1;
/** The line between the terminal and the viewer, as wide as it is easy to grab. */
export const viewerHandle = 5;
export const minTerminal = 320;
export const minViewer = 300;
export const defaultViewerWidth = 560;
/** The viewer's own rows above its content: the tabs, the bar with the path, and a line. */
export const viewerTabsHeight = 36;
export const viewerBarHeight = 40;
export const viewerChrome = viewerTabsHeight + viewerBarHeight + 1;
/** Room left of the viewer's tabs for the window's buttons, when it fills the window. */
export const trafficLightsWidth = 78;
/** The transfer panel's distance from the terminal's corner. */
export const cornerMargin = 12;
/**
 * Below this a terminal is hidden rather than shrunk: zellij takes a page smaller than a few
 * cells as its size, and joins a zero-size one as 1×2.
 */
export const smallestTerminal = { width: 80, height: 48 } as const;

export interface LayoutInput {
  width: number;
  height: number;
  sidebarHidden: boolean;
  sidebarWidth: number;
  /** null: nothing is open in it. */
  viewer: { shown: boolean; filling: boolean; width: number } | null;
  /** The transfer panel's size, when it shows. */
  corner: { width: number; height: number } | null;
}

export interface Layout {
  sidebar: Rect | null;
  sidebarHandle: Rect | null;
  /** The detail's own strip (only when the sidebar is hidden). */
  strip: Rect | null;
  /** The terminal's place, or null when it is hidden. The detail's states are drawn there too. */
  terminal: Rect | null;
  /** Where the terminal and the detail's states go, hidden or not. */
  detail: Rect;
  viewerHandle: Rect | null;
  /** The whole viewer, its tabs and bar included. */
  viewer: Rect | null;
  /** Its content's view. */
  viewerContent: Rect | null;
  corner: Rect | null;
  /** The palette, the sheets and the alerts: the whole window. */
  overlay: Rect;
}

const rect = (x: number, y: number, width: number, height: number): Rect =>
  ({ x: Math.round(x), y: Math.round(y), width: Math.max(0, Math.round(width)), height: Math.max(0, Math.round(height)) });

/** The viewer's width in a detail this wide: the terminal keeps at least `minTerminal`, the viewer `minViewer`. */
export function viewerWidth(wanted: number, detailWidth: number): number {
  return clamp(wanted, { min: minViewer, max: Math.max(minViewer, detailWidth - viewerHandle - minTerminal) });
}

/** The transfer panel, in the bottom right corner of `r` (the terminal's place, or the window's while the viewer fills it). */
function cornerIn(r: Rect, size: { width: number; height: number } | null): Rect | null {
  if (size === null) return null;
  const w = Math.min(size.width, Math.max(0, r.width - 2 * cornerMargin));
  const h = Math.min(size.height, Math.max(0, r.height - 2 * cornerMargin));
  return rect(r.x + r.width - cornerMargin - w, r.y + r.height - cornerMargin - h, w, h);
}

export function layout(o: LayoutInput): Layout {
  const W = Math.max(0, o.width), H = Math.max(0, o.height);
  const overlay = rect(0, 0, W, H);
  const sw = o.sidebarHidden ? 0 : clamp(o.sidebarWidth, sidebarWidths);
  const sidebar = o.sidebarHidden ? null : rect(0, 0, sw, H);
  const handle = o.sidebarHidden ? null : rect(sw, 0, sidebarHandle, H);
  const left = o.sidebarHidden ? 0 : sw + sidebarHandle;
  const top = o.sidebarHidden ? stripHeight : 0;
  const strip = o.sidebarHidden ? rect(0, 0, W, stripHeight) : null;
  const area = rect(left, top, W - left, H - top);

  const v = o.viewer;
  if (v !== null && v.shown && v.filling) {
    const viewer = rect(0, 0, W, H);
    return {
      sidebar, sidebarHandle: handle, strip, terminal: null, detail: area,
      viewerHandle: null, viewer, viewerContent: rect(0, viewerChrome, W, H - viewerChrome), corner: cornerIn(viewer, o.corner), overlay,
    };
  }
  let detail = area, viewer: Rect | null = null, vHandle: Rect | null = null, content: Rect | null = null;
  if (v?.shown === true) {
    const vw = viewerWidth(v.width, area.width);
    viewer = rect(area.x + area.width - vw, area.y, vw, area.height);
    vHandle = rect(viewer.x - viewerHandle, area.y, viewerHandle, area.height);
    content = rect(viewer.x, viewer.y + viewerChrome, vw, area.height - viewerChrome);
    detail = rect(area.x, area.y, Math.max(0, vHandle.x - area.x), area.height);
  }
  const terminal = detail.width >= smallestTerminal.width && detail.height >= smallestTerminal.height ? detail : null;
  const corner = cornerIn(detail, o.corner);
  return { sidebar, sidebarHandle: handle, strip, terminal, detail, viewerHandle: vHandle, viewer, viewerContent: content, corner, overlay };
}

/** The sidebar's width while its handle is dragged `dx` from where it started at `start`. */
export const draggedSidebar = (start: number, dx: number): number => clamp(start + dx, sidebarWidths);

/** The viewer's width while its handle is dragged `dx` (to the right: smaller). */
export const draggedViewer = (start: number, dx: number, detailWidth: number): number => viewerWidth(start - dx, detailWidth);
