// A hold session's tabs and panes as this app has them (M7 step 6, commit 3): hold's word on the
// session, read from a channel of the app's own to it (its panes, its layout and the layout's
// revision), and the app's focus. No I/O: the holder carries the frames
// (src/host/hold-sessions.ts).
//
// What is shown is the layout hold sent, fitted to hold's panes (`reconcile`), with this app's
// intents not yet taken laid over it. An intent that changes the layout is written as of the
// revision read; one refused as stale (another Mac wrote first) is made again, from the same
// intent, on the layout hold then sends. Reconciling alone writes nothing: every Mac comes to
// the same layout from the same word, and each writing it would only make them refuse each
// other.

import { agentInCommand } from './agents';
import { exitStatus, factsOf, layoutOf, openedPane, paneOf, refusal, sessionInfo, toHold, type Frame, type HoldPane, type PaneForeground } from './hold-frames';
import {
  allPanes, breakPane, close, flatLayout, focusToward, movePane, nextPane, paneIn, panesOf, readLayout, reconcile, rects, rename, resize, split, tabAt, tabBeside, tabOf,
  zoom, zoomOn, withFocusHint, writeLayout, type Area, type Change, type Direction, type Focus, type Layout, type PanePlace,
} from './pane-layout';
import type { PaneEvent } from './pane-feed';
import type { TerminalMove } from './terminal-moves';
import { pageView, termSize } from './page-panes';
import { previewResize, type ResizeStep } from './page-keys';
import type { ScrollbackAsk, ScrollbackDone } from './scrollback';
import type { FocusedPane } from './transfer';
import type { PaneSpot } from './viewer';

/** A change to the layout, from the layout as it is when the change is made. */
export type LayoutIntent = (l: Layout) => Change;

export interface SessionLayoutOut {
  /** On the session's channel, in order. */
  send(frames: readonly Uint8Array[]): void;
  /** What the app shows of the session changed: its layout, its panes or the focus. */
  changed(): void;
  /** What a pane's program said of itself changed ('s'): nothing shown on the page did. */
  facts(pane: number): void;
  /**
   * A pane an 'N' opened, with its tag: as 'n' says it, or as 'S' lists it to a channel that
   * attached after it opened.
   */
  opened(pane: HoldPane): void;
  /**
   * Refused: an 'N' of this app's (`tag`), a layout hold wouldn't take, or an intent that no
   * longer fits the layout another Mac wrote (what 'layout').
   */
  refused(what: string, why: string, tag: string): void;
}

/** Why an intent can't change a layout of a newer app's form. */
export const layoutNotOurs = 'newer';

/** How many times a session's channel is opened that closes before hold has said the session. */
export const sessionChannelTries = 3;

/** The tries a session's channel has made, after one closed: none once one was of use. */
export function triesAfter(said: boolean, tries: number): number { return said ? 0 : tries + 1; }

/**
 * The app's focus in a session, kept from one channel to the next: the connection made again,
 * or a channel hold let go, doesn't move the person to another tab.
 */
export interface KeptFocus { own: Focus | null; last: ReadonlyMap<number, number> }

/** The layout as hold last sent it. `layout` is null for none yet or one that can't be read. */
interface Read { rev: number; layout: Layout | null; other: boolean }

const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/** The focus, if its pane is in its tab in `l`. */
function valid(l: Layout, f: Focus | null): Focus | null {
  if (f === null) return null;
  const t = l.tabs.find((x) => x.id === f.tab);
  return t !== undefined && panesOf(t.root).includes(f.pane) ? f : null;
}

export class SessionLayout {
  /** hold's panes, by id, as it last said them. */
  readonly panes = new Map<number, HoldPane>();
  /** hold has said the session's panes on this channel ('S'). */
  private known = false;
  private read: Read | null = null;
  /** The focus this app chose: the layout's hint until it chooses. */
  private own: Focus | null = null;
  /** The pane last focused in each tab, to go back to. */
  private readonly last = new Map<number, number>();
  /** Intents made since the last write, in order. */
  private unsent: LayoutIntent[] = [];
  /** The intents in the write hold hasn't answered, as of `rev`. */
  private sent: { intents: LayoutIntent[]; rev: number; blob: Uint8Array } | null = null;
  /** hold refused `sent` as stale: it is made again on the layout that comes next. */
  private stale = false;
  private shown: Layout = { tabs: [], focus: null };

