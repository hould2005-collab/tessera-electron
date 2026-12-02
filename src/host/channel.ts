// A shell kept open on a host over the ssh master (`channelLoop` in src/core/transfer.ts): the
// app's small commands cost one round trip each instead of a new ssh session.
//
// One request is written at a time, and the next only once the answer is in. So when a channel
// dies or a request runs past its time, only the request written can have run; the ones queued
// behind it never left this Mac and are safe to send elsewhere. 0.2 wrote every request at once,
// and ran everything pending again, so a paste or a new tab could happen twice.

import type { ChildProcessByStdio } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';
import { commandResult, type CommandResult } from '../core/command-result';
import { ChannelParser, channelRequest } from '../core/transfer';
import { utf8Decode } from '../core/utf8';
import { stopGroup } from './process';

export type ChannelOutcome =
  | { kind: 'answer'; result: CommandResult }
  /**
   * The channel can't answer. `mayHaveRun`: the request had been written to the host.
   * `timedOut`: it ran past its time, which is why the channel ended.
   */
  | { kind: 'lost'; mayHaveRun: boolean; timedOut: boolean };

interface Request { script: string; timeoutMs: number; resolve: (o: ChannelOutcome) => void }

export class ShellChannel {
  private readonly parser = new ChannelParser();
  private readonly queue: Request[] = [];
  private current: Request | null = null;
  private timer: NodeJS.Timeout | null = null;
  private dead = false;
  /**
   * Its process has ended. sshd counts the session until then: closed, the channel is dead at
   * once, but a new session asked for before this may still be turned away.
   */
  readonly ended: Promise<void>;
  private over = false;

  /** `child` runs the loop: ssh's `sh -c '<loop>'`, or a local sh in the tests. */
  constructor(private readonly child: ChildProcessByStdio<Writable, Readable, Readable>) {
    child.stdout.on('data', (b: Buffer) => { this.received(new Uint8Array(b)); });
    child.stderr.resume();
    this.ended = new Promise((resolve) => {
      child.once('exit', () => { this.over = true; resolve(); });
      child.once('error', () => { this.over = true; resolve(); });
    });
    child.on('exit', () => { this.close(); });
    child.on('error', () => { this.close(); });
  }

  get isDead(): boolean { return this.dead; }
  /** Its process has ended (`ended`, known now). */
  get hasEnded(): boolean { return this.over; }
  /** Requests not answered yet: the one written and those queued. */
  get pending(): number { return this.queue.length + (this.current ? 1 : 0); }

  run(script: string, timeoutMs: number): Promise<ChannelOutcome> {
    if (this.dead) return Promise.resolve({ kind: 'lost', mayHaveRun: false, timedOut: false });
    return new Promise((resolve) => {
      this.queue.push({ script, timeoutMs, resolve });
      this.next();
    });
  }

  /** Ends the channel. The request written may have run; the queued ones haven't. */
  close(timedOut = false): void {
    if (this.dead) return;
    this.dead = true;
    if (this.timer) clearTimeout(this.timer);
    // End of input ends the loop, which then removes its folder; killing it then could kill
    // that `rm`. A request still running is stopped at once.
    this.child.stdin.end();
    if (this.current) stopGroup(this.child);
    else if (this.child.exitCode === null) {
      const t = setTimeout(() => { stopGroup(this.child); }, 2000);
      t.unref();
      this.child.once('exit', () => { clearTimeout(t); });
    }
    // Before the loop said it was ready, nothing it was sent can have run.
    this.current?.resolve({ kind: 'lost', mayHaveRun: this.parser.isReady, timedOut });
    this.current = null;
    for (const r of this.queue.splice(0)) r.resolve({ kind: 'lost', mayHaveRun: false, timedOut: false });
  }

  private next(): void {
    if (this.dead || this.current) return;
    const r = this.queue.shift();
    if (!r) return;
    this.current = r;
    // Past its time the channel can't be trusted to stay in step: it ends.
    this.timer = setTimeout(() => { this.close(true); }, r.timeoutMs);
    this.child.stdin.write(channelRequest(r.script), (e) => { if (e) this.close(); });
  }

  private received(data: Uint8Array): void {
    for (const a of this.parser.feed(data)) {
      const r = this.current;
      if (!r) continue;
      if (this.timer) clearTimeout(this.timer);
      this.current = null;
      r.resolve({
        kind: 'answer',
        // The script's own status: not ssh's, even when it is 255.
        result: commandResult({ status: a.status, stdout: utf8Decode(a.out), stderr: utf8Decode(a.err), data: a.out }),
      });
    }
    this.next();
  }
}
