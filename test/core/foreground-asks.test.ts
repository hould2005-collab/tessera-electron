// What runs in front in a hold session's panes (src/core/foreground-asks.ts): 'F' asked of hold,
// answers taken in the order asked, what was said kept for a while.
import { describe, expect, test } from 'vitest';
import { ForegroundAsks, frontKeptMs, frontWaitMs } from '../../src/core/foreground-asks';
import type { PaneForeground } from '../../src/core/hold-frames';

function world() {
  const clock = { ms: 1000 };
  const timers: { at: number; f: () => void; on: boolean }[] = [];
  const w = { open: true, sent: 0 };
  const asks = new ForegroundAsks({
    now: () => clock.ms,
    send: () => { if (w.open) w.sent += 1; return w.open; },
    after: (ms, f) => { const t = { at: clock.ms + ms, f, on: true }; timers.push(t); return () => { t.on = false; }; },
  });
  /** The clock moves on, and the timers due go off. */
  const pass = (ms: number) => {
    clock.ms += ms;
    for (const t of timers) if (t.on && t.at <= clock.ms) { t.on = false; t.f(); }
  };
  const live = () => timers.filter((t) => t.on).length;
  return { asks, clock, w, pass, live };
}
const list = (...ids: number[]): PaneForeground[] => ids.map((id) => ({ id, pgid: 100 + id, name: 'zsh', folder: `/f${String(id)}` }));

describe("'F', asked of hold", () => {
  test('asked once, then what was said is used for 3 s, while it has the pane asked about', async () => {
    const w = world();
    const first = w.asks.get();
    w.asks.answered(list(1, 2));
    expect(await first).toEqual(list(1, 2));
    expect(w.live()).toBe(0);
    expect(await w.asks.get({ pane: 2 })).toEqual(list(1, 2));
    expect(w.w.sent).toBe(1);
    // A pane it doesn't have, or a fresh ask, goes to hold.
    void w.asks.get({ pane: 3 });
    void w.asks.get({ fresh: true });
    expect(w.w.sent).toBe(3);
    w.asks.answered(list(1, 2, 3));
    w.asks.answered(list(1, 2, 3));
    w.pass(frontKeptMs);
    void w.asks.get();
    expect(w.w.sent).toBe(4);
  });

  test("the panes changed: what was said isn't used again", async () => {
    const w = world();
    void w.asks.get();
    w.asks.answered(list(1));
    w.asks.forget();
    void w.asks.get();
    expect(w.w.sent).toBe(2);
    w.asks.answered(list(1));
    expect(await w.asks.get()).toEqual(list(1));
  });

  test('an answer late past 2 s: the ask is given what was said last, and the late answer is still its own', async () => {
    const w = world();
    const first = w.asks.get();
    w.pass(frontWaitMs);
    expect(await first).toBeNull();
    const second = w.asks.get();
    w.asks.answered(list(1));
    w.asks.answered(list(1, 2));
    expect(await second).toEqual(list(1, 2));
  });

  test('refused as busy: the oldest ask is answered with what was said, and the next ask takes the next answer at once', async () => {
    const w = world();
    void w.asks.get();
    w.asks.answered(list(1));
    w.pass(frontKeptMs);
    const busy = w.asks.get();
    const next = w.asks.get({ fresh: true });
    w.asks.answered(null);
    expect(await busy).toEqual(list(1));
    w.asks.answered(list(1, 2));
    expect(await next).toEqual(list(1, 2));
    expect(w.live()).toBe(0);
  });

  test('no channel: nothing is asked, and what was said is given; the channel closing answers every ask', async () => {
    const w = world();
    w.w.open = false;
    expect(await w.asks.get()).toBeNull();
    w.w.open = true;
    const a = w.asks.get();
    const b = w.asks.get();
    w.asks.closed();
    expect([await a, await b, w.live()]).toEqual([null, null, 0]);
  });
});