  constructor(private readonly out: SessionLayoutOut, kept?: KeptFocus) {
    if (kept !== undefined) {
      this.own = kept.own;
      for (const [t, p] of kept.last) this.last.set(t, p);
    }
  }

  /** The app's focus, for the session's next channel. */
  kept(): KeptFocus { return { own: this.own, last: new Map(this.last) }; }

  /** What the app shows: hold's layout fitted to its panes, with this app's intents laid over it. */
  get layout(): Layout { return this.shown; }

  /** hold has said both the panes and the layout on this channel. */
  get ready(): boolean { return this.known && this.read !== null; }

  /** The layout is of a newer app's form: shown flat, a tab a pane, and never written. */
  get foreign(): boolean { return this.read?.other === true; }

  /** The tab and pane this app shows: its own choice, else the layout's hint, else the first tab. */
  get focus(): Focus | null {
    return valid(this.shown, this.own) ?? valid(this.shown, this.shown.focus) ?? tabAt(this.shown, 1, (t) => this.last.get(t));
  }

  /** The pane last focused in a tab, for a tab chosen by its place. */
  lastIn(tab: number): number | undefined { return this.last.get(tab); }

  /** Shows a tab and pane, if the layout has them. */
  setFocus(f: Focus | null): boolean {
    if (valid(this.shown, f) === null || f === null) return false;
    this.choose(f);
    this.out.changed();
    return true;
  }

  /**
   * Makes an intent, and writes the layout when it changed it (or `write`: a new pane's place,
   * which the layout hold keeps doesn't have yet). Its focus is the app's.
   */
  intent(i: LayoutIntent, write = false): Change {
    const c = i(this.shown);
    if (!c.ok) return c;
    if (c.layout !== this.shown || write) {
      if (this.foreign) {
        // Never written over; but the focus it asks for, where the layout shown has it, is the
        // app's: a pane this app opened is still shown.
        if (c.focus !== null) this.setFocus(c.focus);
        return { ok: false, why: layoutNotOurs };
      }
      this.unsent.push(i);
      this.recompute();
    }
    if (c.focus !== null) this.choose(c.focus);
    this.flush();
    this.out.changed();
    return c;
  }

  /** A frame from the session's channel. */
  frame(f: Frame): void {
    let opened: HoldPane[] = [];
    switch (f.type) {
      case 'S': {
        const info = sessionInfo(f.payload);
        if (info === null) return;
        this.panes.clear();
        for (const p of info.panes) this.panes.set(p.id, p);
        this.known = true;
        // A shell that exited while the app was away closes its pane, as one that exits now does.
        const done = info.panes.filter((p) => p.ended && p.status === 0);
        if (done.length > 0) this.out.send(done.map((p) => toHold.seen(p.id)));
        opened = info.panes.filter((p) => p.tag !== '');
        break;
      }
      case 'L': {
        const l = layoutOf(f.payload);
        if (l === null) return;
        const r = readLayout(l.blob);
        this.read = { rev: l.rev, layout: r.kind === 'ok' ? r.layout : null, other: r.kind === 'other' };
        if (this.sent !== null && l.rev === ((this.sent.rev + 1) >>> 0) && same(l.blob, this.sent.blob)) {
          this.sent = null;
        } else if (this.stale && this.sent !== null) {
          // The layout hold sends after a stale write: the same intents, made again on it.
          this.unsent.unshift(...this.sent.intents);
          this.sent = null;
        }
        this.stale = false;
        break;
      }
      case 'n': case 'x': case 'g': {
        const p = paneOf(f.payload);
        if (p === null) return;
        if (f.type === 'n') {
          const o = openedPane(p.body);
          if (o?.id !== p.pane) return;
          this.panes.set(o.id, o);
          opened = [o];
        } else if (f.type === 'x') {
          const had = this.panes.get(p.pane);
          if (had === undefined) return;
          const status = exitStatus(p.body);
          this.panes.set(p.pane, { ...had, ended: true, status });
          // The owner's choice: a program that ended well closes its pane, as a shell's `exit` does.
          if (status === 0) this.out.send([toHold.seen(p.pane)]);
        } else {
          if (!this.panes.has(p.pane)) return;
          // The focus goes to the pane nearest it, as when a pane is closed here.
          const f0 = this.focus;
          if (f0?.pane === p.pane) {
            const c = close(this.shown, f0, p.pane);
            this.own = c.ok ? c.focus : null;
          }
          this.panes.delete(p.pane);
        }
        break;
      }
      case 's': {
        // Not a change of the layout: the agents are made again, the pages aren't.
        const p = paneOf(f.payload);
        const had = p === null ? undefined : this.panes.get(p.pane);
        const facts = p === null ? null : factsOf(p.body);
        if (p === null || had === undefined || facts === null) return;
        this.panes.set(p.pane, { ...had, attention: facts });
        this.out.facts(p.pane);
        return;
      }
      case 'E': {
        const r = refusal(f.payload);
        if (r.what === 'layout' && r.why === 'stale') { this.stale = true; return; }
        if (r.what === 'layout') this.sent = null;
        this.out.refused(r.what, r.why, r.tag);
        break;
      }
      default: return;
    }
    this.recompute();
    this.flush();
    // Told once it is in the layout, so what is done with it finds it there.
    for (const o of opened) this.out.opened(o);
    this.out.changed();
  }

