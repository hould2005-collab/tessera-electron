// One pane of a hold session, fed to a terminal of the app's (M7 step 5, commit 4): the app's
// side of a channel on hold's link, from the hello to the pane's end. It decides what to send
// hold and what to tell the terminal; src/host carries the frames, and the terminal (the pane's
// page) draws.
//
// A feed has a channel of its own on the link, so its pane can be let go and attached again
// without a word about the session's other panes, and a replay is told from live output by the
// channel it came on.
//
// The terminal says what it has drawn (`drawn`). One that falls more than `behindLimit` behind
// the live output is sent no more: its channel is let go, so hold keeps nothing for it, and
// when it has drawn what it was sent the pane is attached again and replayed, which brings it
// to now at the cost of one history, however much was printed meanwhile.

import { exitStatus, maxWrite, noPane, paneOf, refusal, replayEnd, sessionInfo, sizeOf, toHold, type Frame, type HoldColours } from './hold-frames';
import type { ChannelEnd } from './hold-link';

/** What a feed tells its terminal, in order. */
export type PaneEvent =
  /**
   * A replay follows: the terminal starts again from nothing. `gen` counts them: the terminal
   * says which replay's end it has shown, so one said of an earlier replay isn't taken for this one's.
   */
  | { kind: 'replay'; gen: number }
  /** The pane's size: where the replay starts and at each change in it, then whenever a driver changes it. */
  | { kind: 'size'; cols: number; rows: number }
  | { kind: 'output'; bytes: Uint8Array }
  /**
   * The replay ends here, and what follows is live. `driver`: this terminal is the pane's, so
   * its size and its answers to the program count. `redraw`: hold makes the program draw its
   * screen again, since the replay began after it was drawn.
   */
  | { kind: 'live'; cols: number; rows: number; driver: boolean; redraw: boolean; trimmed: boolean }
  /** Another terminal took the pane, or this one has it (back). */
  | { kind: 'driver'; on: boolean }
  /** The program ended. The pane stays, with its output, until `seen`. */
  | { kind: 'ended'; status: number }
  /**
   * The pane has gone, or its session: nothing more comes. `gaveUp`: the pane may be there,
   * but its channel closed too often to try again.
   */
  | { kind: 'gone'; gaveUp?: true }
  /** Not connected for now, and why. A replay follows when it is again. */
  | { kind: 'waiting'; text: string }
  /**
   * Something the person typed or pasted here didn't go, or not all of it: too long, or to a
   * program that isn't reading. `text` is for them to read.
   */
  | { kind: 'refused'; what: string; why: string; text: string };

/** What the terminal says of a refusal. */
export function refusedText(what: string, why: string): string {
  if (what === 'input' && why === 'too long') return 'Too long to paste at once.';
  if (what === 'input' && why === 'full') return 'The program isn\'t reading: only part of that was written.';
  return `hold refused ${what === '' ? 'it' : what}: ${why}`;
}

/** What a terminal does with its pane: the feed's verbs, as main and the tests hold them. */
export interface PaneHandle {
  /** The terminal is there, at this size: the feed starts. */
  ready(cols: number, rows: number): void;
  /**
   * What was typed, kept through a replay and sent when it ends; or (`answer`) the terminal's
   * own answer to the program, which only counts while the terminal shows what is live.
   */
  input(bytes: Uint8Array, answer?: boolean): void;
  /** The terminal has drawn this many more bytes of the output it was sent. */
  drawn(bytes: number): void;
  resize(cols: number, rows: number): void;
  /** The end of replay `gen` has been shown to the person. */
  seen(gen: number): void;
  /** What the program asked of the terminal that the app's own writes follow. */
  modes(m: { bracketed: boolean; appCursor: boolean }): void;
  /** The terminal has gone. */
  stop(): void;
}

export interface FeedOut {
  /** A new channel to the session, with the hello said. False while the link isn't up. */
  open(): boolean;
  /** Lets the channel go. */
  close(): void;
  /** On the channel, in order. */
  send(frames: readonly Uint8Array[]): void;
  event(e: PaneEvent): void;
}

export interface FeedOptions {
  /** The colours hold answers a program with while the app is away: given at each hello. */
  colours(): HoldColours;
  /** Why there is no link now, for the terminal to say. */
  waiting(): string;
  /** The pane to show; unset, the session's first that still runs, else its first. */
  pane?: number;
  /**
   * A terminal nobody sees (the app's headless one): it attaches as a standby (`toHold.standby`),
   * so it drives the pane only while nothing else does; it never sets the pane's size, takes the
   * pane only for the app's own writes, and answers the program only while it drives. A page's
   * terminal in a hidden tab starts as one too, and stops being one when shown (`show`).
   */
  standby?: boolean;
}

