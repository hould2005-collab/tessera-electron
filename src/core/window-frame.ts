// Where the window opens: where it was, if that is still on a screen, else 1280×800 centred.
// The frame is kept in the settings.

import type { Rect } from './layout';

export const smallestWindow = { width: 760, height: 440 } as const;
export const firstWindow = { width: 1280, height: 800 } as const;
/** The settings key. */
export const frameKey = 'WindowFrame';

/** How much of the window's top must be on a screen for it to open there: enough to drag it. */
const grip = { width: 120, height: 32 } as const;

function overlap(a: Rect, b: Rect): { width: number; height: number } {
  return {
    width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)),
    height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)),
  };
}

/** The saved frame, when it is one, at least the smallest size, with its top on a screen's work area. */
export function restoredFrame(saved: unknown, screens: readonly Rect[]): Rect | null {
  if (typeof saved !== 'object' || saved === null) return null;
  const s = saved as Record<string, unknown>;
  const n = (k: string) => (typeof s[k] === 'number' && Number.isFinite(s[k]) ? Math.round(s[k]) : null);
  const x = n('x'), y = n('y'), width = n('width'), height = n('height');
  if (x === null || y === null || width === null || height === null) return null;
  if (width < smallestWindow.width || height < smallestWindow.height) return null;
  const top = { x, y, width, height: grip.height };
  const onScreen = screens.some((w) => { const o = overlap(top, w); return o.width >= grip.width && o.height >= grip.height; });
  return onScreen ? { x, y, width, height } : null;
}

/** A first window: 1280×800, or the work area less a margin when that is smaller, centred. */
export function centredFrame(screen: Rect): Rect {
  const width = Math.max(smallestWindow.width, Math.min(firstWindow.width, screen.width - 40));
  const height = Math.max(smallestWindow.height, Math.min(firstWindow.height, screen.height - 40));
  return { x: Math.round(screen.x + (screen.width - width) / 2), y: Math.round(screen.y + (screen.height - height) / 2), width, height };
}

/** Where the window opens: where it was left, with its top on a screen; else centred on the primary display. */
export function openingFrame(o: { saved: unknown; screens: readonly Rect[]; primary: Rect }): Rect {
  return restoredFrame(o.saved, o.screens) ?? centredFrame(o.primary);
}
