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

export class LinkMux {
  /** What the link said of itself, first. */
  version: HoldVersion | null = null;
  /** Why the link can't be used: it speaks another protocol, or sent what can't be read. */
  problem: string | null = null;
  private readonly reader = new FrameReader({ channels: true, limit: maxServerFrame });
  private readonly channels = new Map<number, ChannelEnds>();
  private next = 1;

  /** `write`: to the link's stdin. */
  constructor(private readonly write: (bytes: Uint8Array) => void) {}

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
    this.write(toLink.attach(channel, session));
    this.write(onChannel(channel, toHold.hello(driver)));
    return channel;
  }

  send(channel: number, frames: readonly Uint8Array[]): void {
    if (!this.channels.has(channel)) return;
    for (const f of frames) this.write(onChannel(channel, f));
  }

  /** Detaches a channel: nothing of it is passed on from now. */
  detach(channel: number): void {
    if (this.channels.delete(channel)) this.write(toLink.detach(channel));
  }

  /** Bytes from the link's stdout, split anywhere. */
  read(bytes: Uint8Array): void {
    if (this.problem !== null) return;
    for (const f of this.reader.push(bytes)) {
      if (f.channel === 0) this.note(f);
      else if (f.type === 'P') { if (this.channels.has(f.channel)) this.write(onChannel(f.channel, toHold.pong())); }
      else this.channels.get(f.channel)?.frame(f);
      // Nothing more is taken from a link that hasn't said its version first, or said another protocol.
      if (!this.ready) return;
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