/** A channel that closes this many times in a row without a replay ending isn't tried again. */
const tries = 3;

/**
 * How far behind the live output a terminal may be, in bytes sent and not yet drawn. A replay
 * doesn't count: it is one history, which hold has bounded already.
 */
export const behindLimit = 4 << 20;

/**
 * The most kept of what is typed during a replay. Past it everything typed goes until the replay
 * ends: keys after a hole would be read as something else.
 */
export const typedLimit = 256 << 10;

/** How a verb's write through a feed ended: null when hold read it all, else why not ('lost': the channel closed first; 'busy'; hold's own word). */
export type WriteEnd = string | null;

/** How a write through a feed ends when its terminal turns out to show another pane, or none. */
export const otherPane = 'other';

/** Typed during a replay (`done` null), or the app's own write for `pane`, waiting for it to end. */
interface Typed { bytes: Uint8Array; done: ((end: WriteEnd) => void) | null; pane: number }

/** One of the app's own writes on its way: `why` once hold has refused part of it. */
interface Mark { done: (end: WriteEnd) => void; why: string | null }

/** A write through a feed: its end, and a way to take it back while it hasn't gone. */
export interface FeedWrite {
  end: Promise<WriteEnd>;
  /** True when it hadn't gone and now won't: the caller gave up waiting. */
  cancel(): boolean;
}

export class PaneFeed {
  /** The pane fed, once the session has said which it has. */
  pane: number | null;
  /** The program asked for bracketed paste, as the terminal last said. */
  bracketed = false;
  /** And for application cursor keys. */
  appCursor = false;
  private size: { cols: number; rows: number } | null = null;
  private channel = false;
  /** The replay has ended: what comes is live, and input is taken. */
  private live = false;
  private driver = false;
  private ended: number | null = null;
  private gone = false;
  private failed = 0;
  /** Typed during a replay, and the app's own writes (`done`), in order. */
  private typed: Typed[] = [];
  /** More was typed during this replay than is kept: the rest goes too. */
  private typedOver = false;
  /**
   * The answers to come to the marks around the app's own writes, in order: one before each
   * write and one after it. Refusals are of no frame in particular, so a write's own are those
   * that come between its two answers (`open`), and the rest are what was typed here.
   */
  private syncs: { mark: Mark; after: boolean }[] = [];
  /** The write whose first mark has been answered and whose second hasn't. */
  private open: Mark | null = null;
  /** The replays so far. */
  private gen = 0;
  /** `sent` when the program ended: the end is shown once that much is drawn. */
  private endAt = 0;
  private seenAsked = false;
  private seenSent = false;
  /** Output bytes given to the terminal, and those it says it has drawn. */
  private sent = 0;
  private shown = 0;
  /** `sent` when the last replay ended: what came before isn't counted as behind. */
  private liveFrom = 0;
  /** The terminal fell behind: its channel has the pane but isn't attached, until it has caught up. */
  private paused = false;
  /** As `FeedOptions.standby`, which a page's terminal changes as its tab is shown or hidden. */
  private standby: boolean;
  /** Shown while its replay ran, as a standby: it takes the pane once the replay ends. */
  private takeWhenLive = false;

  constructor(private readonly out: FeedOut, private readonly o: FeedOptions) {
    this.pane = o.pane ?? null;
    this.standby = o.standby === true;
  }

  /** Its replay has ended (even if its program has too): what it shows is the pane's. */
  get replayed(): boolean { return this.live; }

  /** A standby now: the app's headless terminal, or a page's in a hidden tab. */
  get standsBy(): boolean { return this.standby; }

  /** Input can go to the pane now. */
  get writable(): boolean { return this.live && this.ended === null; }

  /** How far the terminal is behind what it was sent, for the tests. */
  get behind(): number { return this.sent - this.shown; }

  // MARK: From the terminal

  /** The terminal is there, at this size: the feed starts. */
  ready(cols: number, rows: number): void {
    this.size = { cols, rows };
    if (!this.channel) this.connect();
  }

  /**
   * What was typed, or the terminal's answer to the program. A terminal that isn't the pane's
   * driver takes the pane first: the person is typing here now. False when it can't go: during
   * a replay (the terminal keeps what is typed until it ends), or after the end.
   */
  input(bytes: Uint8Array): boolean {
    const frames = this.inputFrames(bytes);
    if (frames === null) return false;
    this.out.send(frames);
    return true;
  }

