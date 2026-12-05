// A hold session as the app keeps it (M7 step 6, commit 3).
//
// `SessionChannel`: one channel of the app's own to each session the list has, a driver that
// attaches to no pane. It hears the session's panes open, end and go, and its layout, into a
// `SessionLayout` (src/core/session-layout.ts), carries the layout's writes, and asks hold what
// the panes have in front (`F`).
//
// `PageSession`: a page's view of a session (`SessionHandle`). It feeds the page the shown tab's
// panes, each on a `PaneFeed` of its own at its size in the tab, and those of another tab when
// the focus moves there.

import { ForegroundAsks } from '../core/foreground-asks';
import { foregrounds, refusal, toHold, type HoldPane, type PaneForeground } from '../core/hold-frames';
import type { ChannelEnd, ChannelEnds } from '../core/hold-link';
import type { Area, Focus, Layout } from '../core/pane-layout';
import type { PaneEvent, PaneFeed } from '../core/pane-feed';
import type { ScrollbackAsk, ScrollbackDone } from '../core/scrollback';
import { layoutTold, pageStep, paneGoneStep, SessionLayout, type KeptFocus, type PageIntent, type SessionEvent, type SessionHandle } from '../core/session-layout';

export interface SessionChannelOut {
  attach(session: string, ends: ChannelEnds): number | null;
  send(channel: number, frames: readonly Uint8Array[]): void;
  detach(channel: number): void;
  now(): number;
  /** The layout, the panes or the focus changed, or the channel came or went with the link. */
  changed(): void;
  /** What a pane's program said of itself changed. */
  facts(): void;
  opened(pane: HoldPane): void;
  refused(what: string, why: string, tag: string): void;
  /**
   * The channel closed, other than with the link: the session has gone ('no session'), or its
   * server let this client go. Not attached again by itself: the list or a page makes another.
   */
  ended(why: ChannelEnd, saidSession: boolean): void;
}

export class SessionChannel {
  readonly model: SessionLayout;
  private channel: number | null = null;
  private stopped = false;
  /** hold said the session on this attach ('S'): it was of use before it closed. */
  private said = false;
  /** A focus asked for before hold had said the layout: taken once it has. */
  private wanted: ((l: Layout) => Focus | null) | null = null;
  private readonly front: ForegroundAsks;

  constructor(readonly session: string, private readonly out: SessionChannelOut, kept?: KeptFocus) {
    this.model = new SessionLayout({
      send: (frames) => { this.send(frames); },
      changed: () => {
        const want = this.wanted;
        if (want !== null && this.model.ready) {
          this.wanted = null;
          this.model.setFocus(want(this.model.layout));
        }
        out.changed();
      },
      facts: () => { out.facts(); },
      opened: (p) => { out.opened(p); },
      refused: (what, why, tag) => { out.refused(what, why, tag); },
    }, kept);
    this.front = new ForegroundAsks({
      now: () => out.now(),
      send: () => this.send([toHold.foreground()]),
      after: (ms, f) => { const t = setTimeout(f, ms); return () => { clearTimeout(t); }; },
    });
  }

  /** Over: the session has gone, or the app let the channel go. */
  get over(): boolean { return this.stopped; }

  /** Attached: hold's word comes on it. */
  get attached(): boolean { return this.channel !== null; }

  /** Attaches, if it isn't: at its making, and again with each link. */
  open(): void {
    if (this.channel !== null || this.stopped) return;
    this.said = false;
    this.channel = this.out.attach(this.session, {
      frame: (f) => {
        if (f.type === 'S') this.said = true;
        // What was said of the panes' foregrounds is of panes that may have gone.
        if ('Snxg'.includes(f.type)) this.front.forget();
        if (f.type === 'F') { this.front.answered(foregrounds(f.payload)); return; }
        if (f.type === 'E' && refusal(f.payload).what === 'foreground') { this.front.answered(null); return; }
        this.model.frame(f);
      },
      closed: (why) => {
        this.channel = null;
        this.model.reset();
        this.front.closed();
        if (why === 'link') { this.out.changed(); return; }
        this.stopped = true;
        this.out.ended(why, this.said);
      },
    });
  }

  stop(): void {
    this.stopped = true;
    if (this.channel !== null) this.out.detach(this.channel);
    this.channel = null;
    this.model.reset();
    this.front.closed();
  }