  /**
   * The channel closed: hold's word goes with it until it is open again. A write not yet
   * answered may have been taken, so it isn't made again; intents not yet sent are.
   */
  reset(): void {
    this.known = false;
    this.read = null;
    this.sent = null;
    this.stale = false;
  }

  private choose(f: Focus): void {
    this.own = f;
    this.last.set(f.tab, f.pane);
  }

  /** hold's layout fitted to its panes, or a tab a pane for a layout of another form. */
  private base(): Layout {
    const placed = [...this.panes.values()].map((p) => ({ id: p.id, place: p.place }));
    if (this.foreign) return flatLayout(placed.map((p) => p.id).sort((a, b) => a - b));
    return reconcile(this.read?.layout ?? null, placed);
  }

  private recompute(): void {
    // Until hold has said the panes, the layout shown stays as it was.
    if (!this.known) return;
    let l = this.base();
    for (const i of [...(this.sent?.intents ?? []), ...this.unsent]) {
      const c = i(l);
      if (c.ok) l = c.layout;
    }
    this.shown = l;
  }

  /** Writes what was made since the last write, once hold has answered that one. */
  private flush(): void {
    if (this.sent !== null || this.unsent.length === 0 || !this.ready || this.read === null || this.foreign) return;
    let l = this.base();
    const kept: LayoutIntent[] = [];
    for (const i of this.unsent.splice(0)) {
      const c = i(l);
      if (c.ok) { l = c.layout; kept.push(i); } else this.out.refused('layout', c.why, '');
    }
    const write = withFocusHint(l, this.focus);
    if (kept.length > 0 && write !== this.read.layout) {
      const blob = writeLayout(write);
      if (blob === null) this.out.refused('layout', 'too big', '');
      else {
        this.sent = { intents: kept, rev: this.read.rev, blob };
        this.out.send([toHold.setLayout(this.read.rev, blob)]);
      }
    }
    this.recompute();
  }
}

// MARK: The page's side

/** What a session's page is told, in order. */
export type SessionEvent =
  /** The layout and this app's focus, at the start and at each change. */
  | { kind: 'layout'; layout: Layout; focus: Focus | null }
  /** About one pane the page is fed. */
  | { kind: 'pane'; pane: number; e: PaneEvent }
  /** Nothing is fed yet, and why: the connection, or hold, isn't there. */
  | { kind: 'waiting'; text: string }
  /** Something the page asked was refused: said over the focused pane for a while. */
  | { kind: 'note'; text: string }
  /** The session has gone: nothing more comes. */
  | { kind: 'gone' };

/**
 * A page's hold session, from main (`Host.holdSession`): the layout, the app's focus, and the
 * panes of the shown tab fed by id, each at its size in the tab.
 */
export interface SessionHandle {
  /** The page is there, with its size in cells: the feed starts. */
  ready(area: Area): void;
  resize(area: Area): void;
  /** What was typed into a pane, or (`answer`) its terminal's own answer. */
  input(pane: number, bytes: Uint8Array, answer?: boolean): void;
  drawn(pane: number, bytes: number): void;
  /** The end of replay `gen` of a pane has been shown to the person. */
  seen(pane: number, gen: number): void;
  modes(pane: number, m: { bracketed: boolean; appCursor: boolean }): void;
  /** Something the person asked of the session's tabs and panes: why it was refused, or null. */
  intent(i: PageIntent): string | null;
  /** Scroll mode's `e` or `c` on a pane: what to copy, and what to say. */
  scrollback(pane: number, ask: ScrollbackAsk): Promise<ScrollbackDone>;
  stop(): void;
}

