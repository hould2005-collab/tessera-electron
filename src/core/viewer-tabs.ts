// The viewer's tabs, done VS Code's way. Every open goes to the preview tab, replacing what it
// showed, unless the file already has a kept tab, which is then selected. A tab is kept when
// its title is double-clicked, when Keep Open is chosen, or when you browse in it. 0.2 kept
// one tab per file and never closed any, so they piled up.

import { defaultViewerWidth } from './layout';

export interface ViewerTab {
  id: string;
  host: string;
  path: string;
  line: number | null;
  /** The session it was opened from: where Edit opens the editor. */
  session: string | null;
  preview: boolean;
}

export interface ViewerTabs {
  tabs: readonly ViewerTab[];
  current: string | null;
  shown: boolean;
  /** It covers the sidebar and the terminal. */
  filling: boolean;
  width: number;
}

export const noTabs: ViewerTabs = { tabs: [], current: null, shown: false, filling: false, width: defaultViewerWidth };

export interface OpenRequest { host: string; path: string; line: number | null; session: string | null }

/** What `open` did, for the viewer to load: the tab to (re)load, and whether it is new. */
export interface Opened { tabs: ViewerTabs; id: string; fresh: boolean }

/** Opens a file: its kept tab, else the preview tab (or a new one) shows it. `newID` names a new tab. */
export function open(v: ViewerTabs, r: OpenRequest, newID: string): Opened {
  const same = (t: ViewerTab): boolean => t.host === r.host && t.path === r.path;
  const update = (t: ViewerTab): ViewerTab => ({ ...t, line: r.line ?? t.line, session: r.session ?? t.session });
  const kept = v.tabs.find((t) => !t.preview && same(t)) ?? v.tabs.find((t) => t.preview && same(t));
  if (kept !== undefined) {
    return { tabs: { ...v, tabs: v.tabs.map((t) => (t.id === kept.id ? update(t) : t)), current: kept.id, shown: true }, id: kept.id, fresh: false };
  }
  const tab: ViewerTab = { id: newID, host: r.host, path: r.path, line: r.line, session: r.session, preview: true };
  const i = v.tabs.findIndex((t) => t.preview);
  // A new one goes right of the tab on screen, as in VS Code.
  const at = v.tabs.findIndex((t) => t.id === v.current);
  const tabs = i >= 0 ? v.tabs.map((t, k) => (k === i ? tab : t))
    : [...v.tabs.slice(0, at + 1), tab, ...v.tabs.slice(at + 1)];
  return { tabs: { ...v, tabs, current: newID, shown: true }, id: newID, fresh: true };
}

/**
 * A step to `path`, a file beside the tab's (⌥⌘→ ⌥⌘←, the name's menu). It never changes a kept
 * tab: from one, the file opens as any other would (its kept tab, else the preview tab, made if
 * there is none), and the kept tab stays. The preview tab steps in its place, with no line,
 * unless a kept tab shows the file, which is then selected. It moves under a new id (`newID`),
 * as in `open`: its page may have learned the old one, and could still be running as the move
 * is made.
 */
export function moveTo(v: ViewerTabs, id: string, path: string, newID: string): Opened {
  const t = v.tabs.find((x) => x.id === id);
  if (t === undefined || t.path === path) return { tabs: v, id, fresh: false };
  if (!t.preview) return open(v, { host: t.host, path, line: null, session: t.session }, newID);
  const there = v.tabs.find((x) => x.id !== id && x.host === t.host && x.path === path);
  if (there !== undefined) return { tabs: { ...v, current: there.id, shown: true }, id: there.id, fresh: false };
  const moved: ViewerTab = { ...t, id: newID, path, line: null };
  return { tabs: { ...v, tabs: v.tabs.map((x) => (x.id === id ? moved : x)), current: newID, shown: true }, id: newID, fresh: true };
}

export const keep = (v: ViewerTabs, id: string): ViewerTabs => ({ ...v, tabs: v.tabs.map((t) => (t.id === id ? { ...t, preview: false } : t)) });

/** The tab shows another folder (a folder row clicked): it is kept from then on. */
export const browse = (v: ViewerTabs, id: string, path: string): ViewerTabs =>
  ({ ...v, tabs: v.tabs.map((t) => (t.id === id ? { ...t, path, line: null, preview: false } : t)) });

export const select = (v: ViewerTabs, id: string): ViewerTabs => (v.tabs.some((t) => t.id === id) ? { ...v, current: id } : v);

/** Closes a tab: the next one is shown (else the one before); with none left the viewer hides. */
export function close(v: ViewerTabs, id: string): ViewerTabs {
  const i = v.tabs.findIndex((t) => t.id === id);
  if (i < 0) return v;
  const tabs = v.tabs.filter((t) => t.id !== id);
  if (tabs.length === 0) return { ...v, tabs, current: null, shown: false, filling: false };
  const current = v.current === id ? (tabs[i] ?? tabs[tabs.length - 1])?.id ?? null : v.current;
  return { ...v, tabs, current };
}

export const closeAll = (v: ViewerTabs): ViewerTabs => ({ ...v, tabs: [], current: null, shown: false, filling: false });

/** ⌘\: shown or hidden (never shown empty). Hiding it stops it filling the window. */
export function toggle(v: ViewerTabs): ViewerTabs {
  if (v.tabs.length === 0) return { ...v, shown: false, filling: false };
  return v.shown ? { ...v, shown: false, filling: false } : { ...v, shown: true };
}

export const hide = (v: ViewerTabs): ViewerTabs => ({ ...v, shown: false, filling: false });

/** ⇧⌘\, the button, or a double-click on the tab bar: fills the window, or stops. */
export function fill(v: ViewerTabs): ViewerTabs {
  if (v.tabs.length === 0) return { ...v, filling: false };
  return v.filling ? { ...v, filling: false } : { ...v, shown: true, filling: true };
}

/** Esc while it fills the window. */
export const unfill = (v: ViewerTabs): ViewerTabs => ({ ...v, filling: false });

export const currentTab = (v: ViewerTabs): ViewerTab | null => v.tabs.find((t) => t.id === v.current) ?? null;