  private inputFrames(bytes: Uint8Array): Uint8Array[] | null {
    if (!this.writable || this.pane === null || bytes.length === 0) return null;
    return [...(this.driver ? [] : [toHold.take(this.pane)]), ...toHold.input(this.pane, bytes)];
  }

  /**
   * The person is at this terminal's page, in another of its panes: this terminal drives its
   * pane too, which takes its size (step 6: the window typed in drives the tab it shows).
   */
  take(): void {
    if (this.writable && !this.paused && this.pane !== null && !this.driver && !this.standby) this.out.send([toHold.take(this.pane)]);
  }

  /**
   * The terminal's own input: what the person typed, or its answer to the program. During a
   * replay it is kept and sent when the replay ends, so keys pressed while a screen comes back
   * aren't lost; with no channel, or after the end, it goes nowhere.
   */
  type(bytes: Uint8Array, answer = false): void {
    // An answer is about output: while the terminal is behind or redrawing, about output from
    // before, which hold or an earlier terminal has answered.
    // A standby terminal's only while it drives: it never takes the pane to answer.
    if (answer && (!this.live || this.paused || (this.standby && !this.driver))) return;
    // Whole or not at all: half a bracketed paste leaves the program waiting for its end.
    if (bytes.length > maxWrite) { this.refused('input', 'too long'); return; }
    if (this.input(bytes) || !this.channel || this.live || this.ended !== null || this.gone || this.typedOver) return;
    if (this.typed.reduce((n, t) => n + (t.done === null ? t.bytes.length : 0), bytes.length) > typedLimit) { this.typedOver = true; return; }
    this.typed.push({ bytes, done: null, pane: 0 });
  }

  /**
   * The app's own write (`tessera send`) through this terminal, which stays the pane's driver.
   * During a replay it waits its turn with what is typed; before the session has said its
   * panes too, and ends 'other' if this terminal's then isn't `pane`. Null when this feed can't
   * carry it: no channel, another pane, the pane has ended, or the terminal is behind (it would
   * take the pane from the headless terminal that answers the program meanwhile).
   */
  write(bytes: Uint8Array, pane: number): FeedWrite | null {
    if (!this.channel || this.gone || this.paused || this.ended !== null || (this.pane !== null && this.pane !== pane)) return null;
    let waiting: Typed | null = null;
    const end = new Promise<WriteEnd>((done) => {
      if (this.writable) this.marked(bytes, done);
      else if (this.typed.reduce((n, t) => n + (t.done === null ? 0 : t.bytes.length), bytes.length) > maxWrite) done('busy');
      else { waiting = { bytes, done, pane }; this.typed.push(waiting); }
    });
    return {
      end,
      cancel: () => {
        const i = waiting === null ? -1 : this.typed.indexOf(waiting);
        if (i >= 0) this.typed.splice(i, 1);
        return i >= 0;
      },
    };
  }

  /** Writes between two marks, in one go: hold's answers to them say what of the input is this write's. */
  private marked(bytes: Uint8Array, done: (end: WriteEnd) => void): void {
    const mark: Mark = { done, why: null };
    this.out.send([toHold.sync(), ...(this.inputFrames(bytes) ?? []), toHold.sync()]);
    this.syncs.push({ mark, after: false }, { mark, after: true });
  }

  /** What waited or wasn't yet read is lost with its channel. */
  private lose(why: string): void {
    const waiting = [...this.typed.map((t) => t.done), ...this.syncs.filter((s) => s.after).map((s) => s.mark.done)];
    this.typed = [];
    this.syncs = [];
    this.open = null;
    this.typedOver = false;
    for (const done of waiting) done?.(why);
  }

  private refused(what: string, why: string): void {
    this.out.event({ kind: 'refused', what, why, text: refusedText(what, why) });
  }

  /** The terminal has drawn this many more bytes. One that has caught up is attached again. */
  drawn(bytes: number): void {
    this.shown = Math.min(this.sent, this.shown + Math.max(0, bytes));
    if (this.paused && this.shown >= this.sent) this.attach();
    this.sayIfSeen();
  }

  /**
   * The page shows this terminal (its tab came to the front): it drives its pane at this size,
   * as a shown terminal does, taking the pane from whoever drives it. A standby until now, it
   * stays one in hold's list, which may hand it the pane again; its size is set only while it
   * is shown.
   */
  show(cols: number, rows: number): void {
    if (!this.standby) { this.resize(cols, rows); return; }
    this.standby = false;
    this.size = { cols, rows };
    if (this.pane === null || this.paused || !this.writable) { this.takeWhenLive = true; return; }
    // Taken, the pane takes this size with it (see 'd'). Driven already, it takes it now,
    // after a take that does nothing then: another's take may be on its way.
    this.out.send(this.driver ? [toHold.take(this.pane), toHold.resize(this.pane, cols, rows)] : [toHold.take(this.pane)]);
  }