/** What the person can ask of a session's tabs and panes (the keys are commit 5's). */
export type PageIntent =
  | { kind: 'split'; dir: 'right' | 'down' }
  | { kind: 'newTab' }
  | { kind: 'close' }
  | { kind: 'focus'; dir: Direction }
  /** A pane clicked. */
  | { kind: 'focusPane'; pane: number }
  | { kind: 'nextPane' }
  | { kind: 'tab'; place: number }
  | { kind: 'tabBeside'; way: 'next' | 'previous' }
  | { kind: 'move'; way: 'back' | 'on' }
  | { kind: 'break' }
  | { kind: 'zoom' }
  /** The focused pane's border, or (`pane`) another's: a line dragged. */
  | { kind: 'resize'; dir: Direction; cells: number; pane?: number }
  /** Resize mode's steps on the pane it began on, written once (`previewResize`). */
  | { kind: 'resizes'; pane: number; steps: ResizeStep[] }
  /** The tab the rename began on. */
  | { kind: 'rename'; tab: number; name: string };

/** A move on the ⌘ keys (`TerminalMove`, step 1), as the page's intent for a hold session. */
export function moveIntent(m: TerminalMove): PageIntent {
  switch (m.kind) {
    case 'nextTab': return { kind: 'tabBeside', way: 'next' };
    case 'previousTab': return { kind: 'tabBeside', way: 'previous' };
    case 'tabAt': return { kind: 'tab', place: m.place };
    case 'newTab': return { kind: 'newTab' };
    case 'split': return { kind: 'split', dir: m.direction };
    case 'focus': return { kind: 'focus', dir: m.direction };
  }
}

/** What an intent comes to. */
export type IntentDo =
  /** A change to the layout, written. */
  | { do: 'layout'; intent: LayoutIntent }
  /** This app's focus only. */
  | { do: 'focus'; focus: Focus }
  /** A new pane (`N`), placed where its place says once hold has opened it. */
  | { do: 'open'; place: PanePlace; size: Area }
  /** The focused pane's program hung up: its pane goes when it has ended. */
  | { do: 'close'; pane: number }
  /** Nothing: why, for the person, or '' for nothing to say. */
  | { do: 'none'; why: string };

/**
 * What an intent does to the layout as this app shows it, with its focus and the page's size.
 * The focus and size are taken now, so the same intent made again on another Mac's layout
 * acts on the same pane.
 */
export function intentDo(i: PageIntent, l: Layout, f: Focus | null, area: Area, last: (tab: number) => number | undefined): IntentDo {
  const layout = (make: LayoutIntent): IntentDo => {
    const c = make(l);
    if (!c.ok) return { do: 'none', why: c.why };
    if (c.layout === l) return c.focus === null || (c.focus.tab === f?.tab && c.focus.pane === f.pane) ? { do: 'none', why: '' } : { do: 'focus', focus: c.focus };
    return { do: 'layout', intent: make };
  };
  const focus = (to: Focus | null): IntentDo => (to === null ? { do: 'none', why: '' } : { do: 'focus', focus: to });
  switch (i.kind) {
    case 'split': {
      if (f === null) return { do: 'none', why: 'no focus' };
      // Whether the new pane would fit, with an id no pane has: hold gives the real one.
      const id = Math.max(0, ...allPanes(l)) + 1;
      const c = split(l, f, i.dir, id, area);
      if (!c.ok) return { do: 'none', why: c.why };
      // Its program starts at its size in the tab, not the page's: its first prompt is drawn once.
      const t = tabOf(c.layout, id), r = t === undefined ? undefined : rects(t.root, area).get(id);
      return { do: 'open', place: { of: f.pane, dir: i.dir }, size: r === undefined ? area : termSize(r) };
    }
    case 'newTab': return { do: 'open', place: { tab: true }, size: area };
    case 'close': return f === null ? { do: 'none', why: 'no focus' } : { do: 'close', pane: f.pane };
    case 'focus': return layout((x) => focusToward(x, f, i.dir));
    case 'focusPane': {
      const t = tabOf(l, i.pane);
      return focus(t === undefined ? null : { tab: t.id, pane: i.pane });
    }
    case 'nextPane': return layout((x) => nextPane(x, f));
    case 'tab': return focus(tabAt(l, i.place, last));
    case 'tabBeside': return focus(tabBeside(l, f, i.way, last));
    case 'move': return layout((x) => movePane(x, f, i.way));
    case 'break': return layout((x) => breakPane(x, f));
    case 'zoom': return layout((x) => zoom(x, f));
    case 'resize': {
      const t = i.pane === undefined ? undefined : tabOf(l, i.pane);
      const of = i.pane === undefined ? f : t === undefined ? null : { tab: t.id, pane: i.pane };
      if (of === null) return { do: 'none', why: 'gone' };
      // A line dragged moves a border, not the focus.
      const keep = (c: Change): Change => (c.ok && i.pane !== undefined ? { ...c, focus: null } : c);
      return layout((x) => keep(resize(x, of, i.dir, i.cells, area)));
    }
    // On the pane and the tab they began on, in the layout as it is when written, wherever the
    // focus is now, and leaving it there.
    case 'resizes': return layout((x) => {
      const t = tabOf(x, i.pane);
      if (t === undefined) return { ok: false, why: 'gone' };
      return { ok: true, layout: previewResize(x, { tab: t.id, pane: i.pane }, i.steps, area).layout, focus: null };
    });
    case 'rename': return layout((x) => {
      const t = x.tabs.find((y) => y.id === i.tab);
      if (t === undefined) return { ok: false, why: 'gone' };
      const c = rename(x, { tab: t.id, pane: paneIn(t) }, i.name);
      return c.ok ? { ...c, focus: null } : c;
    });
  }
}

