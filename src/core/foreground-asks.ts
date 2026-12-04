// What runs in front in a hold session's panes, asked of hold with 'F' on the session's channel
// (M7 step 6, commit 3). No I/O: the channel sends the frame and carries the answers, and the
// timer comes in from it.
//
// hold answers each 'F' in the order asked, with 'F' or, while 64 wait, an 'E' refusing
// "foreground" as busy. So each answer, or refusal, is the oldest ask's, even one given up on.

import type { PaneForeground } from './hold-frames';

/** How long what 'F' said is used before it is asked again, as zellij's pane folders are kept. */
export const frontKeptMs = 3000;
/** How long an answer is waited for. */
export const frontWaitMs = 2000;

export interface ForegroundAsksOut {
  now(): number;
  /** Sends 'F'; false when the channel isn't open. */
  send(): boolean;
  /** Calls `f` after `ms`; the function returned stops it. */
  after(ms: number, f: () => void): () => void;
}

type List = readonly PaneForeground[];
interface Ask { done: boolean; resolve(l: List | null): void; stop(): void }

export class ForegroundAsks {
  private kept: { at: number; list: List } | null = null;
  private readonly asks: Ask[] = [];

  constructor(private readonly out: ForegroundAsksOut) {}

  /**
   * Each running pane's foreground. What was said within `frontKeptMs` is used when it has
   * `pane` in it, unless `fresh`: a new pane's folder and a file's are taken from what is
   * there now. Null when hold can't be asked and nothing was said; what was said last when the
   * answer doesn't come in time.
   */
  get(o: { pane?: number; fresh?: boolean } = {}): Promise<List | null> {
    const k = this.kept;
    if (k !== null && o.fresh !== true && this.out.now() - k.at < frontKeptMs && (o.pane === undefined || k.list.some((x) => x.id === o.pane))) {
      return Promise.resolve(k.list);
    }
    if (!this.out.send()) return Promise.resolve(k?.list ?? null);
    return new Promise((resolve) => {
      const ask: Ask = { done: false, resolve, stop: () => undefined };
      ask.stop = this.out.after(frontWaitMs, () => { this.finish(ask, this.kept?.list ?? null); });
      this.asks.push(ask);
    });
  }

  /** hold's answer to the oldest ask: a list, or null for a refusal. */
  answered(list: List | null): void {
    if (list !== null) this.kept = { at: this.out.now(), list };
    const ask = this.asks.shift();
    if (ask !== undefined) this.finish(ask, list ?? this.kept?.list ?? null);
  }

  /** The panes changed: what was said is not used again. */
  forget(): void { this.kept = null; }

  /** The channel closed: no answer comes to what was asked. */
  closed(): void {
    for (const a of this.asks.splice(0)) this.finish(a, this.kept?.list ?? null);
  }

  private finish(a: Ask, l: List | null): void {
    if (a.done) return;
    a.done = true;
    a.stop();
    a.resolve(l);
  }
}