  /** Its tab is hidden: it keeps the pane at the size it has, and takes it no more, as a standby. */
  hide(): void {
    this.standby = true;
    this.takeWhenLive = false;
  }

  /** The terminal's size changed. Only the pane's driver sets the pane's size. */
  resize(cols: number, rows: number): void {
    const same = this.size?.cols === cols && this.size.rows === rows;
    this.size = { cols, rows };
    if (!same && !this.standby && this.writable && this.driver && this.pane !== null) this.out.send([toHold.resize(this.pane, cols, rows)]);
  }

  /**
   * The person has seen the pane's end: hold lets the pane go, and the session with its last.
   * Only the end of the replay now shown counts, and only once the terminal has drawn the
   * output up to it: hold forgets the pane at this word, and what wasn't drawn would be gone.
   */
  seen(gen: number): void {
    if (gen !== this.gen || this.ended === null) return;
    this.seenAsked = true;
    this.sayIfSeen();
  }

  private sayIfSeen(): void {
    if (!this.seenAsked || this.seenSent || this.ended === null || !this.channel || this.pane === null || this.shown < this.endAt) return;
    this.seenSent = true;
    this.out.send([toHold.seen(this.pane)]);
  }

  /** Day or Night changed. */
  colours(): void {
    if (this.channel) this.out.send([toHold.colours(this.o.colours())]);
  }

  /** The terminal has gone. */
  stop(): void {
    if (this.channel) this.out.close();
    this.channel = false;
    this.gone = true;
    this.lose('lost');
  }

  // MARK: From the link

  /** The link is up (again). */
  linkUp(): void {
    if (!this.channel && this.size !== null) this.connect();
  }

  /** Says again why it waits: hold's state on the host changed. */
  stillWaiting(): void {
    if (!this.channel && !this.gone && this.size !== null) this.out.event({ kind: 'waiting', text: this.o.waiting() });
  }

  frame(f: Frame): void {
    if (this.gone) return;
    if (f.type === 'S') { this.session(f); return; }
    if (f.type < 'a' || f.type > 'z') return;
    const p = paneOf(f.payload);
    if (p === null) return;
    if (p.pane === noPane) {
      // hold has read up to a mark (`toHold.sync`).
      const s = f.type === 'e' ? this.syncs.shift() : undefined;
      if (s === undefined) return;
      if (!s.after) { this.open = s.mark; return; }
      this.open = null;
      s.mark.done(s.mark.why);
      this.pauseIfBehind();
      return;
    }
    if (p.pane !== this.pane) return;
    switch (f.type) {
      case 'z': {
        const s = sizeOf(p.body);
        if (s !== null) this.out.event({ kind: 'size', ...s });
        break;
      }
      case 'o':
        this.sent += p.body.length;
        this.out.event({ kind: 'output', bytes: p.body });
        this.pauseIfBehind();
        break;
      case 'l': {
        const r = replayEnd(p.body);
        if (r === null) break;
        this.live = true;
        this.driver = r.driver;
        this.failed = 0;
        this.liveFrom = this.sent;
        this.out.event({ kind: 'live', cols: r.cols, rows: r.rows, driver: r.driver, redraw: r.redraw, trimmed: r.trimmed });
        this.typedOver = false;
        for (const t of this.typed.splice(0)) {
          if (t.done === null) this.input(t.bytes);
          else if (r.ended) t.done('ended');
          else this.marked(t.bytes, t.done);
        }
        // The terminal changed size while the replay ran.
        if (r.driver && !this.standby && !r.ended && this.size !== null && (this.size.cols !== r.cols || this.size.rows !== r.rows)) {
          this.out.send([toHold.resize(p.pane, this.size.cols, this.size.rows)]);
        }
        // Shown while it came back as a standby: it takes the pane now, and sets its size then.
        if (this.takeWhenLive && !r.driver && !this.standby && !r.ended) this.out.send([toHold.take(p.pane)]);
        this.takeWhenLive = false;
        break;
      }
      case 'd':
        this.driver = p.body[0] === 1;
        this.out.event({ kind: 'driver', on: this.driver });
        // The pane takes this terminal's size with it.
        if (this.driver && !this.standby && this.writable && this.size !== null) this.out.send([toHold.resize(p.pane, this.size.cols, this.size.rows)]);
        break;
      case 'x':
        // Behind, and not attached: the terminal has neither the program's last output nor a
        // way to get it once the end is seen. The replay brings both, and the end again.
        if (this.paused) { this.attach(); break; }
        this.ended = exitStatus(p.body);
        this.endAt = this.sent;
        this.out.event({ kind: 'ended', status: this.ended });
        this.lose('ended');
        break;
      case 'g': this.end(); break;
      case 'e': {
        const r = refusal(p.body);
        // The pane went between the session's word and the attach.
        if (r.what === 'attach') this.end();
        // The app's own write: its verb says so, not the terminal.
        else if (r.what === 'input' && this.open !== null) this.open.why ??= r.why;
        else this.refused(r.what, r.why);
        break;
      }
    }
  }