const shells = new Set(['zsh', 'bash', 'sh', 'fish', 'dash', 'ksh', 'tcsh', 'csh', 'nu', 'xonsh', 'elvish', '-zsh', '-bash', '-sh']);

/**
 * The focused pane as `F` says it: an agent, a shell, or another program, with the folder its
 * foreground is in (else the pane's own). A group with no leader left says no name: taken for a
 * program, so files pasted into it go to a temporary folder rather than among someone's work.
 */
export function focusedFromForeground(pane: HoldPane, front: PaneForeground | undefined): FocusedPane {
  const name = front?.name ?? '';
  const kind = name === '' ? 'program' : agentInCommand(name) !== null ? 'agent' : shells.has(name) ? 'shell' : 'program';
  const folder = front?.folder ?? '';
  return { id: pane.id, kind, cwd: folder !== '' ? folder : pane.folder !== '' ? pane.folder : null, command: name === '' ? null : name };
}

/**
 * A pane this app opened, now that hold has: written where its place put it, so a Mac that
 * reads the layout later finds it there even once the pane it was placed beside has gone.
 * Focused when the app is to show it. `name`: a tab of its own is named so (an agent's, an
 * editor's), as zellij's `new-tab --name` was.
 */
/**
 * A pane opened over the one it was split from (scroll mode's editor): zoomed and focused. When
 * it goes, the zoom goes with it and the focus is back on that pane (`close`).
 */
export const placedOver = (pane: number): LayoutIntent => (l) => zoomOn(l, pane);

export function placed(pane: number, focus: boolean, name = ''): LayoutIntent {
  return (l) => {
    const t = tabOf(l, pane);
    if (t === undefined) return { ok: false, why: 'gone' };
    const f = { tab: t.id, pane };
    const named = name !== '' && panesOf(t.root).length === 1 ? rename(l, f, name) : null;
    return { ok: true, layout: named?.ok === true ? named.layout : l, focus: focus ? f : null };
  };
}

/** The focused pane's size in the page's cells: its rect in its tab, the whole page while zoomed. */
export function paneSize(l: Layout, f: Focus | null, area: Area): Area {
  const t = f === null ? undefined : l.tabs.find((x) => x.id === f.tab);
  if (t === undefined || f === null) return area;
  const r = rects(t.zoomed === null ? t.root : { pane: t.zoomed }, area).get(f.pane);
  return r === undefined ? area : { cols: r.cols, rows: r.rows };
}

/**
 * Where the page's panes are, in the cells under its tab bar, with their folders, for paths on
 * screen: the shown tab's, or its zoomed pane over the whole area.
 */
export function pageSpots(l: Layout, f: Focus | null, area: Area, folder: (pane: number) => string | null): PaneSpot[] {
  return pageView(l, f, area).panes.map((p) => ({ x: p.x, y: p.y, width: p.cols, height: p.rows, cwd: folder(p.pane), focused: p.focused, floating: false, pane: p.pane }));
}