  /** Sends on the channel; false when it isn't attached. */
  send(frames: readonly Uint8Array[]): boolean {
    if (this.channel === null) return false;
    this.out.send(this.channel, frames);
    return true;
  }

  /** Shows the focus `want` gives, now if hold has said the layout, else once it has. */
  want(want: (l: Layout) => Focus | null): void {
    if (this.model.ready) this.model.setFocus(want(this.model.layout));
    else this.wanted = want;
  }

  /** What each running pane has in front (`ForegroundAsks.get`). */
  foregrounds(o: { pane?: number; fresh?: boolean } = {}): Promise<readonly PaneForeground[] | null> {
    return this.front.get(o);
  }
}

export interface PageSessionDeps {
  /** The session's channel, made if there is none; null while the connection has none to make. */
  channel(): SessionChannel | null;
  /** The session's channel was tried as often as it may be, until the next connect. */
  noChannel(): boolean;
  /** Why the page waits, while there is no channel attached to say the session. */
  waiting(): string;
  /** A feed for a pane (the session's first that runs, for null), on a channel of its own; a standby for one in a hidden tab. */
  feed(pane: number | null, event: (e: PaneEvent) => void, standby: boolean): { feed: PaneFeed; stop(): void };
  /** What the person asked: why it was refused, or null. */
  intent(i: PageIntent, area: Area): string | null;
  /** Scroll mode's `e` or `c` on a pane, with the page's size for an editor's pane. */
  scrollback(pane: number, ask: ScrollbackAsk, area: Area): Promise<ScrollbackDone>;
  /** The page's pane went with its session: the list is made again. */
  gone(): void;
  stopped(): void;
}

interface Fed { feed: PaneFeed; stop(): void }

export class PageSession implements SessionHandle {
  /** The page's size in cells, under its tab bar, once it is there. */
  area: Area | null = null;
  /** The feeds, by the pane each was asked for: null for the session's first that runs. */
  private readonly fed = new Map<number | null, Fed>();
  /** Panes whose feed said they went, until the session's channel has heard so too. */
  private readonly lost = new Set<number>();
  /** What the page was last told it waits for, while nothing feeds it. */
  private told: string | null = null;
  /** The layout and focus the page was last told. */
  private shown: { layout: Layout; focus: Focus | null } | null = null;
  private over = false;
  private stopped = false;

  constructor(private readonly d: PageSessionDeps, private readonly event: (e: SessionEvent) => void) {}

  /** The panes the page is fed, as hold names them (null for one it hasn't named yet). */
  get panes(): (number | null)[] { return [...this.fed].map(([k, f]) => f.feed.pane ?? k); }

  ready(area: Area): void {
    this.area = area;
    this.update();
  }

  resize(area: Area): void {
    this.area = area;
    this.update();
  }

  input(pane: number, bytes: Uint8Array, answer = false): void {
    const feed = this.mine(pane);
    if (feed === null) return;
    feed.type(bytes, answer);
    if (!answer) this.takeAll(feed);
  }

  /** The person is at this page: it drives every pane it shows, each at its rect here. */
  private takeAll(but: PaneFeed | null): void {
    for (const f of this.fed.values()) if (f.feed !== but) f.feed.take();
  }
  drawn(pane: number, bytes: number): void { this.mine(pane)?.drawn(bytes); }
  seen(pane: number, gen: number): void { this.mine(pane)?.seen(gen); }

  modes(pane: number, m: { bracketed: boolean; appCursor: boolean }): void {
    const feed = this.mine(pane);
    if (feed === null) return;
    feed.bracketed = m.bracketed;
    feed.appCursor = m.appCursor;
  }

  /** Why it was refused, or null; 'no page' before the page has said its size. */
  intent(i: PageIntent): string | null {
    if (this.area === null || this.over) return 'no page';
    // A click, a drag or a ⌘ move is the person's at this page, as a key is.
    this.takeAll(null);
    return this.d.intent(i, this.area);
  }

  scrollback(pane: number, ask: ScrollbackAsk): Promise<ScrollbackDone> {
    if (this.area === null || this.over) return Promise.resolve({ copy: null, note: null });
    return this.d.scrollback(pane, ask, this.area);
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.stopAll();
    this.d.stopped();
  }

