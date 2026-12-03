// `hold link` for a host (M7 step 5, commit 4): the one process that carries every hold
// session's frames, a local process on This Mac and one ssh session of the connection
// elsewhere (`HolderHost.duplex`). What goes over it is src/core/hold-link.ts's; this starts
// the process, feeds it, and says when it is up and when it has gone.

import type { HoldVersion } from '../core/hold';
import { LinkMux, type ChannelEnds } from '../core/hold-link';
import type { HolderHost, HostDuplex } from './holder-host';

export interface LinkEvents {
  /** The link said its version, and it is the app's protocol: channels can be opened. */
  up(): void;
  /** It ended by itself, never started, or can't be used. Not called for `stop`. */
  down(why: string): void;
}

/** A link that hasn't said its version in this long (a host that took the session and then hung) is ended, and started again. */
export const linkSilentMs = 15_000;

export class HoldLink {
  private process: HostDuplex | null = null;
  private mux: LinkMux | null = null;
  /** Each start and stop makes what an older process still says count for nothing. */
  private run = 0;
  private starting = false;

  constructor(private readonly host: HolderHost, private readonly script: () => string, private readonly on: LinkEvents) {}

  /** Channels can be opened. */
  get up(): boolean { return this.process !== null && this.mux?.ready === true; }
  get version(): HoldVersion | null { return this.mux?.version ?? null; }
  /** It runs, or is being started. */
  get running(): boolean { return this.starting || this.process !== null; }

  /** Starts the link unless it runs. `up` or `down` follows. */
  async start(): Promise<void> {
    if (this.running) return;
    const run = ++this.run;
    this.starting = true;
    let process: HostDuplex | null = null;
    // Made first: what the link says can come before the start has answered.
    const mux = new LinkMux((bytes) => process?.write(bytes));
    this.mux = mux;
    void this.host.sleep(linkSilentMs).then(() => {
      if (run === this.run && mux.version === null) this.gone(`hold's link to ${this.host.name} said nothing`);
    });
    const made = await this.host.duplex(this.script(), {
      data: (bytes) => { if (run === this.run) this.read(mux, bytes); },
      end: (status) => { if (run === this.run) this.gone(`hold's link to ${this.host.name} ended${status === null ? '' : ` (${String(status)})`}`); },
      drain: () => { if (run === this.run) mux.drained(); },
    });
    if (run !== this.run) {
      // Stopped, or it ended, while it was being started.
      if (made.ok) made.value.stop();
      return;
    }
    this.starting = false;
    // Over: the wait for its version is for a process that runs.
    if (!made.ok) { this.run += 1; this.mux = null; this.on.down(made.message); return; }
    process = made.value;
    this.process = process;
    if (mux.ready) this.on.up();
  }

  private read(mux: LinkMux, bytes: Uint8Array): void {
    const said = mux.version !== null;
    mux.read(bytes);
    if (mux.problem !== null) { this.gone(mux.problem); return; }
    // Up only once there is a process to write to.
    if (!said && mux.ready && this.process !== null) this.on.up();
  }

  private gone(why: string): void {
    // Said first: the channels' ends then know why they closed.
    this.on.down(why);
    this.close();
  }

  private close(): void {
    this.run += 1;
    this.starting = false;
    const process = this.process, mux = this.mux;
    this.process = null;
    this.mux = null;
    process?.stop();
    mux?.down();
  }

  /** Ends the link. Its channels close ('link'). */
  stop(): void { this.close(); }

  /** A new channel to a session, with the hello said; null while the link isn't up. */
  attach(session: string, ends: ChannelEnds): number | null {
    return this.up && this.mux !== null ? this.mux.attach(session, ends) : null;
  }

  send(channel: number, frames: readonly Uint8Array[]): void { this.mux?.send(channel, frames); }
  detach(channel: number): void { this.mux?.detach(channel); }
}
