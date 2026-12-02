// Where the window opens: where it was, if that is still on a screen, else 1280×800 centred.
// 0.2's window kept its frame through AppKit; 1.0 keeps it in the settings, and reads 0.2's only
// until it has its own. It never writes AppKit's, so 0.2 finds its own after a rollback.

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

/**
 * Where 0.2 kept its window: AppKit's frame autosave, under one of these keys (SwiftUI names it
 * after the scene's id, "main"; which one it uses is checked on a Mac that has 0.2's).
 */
export const appKitFrameKeys = ['NSWindow Frame main', 'NSWindow Frame main-AppWindow-1'] as const;

/**
 * AppKit's saved frame, "x y width height" then its screen's, in points from the bottom left of
 * the main screen, turned into Electron's, from the top left. `mainHeight` is the main
 * screen's full height.
 */
export function appKitFrame(saved: string, mainHeight: number): Rect | null {
  const n = saved.trim().split(/\s+/).map(Number);
  if (n.length < 4 || n.slice(0, 4).some((v) => !Number.isFinite(v))) return null;
  const [x = 0, y = 0, width = 0, height = 0] = n;
  return { x: Math.round(x), y: Math.round(mainHeight - y - height), width: Math.round(width), height: Math.round(height) };
}

/**
 * Where the window opens: where 1.0 left it; else, while 1.0 has kept no frame of its own (the
 * first time it runs in 0.2's place), where 0.2 left its window (`appKit`: AppKit's saved
 * frames, by `appKitFrameKeys`); else centred on the primary display. Each only with its top
 * on a screen.
 */
export function openingFrame(o: { saved: unknown; appKit: readonly string[]; mainHeight: number; screens: readonly Rect[]; primary: Rect }): Rect {
  const own = restoredFrame(o.saved, o.screens);
  if (own !== null) return own;
  // 1.0's own frame, off every screen now, isn't taken back to 0.2's.
  if (o.saved !== undefined) return centredFrame(o.primary);
  for (const s of o.appKit) {
    const f = restoredFrame(appKitFrame(s, o.mainHeight), o.screens);
    if (f !== null) return f;
  }
  return centredFrame(o.primary);
}
