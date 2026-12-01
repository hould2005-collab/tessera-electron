// The page's way to main: `window.tessera` from the preload in the app, or the demo's fake
// backend in plain Chromium (src/renderer/demo).

import { useEffect, useState } from 'react';
import type { Intent, Snapshot } from '../core/api';
import type { AppBridge, PageKind, PageRequest } from '../core/app-page';

declare global {
  interface Window { tessera?: AppBridge }
}

export interface Page {
  kind: PageKind;
  snapshot: Snapshot;
  send(i: Intent): void;
  request(r: PageRequest): void;
}

/** The page and the latest snapshot, once main has said hello. */
export function usePage(bridge: AppBridge): Page | null {
  const [state, setState] = useState<{ kind: PageKind | null; seq: number; snapshot: Snapshot | null }>({ kind: null, seq: -1, snapshot: null });
  useEffect(() => {
    let live = true;
    // Subscribed before hello, so nothing sent meanwhile is missed; the newest wins.
    const newer = (p: typeof state, seq: number, snapshot: Snapshot) => (seq > p.seq ? { ...p, seq, snapshot } : p);
    const stop = bridge.onSnapshot((snapshot, seq) => { setState((p) => newer(p, seq, snapshot)); });
    void bridge.hello().then((h) => { if (live) setState((p) => ({ ...newer(p, h.seq, h.snapshot), kind: h.page })); });
    return () => { live = false; stop(); };
  }, [bridge]);
  const { kind, snapshot } = state;
  if (kind === null || snapshot === null) return null;
  return { kind, snapshot, send: (i) => { bridge.send(i); }, request: (r) => { bridge.request(r); } };
}

/** The window's inner size, kept up to date. */
export function useWindowSize(): { width: number; height: number } {
  const [size, setSize] = useState({ width: window.innerWidth, height: window.innerHeight });
  useEffect(() => {
    const f = () => { setSize({ width: window.innerWidth, height: window.innerHeight }); };
    window.addEventListener('resize', f);
    return () => { window.removeEventListener('resize', f); };
  }, []);
  return size;
}