  /** The session's layout, panes or focus changed, or its channel came or went. */
  update(): void {
    if (this.stopped || this.over || this.area === null) return;
    const ch = this.d.channel();
    const model = ch?.model.ready === true ? ch.model : null;
    if (model !== null) {
      // The session's channel has heard of a lost pane's end.
      for (const p of this.lost) if (!model.panes.has(p)) this.lost.delete(p);
      const focus = model.focus, was = this.shown;
      // Told when it changed: the pages are updated after every list.
      if (layoutTold(model.layout) && (was?.layout !== model.layout || was.focus?.tab !== focus?.tab || was.focus?.pane !== focus?.pane)) {
        this.shown = { layout: model.layout, focus };
        this.event({ kind: 'layout', layout: model.layout, focus });
      }
    }
    const noChannel = ch === null && this.d.noChannel();
    const live = new Set<number>();
    for (const [k, f] of this.fed) {
      const p = f.feed.pane ?? k;
      if (p !== null && f.feed.replayed) live.add(p);
    }
    const step = pageStep({ model, noChannel, fed: this.panes, lost: this.lost, live, focused: this.shown?.focus?.pane ?? null, area: this.area });
    if (step.do === 'wait') {
      // Nothing fed says why the page waits: it is told here, once for each reason.
      if (this.fed.size === 0 && ch?.attached !== true) this.tell(this.d.waiting());
      return;
    }
    // Those no longer in the session stop; those fed already are shown at their size or
    // hidden; the others start.
    for (const [k, f] of [...this.fed]) {
      const p = f.feed.pane ?? k;
      if (!step.panes.some((w) => w.pane === p)) { f.stop(); this.fed.delete(k); }
    }
    for (const w of step.panes) {
      const had = this.find(w.pane);
      if (had === null) this.start(w.pane, w.size, !w.shown);
      else if (w.shown) had.feed.show(w.size.cols, w.size.rows);
      else had.feed.hide();
    }
  }

  /** The session has gone: the page is told once. */
  sessionGone(): void {
    if (this.stopped || this.over) return;
    this.over = true;
    this.stopAll();
    this.event({ kind: 'gone' });
    this.d.gone();
  }

  private start(pane: number | null, size: Area, standby: boolean): void {
    this.told = null;
    const fed = this.d.feed(pane, (e) => {
      if (this.fed.get(pane) !== fed || this.stopped) return;
      if (e.kind === 'gone') { this.paneGone(pane, fed, e.gaveUp === true); return; }
      this.event({ kind: 'pane', pane: fed.feed.pane ?? pane ?? 0, e });
      // The shown tab's panes are live: the hidden tabs' may start (`pageStep`).
      if (e.kind === 'live') this.update();
    }, standby);
    this.fed.set(pane, fed);
    fed.feed.ready(size.cols, size.rows);
  }

  private stopAll(): void {
    for (const f of this.fed.values()) f.stop();
    this.fed.clear();
  }

  private tell(text: string): void {
    if (this.told === text) return;
    this.told = text;
    this.event({ kind: 'waiting', text });
  }

  /** A pane's feed said it has gone (`paneGoneStep`). */
  private paneGone(key: number | null, fed: Fed, gaveUp: boolean): void {
    if (paneGoneStep({ gaveUp, noChannel: this.d.noChannel() }) === 'session gone') { this.sessionGone(); return; }
    const pane = fed.feed.pane ?? key;
    if (pane !== null) this.lost.add(pane);
    fed.stop();
    this.fed.delete(key);
    this.update();
  }

  /** The feed of a pane, as hold names it. */
  private find(pane: number | null): Fed | null {
    for (const [k, f] of this.fed) if ((f.feed.pane ?? k) === pane) return f;
    return null;
  }

  /** The feed of the pane the page names: what was meant for one no longer fed is dropped. */
  private mine(pane: number): PaneFeed | null {
    const exact = this.find(pane);
    if (exact !== null) return exact.feed;
    // One feed whose pane hold hasn't named yet: the page names it 0.
    const only = this.fed.size === 1 ? [...this.fed.values()][0] : undefined;
    return pane === 0 && only?.feed.pane === null ? only.feed : null;
  }
}
