// A backend with no main behind it: it holds a snapshot, carries out the intents that only
// change what is shown, and records every intent. Tests read and set it as `window.__zmDemo`.

import type { Intent, Snapshot } from '../../core/api';
import type { AppBridge, PageKind, PageRequest } from '../../core/app-page';
import { clamp, sidebarWidths } from '../../core/store-rules';

export interface Demo {
  snapshot: Snapshot;
  sent: Intent[];
  requests: PageRequest[];
  /** Shows this snapshot, as main would send it. */
  set(s: Snapshot): void;
}

declare global {
  interface Window { __zmDemo?: Demo }
}

export function fakeBackend(first: Snapshot, page: PageKind): AppBridge & { demo: Demo } {
  let seq = 0;
  const listeners = new Set<(s: Snapshot, seq: number) => void>();
  const demo: Demo = {
    snapshot: first, sent: [], requests: [],
    set: (s) => { demo.snapshot = s; seq += 1; for (const f of listeners) f(s, seq); },
  };
  const apply = (i: Intent): Snapshot | null => {
    const s = demo.snapshot;
    switch (i.kind) {
      case 'select': return { ...s, selection: i.ref };
      case 'sidebar': return {
        ...s,
        settings: {
          ...s.settings,
          sidebarHidden: i.hidden ?? s.settings.sidebarHidden,
          sidebarWidth: i.width === undefined ? s.settings.sidebarWidth : clamp(i.width, sidebarWidths),
        },
      };
      default: return null;
    }
  };
  return {
    demo,
    hello: () => Promise.resolve({ page, seq, snapshot: demo.snapshot }),
    onSnapshot: (f) => { listeners.add(f); return () => { listeners.delete(f); }; },
    send: (i) => {
      demo.sent.push(i);
      const next = apply(i);
      if (next !== null) demo.set(next);
    },
    request: (r) => { demo.requests.push(r); },
  };
}
