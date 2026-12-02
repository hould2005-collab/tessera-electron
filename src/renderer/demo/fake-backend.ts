// A backend with no main behind it: it holds a snapshot, carries out the intents that only
// change what is shown, answers queries from the demo's data, and records every intent, request
// and query. Tests read and set it as `window.__zmDemo`.

import type { Answers, Intent, Query, Snapshot } from '../../core/api';
import type { AppBridge, PageKind, PageRequest } from '../../core/app-page';
import { minViewer } from '../../core/layout';
import { clamp, sidebarWidths } from '../../core/store-rules';
import * as V from '../../core/viewer-tabs';
import { demoFolders, demoScreenPaths } from './fixtures';

export interface Demo {
  snapshot: Snapshot;
  sent: Intent[];
  requests: PageRequest[];
  queries: Query[];
  /** What queries answer, in place of the demo's own answers. */
  answers: Partial<Answers>;
  /** Shows this snapshot, as main would send it. */
  set(s: Snapshot): void;
}

declare global {
  interface Window { __zmDemo?: Demo }
}

/** The viewer's tabs changed as the store changes them (src/core/viewer-tabs.ts), on the snapshot's rows. */
function viewer(s: Snapshot, change: (v: V.ViewerTabs) => V.ViewerTabs): Snapshot {
  const v = change({ ...s.viewer, tabs: s.viewer.tabs.map((t) => ({ id: t.id, host: t.host, path: t.path, line: t.line, session: null, preview: t.preview })) });
  const tabs = v.tabs.flatMap((t) => { const row = s.viewer.tabs.find((x) => x.id === t.id); return row === undefined ? [] : [{ ...row, preview: t.preview }]; });
  return { ...s, viewer: { tabs, current: v.current, shown: v.shown, filling: v.filling, width: v.width } };
}

export function fakeBackend(first: Snapshot, page: PageKind): AppBridge & { demo: Demo } {
  let seq = 0;
  const listeners = new Set<(s: Snapshot, seq: number) => void>();
  const demo: Demo = {
    snapshot: first, sent: [], requests: [], queries: [], answers: {},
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
      case 'palette': return { ...s, overlay: { kind: 'palette', seed: i.seed, nonce: (s.overlay?.kind === 'palette' ? s.overlay.nonce : 0) + 1 } };
      case 'sheet':
        if (i.sheet !== 'newSession') return { ...s, overlay: { kind: i.sheet } };
        return { ...s, overlay: { kind: 'newSession', host: i.host ?? s.selection?.host ?? s.hosts[0]?.id ?? '' } };
      case 'closeOverlay': return { ...s, overlay: null };
      case 'dismissAlert': return { ...s, alert: null };
      case 'confirm': return { ...s, confirm: null };
      case 'confirmInstall': return { ...s, confirmInstall: null };
      case 'viewer': return viewer(s, V[i.action]);
      case 'viewerTab': return i.action === 'reload' || i.action === 'edit' ? null : viewer(s, (v) => V[i.action as 'select' | 'close' | 'keep'](v, i.id));
      case 'viewerWidth': return { ...s, viewer: { ...s.viewer, width: Math.max(minViewer, i.width) } };
      default: return null;
    }
  };
  /** As the store does: an action that is done takes its sheet or the palette away. */
  const done = (kind: string, problem: string | null): string | null => {
    if (problem === null && demo.snapshot.overlay?.kind === kind) demo.set({ ...demo.snapshot, overlay: null });
    return problem;
  };
  const answer = (q: Query): Answers[keyof Answers] => {
    const a = demo.answers;
    switch (q.kind) {
      case 'run': return done('palette', a.run ?? null);
      case 'folders': return a.folders ?? [...(demoFolders[q.parent] ?? [])];
      case 'newSession': return done('newSession', a.newSession ?? null);
      case 'screenPaths': return a.screenPaths ?? [...demoScreenPaths];
      case 'openFile': return done('openFile', a.openFile ?? null);
      case 'checkHost': return a.checkHost ?? {
        passed: [`Connected to ${q.target} (Linux x86_64)`, 'Found zellij 0.46.1 at ~/.local/bin/zellij'], problem: null, warning: null, canInstall: false, added: true,
      };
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
    ask: (q) => {
      demo.queries.push(q);
      return Promise.resolve(answer(q) as never);
    },
  };
}
