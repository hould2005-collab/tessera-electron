// The app's end of `hold link` (M7 step 5, commit 4): one relay per host carries every hold
// session the app talks to, each on a channel. This is what goes over the link's stdin and
// comes back on its stdout, with no process: src/host/hold-link.ts runs the process.
//
// The app is each session's client, not the link: it says hello on every channel, and it
// answers the servers' pings, so a link whose app has gone silent is dropped by the servers.
//
// A channel's number is never used again. The link may say a channel is free twice ("ended",
// then "not attached" for a detach that crossed it), and the second would otherwise name a
// channel since given to another session.

import type { HoldVersion } from './hold';
import { FrameReader, holdProtocol, linkNote, maxServerFrame, onChannel, toHold, toLink, type Frame } from './hold-frames';

/**
 * Why a channel closed without being asked to: nothing answers to the session's name; its
 * server closed the connection (the session ended, or the server dropped this client); the link
 * refused the channel; or the link itself has gone.
 */
export type ChannelEnd = 'no session' | 'ended' | 'refused' | 'link';

export interface ChannelEnds {
  /** A frame of the session's, in order. Pings aren't passed on: they are answered here. */
  frame(f: Frame): void;
  /** The channel is free, and nothing more comes on it. Not called for a channel the app closed. */
  closed(why: ChannelEnd): void;
}

/** About this much goes to the link's pipe in one write. */
export const linkWrite = 64 << 10;

/**
 * What waits to be written to the link's stdin. One pipe carries every session, so a long
 * paste to a program that reads slowly would hold everything behind it: the answers to the
 * servers' pings (a server drops a client silent for 20 s), and the other sessions' keys.
 *
 * So pongs go first; a channel's other frames go ahead of other channels' waiting input, never
 * ahead of their own channel's; and input goes a piece at a time, as the pipe takes it.
 */
export class LinkOut {
  private pongs: Uint8Array[] = [];
  private control: Uint8Array[] = [];
  private input: { channel: number; bytes: Uint8Array }[] = [];
  /** How many of a channel's frames wait behind input. */
  private readonly behind = new Map<number, number>();
  private full = false;

  /** `write`: to the pipe. False when it is full: `drained` then says when it takes more. */
  constructor(private readonly write: (bytes: Uint8Array) => boolean | undefined) {}

  /** The frames waiting, for the tests. */
  get waiting(): number { return this.pongs.length + this.control.length + this.input.length; }

  push(channel: number, bytes: Uint8Array, kind: 'pong' | 'control' | 'input'): void {
    if (kind === 'pong') this.pongs.push(bytes);
    else if (kind === 'control' && !this.behind.has(channel)) this.control.push(bytes);
    else {
      this.input.push({ channel, bytes });
      this.behind.set(channel, (this.behind.get(channel) ?? 0) + 1);
    }
    this.pump();
  }

  /** The pipe takes more. */
  drained(): void {
    this.full = false;
    this.pump();
  }

  private pump(): void {
    while (!this.full) {
      const batch = [...this.pongs, ...this.control];
      this.pongs = [];
      this.control = [];
      let n = batch.reduce((sum, b) => sum + b.length, 0);
      while (this.input.length > 0 && (batch.length === 0 || n + (this.input[0]?.bytes.length ?? 0) <= linkWrite)) {
        const next = this.input.shift();
        if (next === undefined) break;
        const left = (this.behind.get(next.channel) ?? 1) - 1;
        if (left > 0) this.behind.set(next.channel, left); else this.behind.delete(next.channel);
        batch.push(next.bytes);
        n += next.bytes.length;
      }
      if (batch.length === 0) return;
      const all = new Uint8Array(n);
      let at = 0;
      for (const b of batch) { all.set(b, at); at += b.length; }
      if (this.write(all) === false) this.full = true;
    }
  }
}

export class LinkMux {
  /** What the link said of itself, first. */
  version: HoldVersion | null = null;
  /** Why the link can't be used: it speaks another protocol, or sent what can't be read. */
  problem: string | null = null;
  private readonly reader = new FrameReader({ channels: true, limit: maxServerFrame });
  private readonly channels = new Map<number, ChannelEnds>();
  private next = 1;
  private readonly out: LinkOut;

  /** `write`: to the link's stdin. False when the pipe is full: `drained` says when it takes more. */
  constructor(write: (bytes: Uint8Array) => boolean | undefined) {
    this.out = new LinkOut(write);
  }

  /** The link's stdin takes more. */
  drained(): void { this.out.drained(); }

  private get broken(): boolean { return this.problem !== null; }

  /** The link has said its version, and it is the app's protocol. */
  get ready(): boolean { return this.version !== null && this.problem === null; }

  /** How many channels are open, for the tests. */
  get open(): number { return this.channels.size; }

  /**
   * Attaches a session to a new channel and says hello on it. The link reads its stdin in
   * order and dials before it reads on, so frames sent right after this reach the session; if
   * nothing answers to the name they are dropped, and `closed('no session')` follows.
   */
  attach(session: string, ends: ChannelEnds, driver = true): number {
    const channel = this.next++;
    this.channels.set(channel, ends);
    this.out.push(channel, toLink.attach(channel, session), 'control');
    this.out.push(channel, onChannel(channel, toHold.hello(driver)), 'control');
    return channel;
  }

  send(channel: number, frames: readonly Uint8Array[]): void {
    if (!this.channels.has(channel)) return;
    for (const f of frames) this.out.push(channel, onChannel(channel, f), f[0] === 0x69 ? 'input' : 'control');
  }

  /** Detaches a channel: nothing of it is passed on from now. */
  detach(channel: number): void {
    if (this.channels.delete(channel)) this.out.push(channel, toLink.detach(channel), 'control');
  }

  /** Bytes from the link's stdout, split anywhere. */
  read(bytes: Uint8Array): void {
    if (this.problem !== null) return;
    for (const f of this.reader.push(bytes)) {
      if (f.channel === 0) this.note(f);
      // Before its version nothing is a session's: passed over, so the version after it in the same read isn't lost.
      else if (this.version === null) continue;
      else if (f.type === 'P') { if (this.channels.has(f.channel)) this.out.push(f.channel, onChannel(f.channel, toHold.pong()), 'pong'); }
      else this.channels.get(f.channel)?.frame(f);
      // Nothing more is taken from a link that said another protocol.
      if (this.broken) return;
    }
    if (this.reader.problem !== null) this.problem = `hold's link sent ${this.reader.problem}`;
  }

  private note(f: Frame): void {
    const n = linkNote(f);
    switch (n?.kind) {
      case undefined: break;
      case 'version':
        this.version = { build: n.build, protocol: n.protocol };
        if (n.protocol !== holdProtocol) this.problem = `hold's link speaks protocol ${String(n.protocol)}, not ${String(holdProtocol)}`;
        break;
      case 'attached': break;
      case 'free':
        // "detached" answers the app's own detach, and "not attached" one that crossed an end.
        if (n.why === 'no session' || n.why === 'ended') this.end(n.channel, n.why);
        break;
      case 'refused': this.end(n.channel, 'refused'); break;
    }
  }

  private end(channel: number, why: ChannelEnd): void {
    const ends = this.channels.get(channel);
    if (ends === undefined) return;
    this.channels.delete(channel);
    ends.closed(why);
  }

  /** The link's process has gone: every channel with it. */
  down(): void {
    const all = [...this.channels.values()];
    this.channels.clear();
    for (const ends of all) ends.closed('link');
  }
}
