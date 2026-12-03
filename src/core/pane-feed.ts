// One pane of a hold session, fed to a terminal of the app's (M7 step 5, commit 4): the app's
// side of a channel on hold's link, from the hello to the pane's end. It decides what to send
// hold and what to tell the terminal; src/host carries the frames, and the terminal (the pane's
// page) draws.
//
// A feed has a channel of its own on the link, so its pane can be let go and attached again
// without a word about the session's other panes, and a replay is told from live output by the
// channel it came on.

import { exitStatus, paneOf, refusal, replayEnd, sessionInfo, sizeOf, toHold, type Frame, type HoldColours } from './hold-frames';
import type { ChannelEnd } from './hold-link';

/** What a feed tells its terminal, in order. */
export type PaneEvent =
  /** A replay follows: the terminal starts again from nothing. */
  | { kind: 'replay' }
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
  /** The pane has gone, or its session: nothing more comes. */
  | { kind: 'gone' }
  /** Not connected for now, and why. A replay follows when it is again. */
  | { kind: 'waiting'; text: string }
  /** hold turned something down (input to a program that isn't reading). */
  | { kind: 'refused'; what: string; why: string };

/** What a terminal does with its pane: the feed's verbs, as main and the tests hold them. */
export interface PaneHandle {
  /** The terminal is there, at this size: the feed starts. */
  ready(cols: number, rows: number): void;
  /** What was typed, or the terminal's answer to the program. */
  input(bytes: Uint8Array): void;
  resize(cols: number, rows: number): void;
  /** The pane's end has been shown to the person. */
  seen(): void;
  /** What the program asked of the terminal that the app's own writes follow. */
  modes(m: { bracketed: boolean }): void;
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
}

/** A channel that closes this many times in a row without a replay ending isn't tried again. */
const tries = 3;

export class PaneFeed {
  /** The pane fed, once the session has said which it has. */
  pane: number | null;
  /** The program asked for bracketed paste, as the terminal last said. */
  bracketed = false;
  private size: { cols: number; rows: number } | null = null;
  private channel = false;
  /** The replay has ended: what comes is live, and input is taken. */
  private live = false;
  private driver = false;
  private ended: number | null = null;
  private gone = false;
  private failed = 0;

  constructor(private readonly out: FeedOut, private readonly o: FeedOptions) {
    this.pane = o.pane ?? null;
  }

  /** Input can go to the pane now. */
  get writable(): boolean { return this.live && this.ended === null; }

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
    if (!this.writable || this.pane === null || bytes.length === 0) return false;
    this.out.send([...(this.driver ? [] : [toHold.take(this.pane)]), ...toHold.input(this.pane, bytes)]);
    return true;
  }

  /** The terminal's size changed. Only the pane's driver sets the pane's size. */
  resize(cols: number, rows: number): void {
    const same = this.size?.cols === cols && this.size.rows === rows;
    this.size = { cols, rows };
    if (!same && this.writable && this.driver && this.pane !== null) this.out.send([toHold.resize(this.pane, cols, rows)]);
  }

  /** The person has seen the pane's end: hold lets the pane go, and the session with its last. */
  seen(): void {
    if (this.ended !== null && this.channel && this.pane !== null) this.out.send([toHold.seen(this.pane)]);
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
    if (p.pane !== this.pane) return;
    switch (f.type) {
      case 'z': {
        const s = sizeOf(p.body);
        if (s !== null) this.out.event({ kind: 'size', ...s });
        break;
      }
      case 'o': this.out.event({ kind: 'output', bytes: p.body }); break;
      case 'l': {
        const r = replayEnd(p.body);
        if (r === null) break;
        this.live = true;
        this.driver = r.driver;
        this.failed = 0;
        this.out.event({ kind: 'live', cols: r.cols, rows: r.rows, driver: r.driver, redraw: r.redraw, trimmed: r.trimmed });
        // The terminal changed size while the replay ran.
        if (r.driver && !r.ended && this.size !== null && (this.size.cols !== r.cols || this.size.rows !== r.rows)) {
          this.out.send([toHold.resize(p.pane, this.size.cols, this.size.rows)]);
        }
        break;
      }
      case 'd':
        this.driver = p.body[0] === 1;
        this.out.event({ kind: 'driver', on: this.driver });
        // The pane takes this terminal's size with it.
        if (this.driver && this.writable && this.size !== null) this.out.send([toHold.resize(p.pane, this.size.cols, this.size.rows)]);
        break;
      case 'x':
        this.ended = exitStatus(p.body);
        this.out.event({ kind: 'ended', status: this.ended });
        break;
      case 'g': this.end(); break;
      case 'e': {
        const r = refusal(p.body);
        // The pane went between the session's word and the attach.
        if (r.what === 'attach') this.end();
        else this.out.event({ kind: 'refused', what: r.what, why: r.why });
        break;
      }
    }
  }

  closed(why: ChannelEnd): void {
    if (!this.channel) return;
    this.channel = false;
    this.live = false;
    if (this.gone) return;
    if (why === 'link') { this.out.event({ kind: 'waiting', text: this.o.waiting() }); return; }
    // An ended pane's session goes once its end is seen: that is how it was meant to close.
    this.failed += 1;
    if (why === 'no session' || this.ended !== null || this.failed >= tries) { this.end(); return; }
    // Its server dropped this client (it fell too far behind, or missed its pings): again.
    this.connect();
  }

  // MARK: The steps

  private connect(): void {
    if (this.gone || this.size === null) return;
    if (!this.out.open()) { this.out.event({ kind: 'waiting', text: this.o.waiting() }); return; }
    this.channel = true;
    this.live = false;
    this.out.send([toHold.colours(this.o.colours())]);
  }

  /** The session's own word, after the hello: which panes it has. */
  private session(f: Frame): void {
    const info = sessionInfo(f.payload);
    if (info === null || this.size === null) return;
    const wanted = this.pane;
    const pane = wanted === null ? info.panes.find((p) => !p.ended) ?? info.panes[0] : info.panes.find((p) => p.id === wanted);
    if (pane === undefined) { this.end(); return; }
    this.pane = pane.id;
    this.ended = null;
    this.out.event({ kind: 'replay' });
    this.out.send([toHold.attach(pane.id, this.size.cols, this.size.rows)]);
  }

  private end(): void {
    if (this.gone) return;
    this.gone = true;
    this.live = false;
    if (this.channel) this.out.close();
    this.channel = false;
    this.out.event({ kind: 'gone' });
  }
}