/** What a page's session does next with the page's feeds (`PageSession.update`). */
export type PageStep =
  /** Nothing is known yet that says what to feed: the feeds there are stay as they are. */
  | { do: 'wait' }
  /**
   * The page is fed these panes, each at its size: those fed already are resized, the others
   * fed from their replay, and any other feed stops. A null pane: the session's first that runs.
   * `shown`: in the tab the page shows. The others are fed as standbys, at hold's size, so a
   * tab shown is drawn at once rather than replayed.
   */
  | { do: 'feed'; panes: { pane: number | null; size: Area; shown: boolean }[] };

export interface PageFacts {
  /** The session's channel's word, once it has said the session and its layout; else null. */
  model: { layout: Layout; focus: Focus | null } | null;
  /** The session's channel was tried and can't be had: the page is fed as one pane, as in step 5. */
  noChannel: boolean;
  /** The feeds there are, by the pane each feeds (null for one whose pane hold hasn't named). */
  fed: readonly (number | null)[];
  /** Panes whose feed said they had gone, which the session's channel may not have heard of yet. */
  lost: ReadonlySet<number>;
  /** Panes fed whose replay has ended. */
  live: ReadonlySet<number>;
  /** The pane the page was last told has the focus, if any. */
  focused: number | null;
  area: Area;
}

/**
 * The panes the page is fed: the shown tab's (its zoomed pane alone, while one is), each at its
 * size in the tab, once the session's channel has said the layout. Until then nothing is
 * started or resized: a pane fed before the layout is known could be the wrong one, at the
 * wrong size for its rect.
 */
export function pageStep(f: PageFacts): PageStep {
  if (f.model === null) {
    if (!f.noChannel) return { do: 'wait' };
    // Fed as one pane: the whole page is its. One already fed is kept, whichever it is; of
    // several (a tab's, the hidden tabs'), the one the page shows.
    const keep = f.fed.length === 1 ? f.fed[0] ?? null : f.focused !== null && f.fed.includes(f.focused) ? f.focused : null;
    return { do: 'feed', panes: [{ pane: keep, size: f.area, shown: true }] };
  }
  const v = pageView(f.model.layout, f.model.focus, f.area);
  const shown = v.panes.filter((p) => !f.lost.has(p.pane)).map((p) => ({ pane: p.pane, size: termSize(p), shown: true }));
  if (shown.length === 0) return { do: 'wait' };
  // The other tabs' panes, and a zoomed tab's others. Each attach replays up to a pane's 4 MB:
  // one not fed yet starts once the shown ones are live, and one fed already is kept.
  const ready = shown.every((w) => f.live.has(w.pane));
  const hidden = allPanes(f.model.layout)
    .filter((p) => !f.lost.has(p) && !shown.some((w) => w.pane === p) && (ready || f.fed.includes(p)))
    .map((p) => ({ pane: p, size: termSize(f.area), shown: false }));
  return { do: 'feed', panes: [...shown, ...hidden] };
}

/**
 * Whether the page is told a layout: not one with no pane left. The session's last pane has
 * gone, and what the page shows of its end stays there until the session's end is said.
 */
export function layoutTold(l: Layout): boolean { return allPanes(l).length > 0; }

/**
 * An intent refused (`intentDo`, the layout's `Change`), for the person: `reason` ends a ⌘
 * move's failure (`moveFailed`), `note` is the page's line (null: it did nothing worth saying).
 */
export function refusedIntent(why: string): { reason: string; note: string | null } {
  switch (why) {
    case 'too small': return { reason: 'too small', note: 'No room for that here.' };
    case 'too deep': return { reason: 'too many splits', note: 'Too many splits in this tab.' };
    case 'alone': return { reason: 'one pane in the tab', note: 'This tab has one pane.' };
    case layoutNotOurs: return { reason: "its layout is a newer Tessera's", note: "This session's layout is a newer Tessera's: it isn't changed here." };
    case 'no page': return { reason: "its terminal isn't open yet", note: null };
    case 'no layout yet': return { reason: "its layout isn't known yet", note: "The session's layout isn't known yet." };
    default: return { reason: why, note: null };
  }
}

/** What a page's session does when the feed of its pane says it has gone. */
export function paneGoneStep(o: { gaveUp: boolean; noChannel: boolean }): 'session gone' | 'wait' {
  // A feed that gave up (its channel closed three times), or one fed with no session's channel
  // to be had, has nothing to hand on to: the page is told, as in step 5. Otherwise the pane
  // went, perhaps while the link was down: the session's channel, once it has said the layout
  // again, says where the focus moves, or the session went with it ('no session').
  return o.gaveUp || o.noChannel ? 'session gone' : 'wait';
}
