// A hold session as the app keeps it (M7 step 6, commit 3).
//
// `SessionChannel`: one channel of the app's own to each session the list has, a driver that
// attaches to no pane. It hears the session's panes open, end and go, and its layout, into a
// `SessionLayout` (src/core/session-layout.ts), carries the layout's writes, and asks hold what
// the panes have in front (`F`).
//
// `PageSession`: a page's view of a session (`SessionHandle`). It feeds the page the focused
// pane, on a `PaneFeed` of its own, and feeds it another when the focus moves.

import { ForegroundAsks } from '../core/foreground-asks';
import { foregrounds, refusal, toHold, type HoldPane, type PaneForeground } from '../core/hold-frames';
import type { ChannelEnd, ChannelEnds } from '../core/hold-link';
import type { Area, Focus, Layout } from '../core/pane-layout';
import type { PaneEvent, PaneFeed } from '../core/pane-feed';
import { pageStep, paneGoneStep, SessionLayout, type KeptFocus, type PageIntent, type SessionEvent, type SessionHandle } from '../core/session-layout';

export interface SessionChannelOut {
  attach(session: string, ends: ChannelEnds): number | null;
  send(channel: number, frames: readonly Uint8Array[]): void;
  detach(channel: number): void;
  now(): number;
  /** The layout, the panes or the focus changed, or the channel came or went with the link. */
  changed(): void;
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
  /** A feed for a pane (the session's first that runs, for null), on a channel of its own. */
  feed(pane: number | null, event: (e: PaneEvent) => void): { feed: PaneFeed; stop(): void };
  intent(i: PageIntent, area: Area): void;
  /** The page's pane went with its session: the list is made again. */
  gone(): void;
  stopped(): void;
}

export class PageSession implements SessionHandle {
  /** The page's size in cells, once it is there. */
  area: Area | null = null;
  private fed: { feed: PaneFeed; stop(): void } | null = null;
  /** The pane fed, as asked for, or as hold named it. */
  private fedPane: number | null = null;
  /** A pane whose feed said it went, until the session's channel has heard so too. */
  private lost: number | null = null;
  /** What the page was last told it waits for, while nothing feeds it. */
  private told: string | null = null;
  /** The layout and focus the page was last told. */
  private shown: { layout: Layout; focus: Focus | null } | null = null;
  private over = false;
  private stopped = false;

  constructor(private readonly d: PageSessionDeps, private readonly event: (e: SessionEvent) => void) {}

  /** The pane the page is fed, once hold has said which. */
  get pane(): number | null { return this.fed === null ? null : this.fed.feed.pane ?? this.fedPane; }

  ready(area: Area): void {
    this.area = area;
    this.update();
  }

  resize(area: Area): void {
    this.area = area;
    this.update();
  }

  input(pane: number, bytes: Uint8Array, answer = false): void { this.mine(pane)?.type(bytes, answer); }
  drawn(pane: number, bytes: number): void { this.mine(pane)?.drawn(bytes); }
  seen(pane: number, gen: number): void { this.mine(pane)?.seen(gen); }

  modes(pane: number, m: { bracketed: boolean; appCursor: boolean }): void {
    const feed = this.mine(pane);
    if (feed === null) return;
    feed.bracketed = m.bracketed;
    feed.appCursor = m.appCursor;
  }

  intent(i: PageIntent): void {
    if (this.area !== null && !this.over) this.d.intent(i, this.area);
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.fed?.stop();
    this.fed = null;
    this.d.stopped();
  }

  /** The session's layout, panes or focus changed, or its channel came or went. */
  update(): void {
    if (this.stopped || this.over || this.area === null) return;
    const ch = this.d.channel();
    const model = ch?.model.ready === true ? ch.model : null;
    if (model !== null) {
      // The session's channel has heard of the lost pane's end, or it is still there and focused.
      if (this.lost !== null && !model.panes.has(this.lost)) this.lost = null;
      const focus = model.focus, was = this.shown;
      // Told when it changed: the pages are updated after every list.
      if (was?.layout !== model.layout || was.focus?.tab !== focus?.tab || was.focus?.pane !== focus?.pane) {
        this.shown = { layout: model.layout, focus };
        this.event({ kind: 'layout', layout: model.layout, focus });
      }
    }
    const noChannel = ch === null && this.d.noChannel();
    const step = pageStep({ model, noChannel, fed: this.fed === null ? null : { pane: this.pane }, lost: this.lost, area: this.area });
    switch (step.do) {
      case 'feed': this.start(step.pane, step.size); break;
      case 'resize': this.fed?.feed.resize(step.size.cols, step.size.rows); break;
      case 'wait':
        // Nothing fed says why the page waits: it is told here, once for each reason.
        if (this.fed === null && ch?.attached !== true) this.tell(this.d.waiting());
        break;
    }
  }

  /** The session has gone: the page is told once. */
  sessionGone(): void {
    if (this.stopped || this.over) return;
    this.over = true;
    this.fed?.stop();
    this.fed = null;
    this.event({ kind: 'gone' });
    this.d.gone();
  }

  private start(pane: number | null, size: Area): void {
    this.fed?.stop();
    this.told = null;
    this.lost = null;
    const fed = this.d.feed(pane, (e) => {
      if (this.fed !== fed || this.stopped) return;
      if (e.kind === 'gone') { this.paneGone(e.gaveUp === true); return; }
      this.event({ kind: 'pane', pane: fed.feed.pane ?? 0, e });
    });
    this.fed = fed;
    this.fedPane = pane;
    fed.feed.ready(size.cols, size.rows);
  }

  private tell(text: string): void {
    if (this.told === text) return;
    this.told = text;
    this.event({ kind: 'pane', pane: 0, e: { kind: 'waiting', text } });
  }

  /** The fed pane's feed said it has gone (`paneGoneStep`). */
  private paneGone(gaveUp: boolean): void {
    if (paneGoneStep({ gaveUp, noChannel: this.d.noChannel() }) === 'session gone') { this.sessionGone(); return; }
    this.lost = this.pane;
    this.fed?.stop();
    this.fed = null;
    this.update();
  }

  /** The feed, if it feeds this pane: what was meant for one no longer shown is dropped. */
  private mine(pane: number): PaneFeed | null {
    const feed = this.fed?.feed ?? null;
    return feed !== null && (feed.pane === pane || feed.pane === null) ? feed : null;
  }
}