  closed(why: ChannelEnd): void {
    if (!this.channel) return;
    this.channel = false;
    this.live = false;
    this.paused = false;
    this.lose('lost');
    if (this.gone) return;
    if (why === 'link') { this.out.event({ kind: 'waiting', text: this.o.waiting() }); return; }
    // An ended pane goes once its end is seen: a channel closed after that closed as it was
    // meant to. One closed before is tried again, as for a running pane: the end is still to see.
    this.failed += 1;
    if (why === 'no session' || (this.ended !== null && this.seenSent)) { this.end(); return; }
    if (this.failed >= tries) { this.end(true); return; }
    // Its server dropped this client (it fell too far behind, or missed its pings): again.
    this.connect();
  }

  // MARK: The steps

  private connect(): void {
    if (this.gone || this.size === null) return;
    if (!this.out.open()) { this.out.event({ kind: 'waiting', text: this.o.waiting() }); return; }
    this.channel = true;
    this.live = false;
    this.paused = false;
    this.lose('lost');
    this.out.send([toHold.colours(this.o.colours())]);
  }

  /**
   * Pauses a terminal too far behind; not while one of the app's writes waits for its marks,
   * whose answers come on this channel only. They come as soon as hold reads them, so the
   * terminal is paused then, a little further behind.
   */
  private pauseIfBehind(): void {
    if (this.live && !this.paused && this.syncs.length === 0 && this.sent - Math.max(this.shown, this.liveFrom) > behindLimit) this.pause();
  }

  /**
   * The terminal is too far behind. A new channel holds the pane's place without attaching
   * until the terminal has drawn what it has. It doesn't take the pane: hold gives it to the
   * app's headless terminal, which answers the program meanwhile, and the next key typed here
   * takes it back (^C at a program that prints without end still reaches it at once).
   */
  private pause(): void {
    const pane = this.pane;
    if (pane === null) return;
    this.out.close();
    this.channel = false;
    this.lose('lost');
    if (!this.out.open()) {
      this.live = false;
      this.out.event({ kind: 'waiting', text: this.o.waiting() });
      return;
    }
    this.channel = true;
    this.paused = true;
    this.driver = false;
    this.out.send([toHold.colours(this.o.colours())]);
  }

  /** Attaches the pane on the channel, at the terminal's size: a replay follows. */
  private attach(): void {
    if (this.pane === null || this.size === null || !this.channel || this.gone) return;
    this.paused = false;
    this.live = false;
    this.ended = null;
    this.seenAsked = this.seenSent = false;
    this.gen += 1;
    this.out.event({ kind: 'replay', gen: this.gen });
    this.out.send([this.standby ? toHold.standby(this.pane) : toHold.attach(this.pane, this.size.cols, this.size.rows)]);
  }

  /** The session's own word, after the hello: which panes it has. */
  private session(f: Frame): void {
    const info = sessionInfo(f.payload);
    if (info === null || this.size === null) return;
    const wanted = this.pane;
    const pane = wanted === null ? info.panes.find((p) => !p.ended) ?? info.panes[0] : info.panes.find((p) => p.id === wanted);
    // The app's writes that waited for this word, for a pane this terminal doesn't show.
    this.typed = this.typed.filter((t) => {
      if (t.done === null || t.pane === pane?.id) return true;
      t.done(otherPane);
      return false;
    });
    if (pane === undefined) { this.end(); return; }
    this.pane = pane.id;
    // Behind: the pane is attached when the terminal has caught up (`drawn`). One that ended
    // before this channel was there, whose 'x' it won't hear, is attached now, as at 'x'.
    if (!this.paused || pane.ended) this.attach();
  }

  private end(gaveUp = false): void {
    if (this.gone) return;
    this.gone = true;
    this.live = false;
    // Nothing is attached again: the terminal keeps what it shows.
    this.paused = false;
    if (this.channel) this.out.close();
    this.channel = false;
    this.lose('lost');
    this.out.event(gaveUp ? { kind: 'gone', gaveUp } : { kind: 'gone' });
  }
}
