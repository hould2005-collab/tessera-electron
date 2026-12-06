// One pane fed to a terminal (src/core/pane-feed.ts), with a stand-in for the link: what the
// feed sends hold and what it tells the terminal, from the hello to the pane's end, and again
// when the link or the channel is lost.
import { describe, expect, test } from 'vitest';
import { FrameReader, frame, maxWrite, noPane, paneFrame, type HoldColours } from '../../src/core/hold-frames';
import type { ChannelEnd } from '../../src/core/hold-link';
import { behindLimit, PaneFeed, typedLimit, type PaneEvent } from '../../src/core/pane-feed';
import { utf8Decode, utf8Encode } from '../../src/core/utf8';
import { json, said } from '../support/fake-hold';

const night: HoldColours = { fg: 'rgb:f8f8/f8f8/f2f2', bg: 'rgb:2828/2a2a/3636', cursor: 'rgb:f8f8/f8f8/f2f2' };

/** A feed whose channel the test plays: `sent` is what it wrote, `events` what it told the terminal. */
function fed(o: { pane?: number; standby?: boolean } = {}) {
  const sent: string[] = [], events: string[] = [];
  const state = { up: true, opens: 0, closes: 0, colours: night, waiting: 'Connecting to hold on box.' };
  const show = (e: PaneEvent): string => {
    switch (e.kind) {
      case 'output': return `output ${utf8Decode(e.bytes)}`;
      case 'size': return `size ${String(e.cols)}x${String(e.rows)}`;
      case 'live': return `live ${String(e.cols)}x${String(e.rows)}${e.driver ? ' driver' : ''}${e.redraw ? ' redraw' : ''}${e.trimmed ? ' trimmed' : ''}`;
      case 'driver': return `driver ${e.on ? 'on' : 'off'}`;
      case 'ended': return `ended ${String(e.status)}`;
      case 'waiting': return `waiting: ${e.text}`;
      case 'refused': return `refused ${e.what}: ${e.why}`;
      case 'replay': case 'gone': return e.kind;
    }
  };
  const feed = new PaneFeed({
    open: () => { if (state.up) state.opens += 1; return state.up; },
    close: () => { state.closes += 1; },
    send: (frames) => {
      const r = new FrameReader({ channels: false, limit: 1 << 20 });
      for (const f of frames) sent.push(...r.push(f).map((x) => said({ ...x, channel: 1 }).slice(2)));
    },
    event: (e) => { events.push(show(e)); },
  }, { colours: () => state.colours, waiting: () => state.waiting, ...o });
  const get = (b: Uint8Array) => { for (const f of new FrameReader({ channels: false, limit: 1 << 20 }).push(b)) feed.frame(f); };
  const session = (panes: { id: number; ended?: boolean }[]) => { get(frame('S', json({ name: 'proj', panes: panes.map((p) => ({ ended: false, ...p })) }))); };
  const pane = (type: string, id: number, body: Uint8Array | string | object = new Uint8Array(0)) => {
    get(paneFrame(type, id, body instanceof Uint8Array ? body : typeof body === 'string' ? utf8Encode(body) : json(body)));
  };
  const live = (id: number, more: object = {}) => { pane('l', id, { cols: 80, rows: 24, driver: true, ...more }); };
  const take = () => ({ sent: sent.splice(0), events: events.splice(0) });
  return { feed, state, sent, events, session, pane, live, take, closed: (why: ChannelEnd) => { feed.closed(why); } };
}

/** hold's answer to a mark (`toHold.sync`). */
const answer = (f: ReturnType<typeof fed>) => { f.pane('e', noPane, { what: 'drive', why: 'no pane' }); };

/** Attached to pane 1 and live, as its driver. */
function attached() {
  const f = fed();
  f.feed.ready(80, 24);
  f.session([{ id: 1 }]);
  f.pane('z', 1, Uint8Array.of(0, 80, 0, 24));
  f.live(1);
  f.take();
  return f;
}

describe('attaching', () => {
  test("nothing until the terminal is there; then a channel, the colours, and on the session's word the pane at the terminal's size", () => {
    const f = fed();
    f.feed.linkUp();
    expect([f.state.opens, f.sent]).toEqual([0, []]);
    f.feed.ready(100, 30);
    expect([f.state.opens, f.take()]).toEqual([1, { sent: [`C ${JSON.stringify(night)}`], events: [] }]);
    f.session([{ id: 1 }]);
    expect(f.take()).toEqual({ sent: ['a 1 {"cols":100,"rows":30,"redraw":"auto"}'], events: ['replay'] });
    expect(f.feed.pane).toBe(1);
  });

  test("the session's first pane that still runs, else its first; a pane asked for by number is that one or none", () => {
    const first = fed();
    first.feed.ready(80, 24);
    first.session([{ id: 2, ended: true }, { id: 5 }, { id: 7 }]);
    expect(first.feed.pane).toBe(5);
    const ended = fed();
    ended.feed.ready(80, 24);
    ended.session([{ id: 2, ended: true }, { id: 3, ended: true }]);
    expect(ended.feed.pane).toBe(2);
    const asked = fed({ pane: 7 });
    asked.feed.ready(80, 24);
    asked.session([{ id: 5 }, { id: 7 }]);
    expect(asked.sent.at(-1)).toBe('a 7 {"cols":80,"rows":24,"redraw":"auto"}');
    const none = fed({ pane: 9 });
    none.feed.ready(80, 24);
    none.session([{ id: 5 }]);
    expect([none.events, none.state.closes]).toEqual([['gone'], 1]);
    const empty = fed();
    empty.feed.ready(80, 24);
    empty.session([]);
    expect(empty.events).toEqual(['gone']);
  });

  test("the replay comes in order: sizes and output, then live; other panes' frames are passed over", () => {
    const f = fed();
    f.feed.ready(80, 24);
    f.session([{ id: 1 }, { id: 2 }]);
    f.take();
    f.pane('z', 1, Uint8Array.of(0, 120, 0, 40));
    f.pane('o', 1, 'old ');
    f.pane('o', 2, 'not mine');
    f.pane('z', 1, Uint8Array.of(0, 80, 0, 24));
    f.pane('o', 1, 'new');
    f.pane('x', 2, '0');
    f.pane('g', 2);
    expect(f.feed.writable).toBe(false);
    f.live(1, { redraw: true, trimmed: true });
    f.pane('o', 1, 'live');
    expect(f.take()).toEqual({ sent: [], events: ['size 120x40', 'output old ', 'size 80x24', 'output new', 'live 80x24 driver redraw trimmed', 'output live'] });
    expect(f.feed.writable).toBe(true);
  });

  test('a terminal that changed size while the replay ran says its size when the replay ends', () => {
    const f = fed();
    f.feed.ready(80, 24);
    f.session([{ id: 1 }]);
    f.feed.resize(90, 20);
    expect(f.take().sent.slice(1)).toEqual(['a 1 {"cols":80,"rows":24,"redraw":"auto"}']);
    f.live(1);
    expect(f.take().sent).toEqual(['r 1 <00 5a 00 14>']);
  });
});

describe('typing, and whose the pane is', () => {
  test('input and resizes go to the pane; the same size again says nothing', () => {
    const f = attached();
    expect(f.feed.input(utf8Encode('ls\r'))).toBe(true);
    f.feed.resize(80, 24);
    f.feed.resize(120, 40);
    expect(f.take().sent).toEqual(['i 1 ls<0d>'.replace('ls<0d>', '<6c 73 0d>'), 'r 1 <00 78 00 28>']);
    expect(f.feed.input(new Uint8Array(0))).toBe(false);
  });

  test('input during a replay is not taken: the terminal keeps it until the replay ends', () => {
    const f = fed();
    f.feed.ready(80, 24);
    expect(f.feed.input(utf8Encode('x'))).toBe(false);
    f.session([{ id: 1 }]);
    expect(f.feed.input(utf8Encode('x'))).toBe(false);
    f.live(1);
    expect(f.feed.input(utf8Encode('x'))).toBe(true);
  });

  test('another terminal took the pane: this one sets no size, and takes the pane back with the next thing typed', () => {
    const f = attached();
    f.pane('d', 1, Uint8Array.of(0));
    f.feed.resize(100, 30);
    expect(f.take()).toEqual({ sent: [], events: ['driver off'] });
    f.feed.input(utf8Encode('a'));
    expect(f.take().sent).toEqual(['d 1', 'i 1 a']);
    // hold says it has it: the pane takes this terminal's size.
    f.pane('d', 1, Uint8Array.of(1));
    expect(f.take()).toEqual({ sent: ['r 1 <00 64 00 1e>'], events: ['driver on'] });
    f.feed.input(utf8Encode('b'));
    expect(f.take().sent).toEqual(['i 1 b']);
  });

  test('attached where another terminal stays the driver (an observer of the replay): the first key takes it', () => {
    const f = fed();
    f.feed.ready(80, 24);
    f.session([{ id: 1 }]);
    f.live(1, { driver: false, cols: 120, rows: 40 });
    f.take();
    f.feed.input(utf8Encode('q'));
    expect(f.take().sent).toEqual(['d 1', 'i 1 q']);
  });

  test('Day or Night changed: hold is given the colours it answers with', () => {
    const f = attached();
    f.state.colours = { fg: 'rgb:1f1f/1f1f/1f1f', bg: 'rgb:ffff/fbfb/ebeb', cursor: 'rgb:1f1f/1f1f/1f1f' };
    f.feed.colours();
    expect(f.take().sent).toEqual([`C ${JSON.stringify(f.state.colours)}`]);
  });

  test('what hold refuses is told', () => {
    const f = attached();
    f.pane('e', 1, { what: 'input', why: 'full' });
    expect(f.take().events).toEqual(['refused input: full']);
  });
});

describe("the pane's end", () => {
  test('the program ended: its status is told, nothing more is written, and seen lets the pane go', () => {
    const f = attached();
    f.feed.seen(1);
    expect(f.take().sent).toEqual([]);
    f.pane('o', 1, 'bye');
    f.pane('x', 1, '3');
    expect(f.take().events).toEqual(['output bye', 'ended 3']);
    expect([f.feed.writable, f.feed.input(utf8Encode('x'))]).toEqual([false, false]);
    f.feed.resize(10, 10);
    // Not before the terminal has drawn the last output: hold forgets the pane at this word.
    f.feed.seen(1);
    expect(f.take().sent).toEqual([]);
    f.feed.drawn(3);
    expect(f.take().sent).toEqual(['k 1']);
    // Once.
    f.feed.seen(1);
    f.feed.drawn(1);
    expect(f.take().sent).toEqual([]);
    // hold lets it go, and its session with it.
    f.pane('g', 1);
    f.closed('ended');
    expect([f.take().events, f.state.closes, f.state.opens]).toEqual([['gone'], 1, 1]);
  });

  test('a session whose pane had ended before the app came: its last output, its status, and gone once seen', () => {
    const f = fed();
    f.feed.ready(80, 24);
    f.session([{ id: 1, ended: true }]);
    f.pane('o', 1, 'last words');
    f.live(1, { driver: true, ended: true });
    f.pane('x', 1, '0');
    expect(f.take()).toEqual({ sent: [`C ${JSON.stringify(night)}`, 'a 1 {"cols":80,"rows":24,"redraw":"auto"}'], events: ['replay', 'output last words', 'live 80x24 driver', 'ended 0'] });
    // The end of an earlier replay, said late, isn't this one's.
    f.feed.drawn(10);
    f.feed.seen(0);
    f.feed.seen(2);
    expect(f.take().sent).toEqual([]);
    f.feed.seen(1);
    expect(f.take().sent).toEqual(['k 1']);
    // The server closed with its last pane, before the pane's own goodbye was read.
    f.closed('ended');
    expect([f.take().events, f.state.opens]).toEqual([['gone'], 1]);
  });

  test("an ended pane's channel dropped before its end was seen: attached again, and its end shown again", () => {
    const f = attached();
    f.pane('x', 1, '3');
    f.take();
    f.closed('ended');
    expect([f.state.opens, f.take().events]).toEqual([2, []]);
    f.session([{ id: 1, ended: true }]);
    expect(f.take().events).toEqual(['replay']);
  });

  test('the pane went between the session saying it and the attach', () => {
    const f = fed();
    f.feed.ready(80, 24);
    f.session([{ id: 1 }]);
    f.pane('e', 1, { what: 'attach', why: 'no pane' });
    expect(f.take().events).toEqual(['replay', 'gone']);
  });

  test('gone is said once, and nothing follows it', () => {
    const f = attached();
    f.pane('g', 1);
    f.pane('o', 1, 'late');
    f.closed('ended');
    f.feed.linkUp();
    f.feed.stillWaiting();
    expect([f.take().events, f.state.opens]).toEqual([['gone'], 1]);
  });

  test('the terminal goes: its channel is let go, and nothing is said after', () => {
    const f = attached();
    f.feed.stop();
    f.pane('o', 1, 'late');
    f.feed.linkUp();
    expect([f.take(), f.state.closes, f.state.opens]).toEqual([{ sent: [], events: [] }, 1, 1]);
  });
});

describe('losing the link, or the channel', () => {
  test('no link yet: the terminal is told why it waits, and the feed starts when the link is up', () => {
    const f = fed();
    f.state.up = false;
    f.state.waiting = "hold isn't answering on box yet.";
    f.feed.ready(80, 24);
    expect(f.take().events).toEqual(["waiting: hold isn't answering on box yet."]);
    f.state.waiting = 'box has no hold.';
    f.feed.stillWaiting();
    expect(f.take().events).toEqual(['waiting: box has no hold.']);
    f.state.up = true;
    f.feed.linkUp();
    f.session([{ id: 1 }]);
    expect(f.take()).toEqual({ sent: [`C ${JSON.stringify(night)}`, 'a 1 {"cols":80,"rows":24,"redraw":"auto"}'], events: ['replay'] });
    // Attached, it isn't waiting.
    f.feed.stillWaiting();
    expect(f.events).toEqual([]);
  });

  test('the link dropped and came back: the same pane is attached again, at the size the terminal has now, and replayed', () => {
    const f = attached();
    f.state.up = false;
    f.closed('link');
    expect(f.take().events).toEqual(['waiting: Connecting to hold on box.']);
    expect([f.feed.writable, f.feed.input(utf8Encode('x'))]).toEqual([false, false]);
    f.feed.resize(132, 43);
    expect([f.state.opens, f.take()]).toEqual([1, { sent: [], events: [] }]);
    f.state.up = true;
    f.feed.linkUp();
    // A pane opened since is not taken in its place.
    f.session([{ id: 1 }, { id: 2 }]);
    expect([f.state.opens, f.take()]).toEqual([2, { sent: [`C ${JSON.stringify(night)}`, 'a 1 {"cols":132,"rows":43,"redraw":"auto"}'], events: ['replay'] }]);
  });

  test("its server dropped the client: attached again at once; a session that has gone isn't", () => {
    const f = attached();
    f.closed('ended');
    expect([f.state.opens, f.take()]).toEqual([2, { sent: [`C ${JSON.stringify(night)}`], events: [] }]);
    f.closed('no session');
    expect([f.state.opens, f.take().events]).toEqual([2, ['gone']]);
  });

  test('a channel that keeps closing before a replay ends is given up; a replay that ends starts the count again', () => {
    const f = attached();
    f.closed('ended');
    f.session([{ id: 1 }]);
    f.live(1);
    for (let i = 0; i < 2; i++) f.closed('ended');
    expect(f.state.opens).toBe(4);
    f.closed('refused');
    expect([f.state.opens, f.events.at(-1)]).toEqual([4, 'gone']);
  });
});

describe('typed during a replay', () => {
  test('kept in order and sent when the replay ends; nothing is kept with no channel, or after the end', () => {
    const f = fed();
    f.feed.type(utf8Encode('lost'));
    f.feed.ready(80, 24);
    f.feed.type(utf8Encode('a'));
    f.session([{ id: 1 }]);
    f.feed.type(utf8Encode('b\r'));
    f.take();
    f.live(1);
    expect(f.take().sent).toEqual(['i 1 a', 'i 1 <62 0d>']);
    f.feed.type(utf8Encode('c'));
    expect(f.take().sent).toEqual(['i 1 c']);
    f.pane('x', 1, '0');
    f.feed.type(utf8Encode('d'));
    expect(f.take().sent).toEqual([]);
  });

  test('what was typed into a channel that closed is not typed into the next', () => {
    const f = fed();
    f.feed.ready(80, 24);
    f.session([{ id: 1 }]);
    f.feed.type(utf8Encode('rm -rf x\r'));
    f.closed('ended');
    f.session([{ id: 1 }]);
    f.take();
    f.live(1);
    expect(f.take().sent).toEqual([]);
  });

  test('no more than the limit is kept: the first keys stay, and nothing typed after the first that went', () => {
    const f = fed();
    f.feed.ready(80, 24);
    f.session([{ id: 1 }]);
    f.feed.type(new Uint8Array(typedLimit - 1).fill(0x61));
    f.feed.type(utf8Encode('bb'));
    // It would fit, but after a hole: "rm -rf " lost and "x" kept is another command.
    f.feed.type(utf8Encode('c'));
    f.take();
    f.live(1);
    const sent = f.take().sent;
    expect(sent.length).toBe(Math.ceil((typedLimit - 1) / (16 << 10)));
    expect(sent.some((s) => s.includes('bb') || s.endsWith('c'))).toBe(false);
    // Live again, keys go as they come; and the next replay keeps keys again.
    f.feed.type(utf8Encode('c'));
    expect(f.take().sent).toEqual(['i 1 c']);
  });

  test("the terminal's own answers aren't kept through a replay: they are about output from before", () => {
    const f = fed();
    f.feed.ready(80, 24);
    f.session([{ id: 1 }]);
    f.feed.type(utf8Encode('\x1b[?1;2c'), true);
    f.feed.type(utf8Encode('k'));
    f.take();
    f.live(1);
    expect(f.take().sent).toEqual(['i 1 k']);
    f.feed.type(utf8Encode('\x1b[?1;2c'), true);
    expect(f.take().sent).toEqual(['i 1 <1b 5b 3f 31 3b 32 63>']);
  });

  test('more than one write may be is refused whole, and said', () => {
    const f = attached();
    f.feed.type(new Uint8Array(maxWrite + 1).fill(0x61));
    expect(f.take()).toEqual({ sent: [], events: ['refused input: too long'] });
    f.feed.type(new Uint8Array(maxWrite).fill(0x61));
    expect(f.take().sent.length).toBe(maxWrite / (16 << 10));
  });
});

describe("the app's own writes, through the terminal's feed", () => {
  const ends = (p: Promise<string | null> | undefined) => {
    const got: (string | null)[] = [];
    void p?.then((e) => { got.push(e); });
    return got;
  };
  const tick = () => new Promise<void>((r) => { setTimeout(r, 0); });

  const mark = `d ${String(noPane)}`;

  test("written on the feed's channel between two marks: done when hold says it has read the second", async () => {
    const f = attached();
    const got = ends(f.feed.write(utf8Encode('ls\r'), 1)?.end);
    expect(f.take().sent).toEqual([mark, 'i 1 <6c 73 0d>', mark]);
    answer(f);
    await tick();
    expect(got).toEqual([]);
    answer(f);
    await tick();
    expect([got, f.take().events]).toEqual([[null], []]);
  });

  test('during a replay it waits its turn with what is typed, and the terminal stays the driver', async () => {
    const f = fed();
    f.feed.ready(80, 24);
    // Before the session has said its panes: kept, and given back if the terminal's isn't that one.
    const early = ends(f.feed.write(utf8Encode('e'), 1)?.end), other = ends(f.feed.write(utf8Encode('o'), 2)?.end);
    f.session([{ id: 1 }]);
    await tick();
    expect([early, other]).toEqual([[], ['other']]);
    expect(f.feed.write(utf8Encode('x'), 2)).toBeNull();
    f.feed.type(utf8Encode('a'));
    const got = ends(f.feed.write(utf8Encode('b'), 1)?.end);
    f.feed.type(utf8Encode('c'));
    f.take();
    f.live(1);
    expect(f.take().sent).toEqual([mark, 'i 1 e', mark, 'i 1 a', mark, 'i 1 b', mark, 'i 1 c']);
    for (let i = 0; i < 4; i++) answer(f);
    await tick();
    expect([early, got]).toEqual([[null], [null]]);
  });

  test('a write that waits for a replay can be taken back until it goes, and then never goes', () => {
    const f = fed();
    f.feed.ready(80, 24);
    f.session([{ id: 1 }]);
    const w = f.feed.write(utf8Encode('rm x'), 1);
    expect(w?.cancel()).toBe(true);
    f.take();
    f.live(1);
    expect(f.take().sent).toEqual([]);
    // Once gone, it can't be.
    const sent = attached().feed.write(utf8Encode('y'), 1);
    expect(sent?.cancel()).toBe(false);
  });

  test("a program that isn't reading: the verb is told, not the terminal; what is typed there is the terminal's to say", async () => {
    const f = attached();
    const got = ends(f.feed.write(utf8Encode('x'), 1)?.end);
    answer(f);
    f.pane('e', 1, { what: 'input', why: 'full' });
    answer(f);
    await tick();
    expect([got, f.take().events]).toEqual([['full'], []]);
    f.pane('e', 1, { what: 'input', why: 'full' });
    expect(f.take().events).toEqual(['refused input: full']);
  });

  test("a paste typed here refused while a verb's write waits: the terminal's, and the verb's write went whole", async () => {
    const f = attached();
    f.feed.type(utf8Encode('a long paste'));
    const got = ends(f.feed.write(utf8Encode('x'), 1)?.end);
    // hold read the paste before the verb's first mark.
    f.pane('e', 1, { what: 'input', why: 'full' });
    answer(f);
    answer(f);
    await tick();
    expect([got, f.take().events]).toEqual([[null], ['refused input: full']]);
  });

  test('the channel closed, or the program ended, before hold said it had read it: lost, and said', async () => {
    const f = attached();
    const a = ends(f.feed.write(utf8Encode('x'), 1)?.end);
    f.closed('link');
    await tick();
    expect(a).toEqual(['lost']);
    const g = attached();
    const b = ends(g.feed.write(utf8Encode('x'), 1)?.end);
    g.pane('x', 1, '0');
    await tick();
    expect(b).toEqual(['ended']);
    expect(g.feed.write(utf8Encode('x'), 1)).toBeNull();
    // hold refused it, the pane having ended first: ended, and the answers after are nobody's.
    const h = attached();
    const c = ends(h.feed.write(utf8Encode('x'), 1)?.end);
    answer(h);
    h.pane('e', 1, { what: 'input', why: 'ended' });
    answer(h);
    await tick();
    expect(c).toEqual(['ended']);
  });

  test('more waiting through a replay than one write may be: busy', async () => {
    const f = fed();
    f.feed.ready(80, 24);
    f.session([{ id: 1 }]);
    const a = ends(f.feed.write(new Uint8Array(maxWrite), 1)?.end);
    const b = ends(f.feed.write(utf8Encode('x'), 1)?.end);
    await tick();
    expect([a, b]).toEqual([[], ['busy']]);
  });
});

describe("a standby terminal (the app's headless one)", () => {
  /** Live on pane 1 as a standby, `driving` or under another terminal that drives it. */
  const standby = (driving: boolean) => {
    const f = fed({ pane: 1, standby: true });
    f.feed.ready(80, 24);
    f.take();
    f.session([{ id: 1 }]);
    const attachedAs = f.take().sent;
    f.pane('z', 1, Uint8Array.of(0, 100, 0, 30));
    f.live(1, { cols: 100, rows: 30, driver: driving });
    f.take();
    return { ...f, attachedAs };
  };

  test('attached as a standby, at no size of its own, with no redraw', () => {
    expect(standby(false).attachedAs).toEqual(['a 1 {"cols":0,"rows":0,"redraw":"never","standby":true}']);
  });

  test("it never sets the pane's size: not at a resize, nor when it gets the pane", () => {
    const f = standby(true);
    f.feed.resize(90, 20);
    f.pane('d', 1, Uint8Array.of(0));
    f.pane('d', 1, Uint8Array.of(1));
    expect(f.take().sent).toEqual([]);
  });

  test('its answers go while it drives, and never take the pane', () => {
    const f = standby(false);
    f.feed.type(utf8Encode('\x1b[2;1R'), true);
    expect(f.take().sent).toEqual([]);
    f.pane('d', 1, Uint8Array.of(1));
    f.take();
    f.feed.type(utf8Encode('\x1b[2;1R'), true);
    expect(f.take().sent).toEqual(['i 1 <1b 5b 32 3b 31 52>']);
    f.pane('d', 1, Uint8Array.of(0));
    f.feed.type(utf8Encode('\x1b[3;1R'), true);
    expect(f.take().sent).toEqual([]);
  });

  test("the app's own write through it takes the pane, as a write does", () => {
    const f = standby(false);
    void f.feed.write(utf8Encode('x'), 1);
    expect(f.take().sent).toEqual([`d ${String(noPane)}`, 'd 1', 'i 1 x', `d ${String(noPane)}`]);
  });

  test('behind: the new channel takes nothing, and the pane is attached again as a standby', () => {
    const f = standby(true);
    for (let i = 0; i < 9; i++) f.pane('o', 1, new Uint8Array(1 << 19).fill(0x2e));
    expect(f.take().sent).toEqual([`C ${JSON.stringify(night)}`]);
    f.session([{ id: 1 }]);
    f.feed.drawn(1 << 30);
    expect(f.take().sent).toEqual(['a 1 {"cols":0,"rows":0,"redraw":"never","standby":true}']);
  });
});

describe("a page's terminal in a hidden tab", () => {
  /** On pane 1 as a standby, until its replay ends (`live`), `driving` or under another terminal. */
  const hidden = (live: boolean, driving = false) => {
    const f = fed({ pane: 1, standby: true });
    f.feed.ready(80, 24);
    f.session([{ id: 1 }]);
    f.pane('z', 1, Uint8Array.of(0, 100, 0, 30));
    if (live) f.live(1, { cols: 100, rows: 30, driver: driving });
    f.take();
    return f;
  };

  test("shown, it takes the pane, then sets the pane's size to its own; driving it already, it sets the size at once", () => {
    const f = hidden(true);
    expect(f.feed.replayed).toBe(true);
    f.feed.show(90, 20);
    expect(f.take().sent).toEqual(['d 1']);
    f.pane('d', 1, Uint8Array.of(1));
    expect(f.take().sent).toEqual(['r 1 <00 5a 00 14>']);
    // A take first, which does nothing to a pane it drives: another's may be on its way.
    const g = hidden(true, true);
    g.feed.show(90, 20);
    expect(g.take().sent).toEqual(['d 1', 'r 1 <00 5a 00 14>']);
    // Shown, it is as a shown terminal: it resizes the pane, and a key takes it back.
    g.feed.resize(70, 20);
    g.pane('d', 1, Uint8Array.of(0));
    g.feed.take();
    expect(g.take().sent).toEqual(['r 1 <00 46 00 14>', 'd 1']);
  });

  test('shown during its replay: it takes the pane once the replay ends, unless it drives it then', () => {
    const f = hidden(false);
    expect(f.feed.replayed).toBe(false);
    f.feed.show(90, 20);
    expect(f.take().sent).toEqual([]);
    f.live(1, { cols: 100, rows: 30, driver: false });
    expect(f.take().sent).toEqual(['d 1']);
    const g = hidden(false);
    g.feed.show(90, 20);
    g.live(1, { cols: 100, rows: 30, driver: true });
    expect(g.take().sent).toEqual(['r 1 <00 5a 00 14>']);
  });

  test("hidden again: it keeps the pane at its size, resizes nothing, and takes the pane no more", () => {
    const f = hidden(true, true);
    f.feed.show(90, 20);
    f.feed.hide();
    f.take();
    f.feed.resize(70, 20);
    f.pane('d', 1, Uint8Array.of(0));
    f.feed.take();
    f.pane('d', 1, Uint8Array.of(1));
    expect(f.take().sent).toEqual([]);
    // Shown and hidden before its replay ended: it takes nothing.
    const g = hidden(false);
    g.feed.show(90, 20);
    g.feed.hide();
    g.live(1, { cols: 100, rows: 30, driver: false });
    expect(g.take().sent).toEqual([]);
  });

  test('one that was never a standby, shown, is resized as before; hidden during its replay, it sets no size when the replay ends', () => {
    const f = attached();
    f.feed.show(90, 20);
    expect(f.take().sent).toEqual(['r 1 <00 5a 00 14>']);
    f.closed('ended');
    f.feed.linkUp();
    f.session([{ id: 1 }]);
    f.feed.hide();
    f.take();
    f.live(1, { cols: 100, rows: 30, driver: true });
    expect(f.take().sent).toEqual([]);
  });

  test('shown while behind, or with no channel: attached again as a driver, at its size', () => {
    const f = hidden(true, true);
    for (let i = 0; i < 9; i++) f.pane('o', 1, new Uint8Array(1 << 19).fill(0x2e));
    f.session([{ id: 1 }]);
    f.take();
    f.feed.show(90, 20);
    expect(f.take().sent).toEqual([]);
    f.feed.drawn(1 << 30);
    expect(f.take().sent).toEqual(['a 1 {"cols":90,"rows":20,"redraw":"auto"}']);
    const g = hidden(true);
    g.closed('link');
    g.feed.show(90, 20);
    g.feed.linkUp();
    g.session([{ id: 1 }]);
    expect(g.take().sent).toEqual([`C ${JSON.stringify(night)}`, 'a 1 {"cols":90,"rows":20,"redraw":"auto"}']);
  });
});

describe('a terminal that falls behind', () => {
  /** Half a megabyte: a megabyte and its header is more than the test's reader takes. */
  const half = new Uint8Array(1 << 19).fill(0x2e);
  const mb = (f: ReturnType<typeof fed>, n: number) => { for (let i = 0; i < 2 * n; i++) f.pane('o', 1, half); };
  /** Live, with `n` MB of output sent since. */
  const printed = (n: number) => {
    const f = attached();
    mb(f, n);
    f.take();
    return f;
  };

  test('within the limit nothing changes, and what it draws is counted', () => {
    const f = printed(4);
    expect([f.feed.behind, f.state.closes]).toEqual([behindLimit, 0]);
    f.feed.drawn(1 << 20);
    mb(f, 1);
    expect([f.feed.behind, f.state.closes]).toEqual([behindLimit, 0]);
    // It can't have drawn more than it was sent.
    f.feed.drawn(1 << 30);
    expect(f.feed.behind).toBe(0);
  });

  test("past the limit: its channel is let go, the new one doesn't take the pane until a key is typed, and nothing more is sent to draw", () => {
    const f = printed(4);
    f.pane('o', 1, utf8Encode('x'));
    // Meanwhile hold gives the pane to the app's headless terminal, which answers the program.
    expect(f.take()).toEqual({ sent: [`C ${JSON.stringify(night)}`], events: ['output x'] });
    expect([f.state.closes, f.state.opens, f.feed.writable]).toEqual([1, 2, true]);
    // The new channel's session: not attached yet.
    f.session([{ id: 1 }]);
    expect(f.take()).toEqual({ sent: [], events: [] });
    // ^C: the pane is taken with it until hold says this channel has it.
    // The app's own write isn't carried: it would take the pane without anyone typing.
    expect(f.feed.write(utf8Encode('x'), 1)).toBeNull();
    f.feed.type(Uint8Array.of(3));
    expect(f.take().sent).toEqual(['d 1', 'i 1 <03>']);
    f.pane('d', 1, Uint8Array.of(1));
    f.take();
    f.feed.type(Uint8Array.of(3));
    expect(f.take().sent).toEqual(['i 1 <03>']);
  });

  test("past the limit while a verb's write waits for its marks: paused once it is answered, and the write went", async () => {
    const f = printed(4);
    const got: (string | null)[] = [];
    void f.feed.write(utf8Encode('x'), 1)?.end.then((e) => { got.push(e); });
    f.pane('o', 1, utf8Encode('y'));
    expect(f.state.closes).toBe(0);
    answer(f);
    answer(f);
    await new Promise<void>((r) => { setTimeout(r, 0); });
    expect([got, f.state.closes, f.state.opens]).toEqual([[null], 1, 2]);
  });

  test('caught up: the pane is attached again and replayed, at the size the terminal has now', () => {
    const f = printed(4);
    f.pane('o', 1, utf8Encode('x'));
    f.session([{ id: 1 }]);
    f.feed.resize(100, 30);
    f.take();
    f.feed.drawn(behindLimit);
    expect(f.take()).toEqual({ sent: [], events: [] });
    f.feed.drawn(1);
    expect(f.take()).toEqual({ sent: ['a 1 {"cols":100,"rows":30,"redraw":"auto"}'], events: ['replay'] });
    // The replay is one history: however long, it isn't "behind".
    f.pane('z', 1, Uint8Array.of(0, 80, 0, 24));
    mb(f, 6);
    f.live(1, { cols: 100, rows: 30 });
    expect([f.state.closes, f.feed.behind]).toEqual([1, 6 << 20]);
    // Live output on top of it counts from where the replay ended.
    mb(f, 4);
    expect(f.state.closes).toBe(1);
    f.pane('o', 1, utf8Encode('y'));
    expect(f.state.closes).toBe(2);
  });

  test('a replay alone, however long, pauses nothing', () => {
    const f = fed();
    f.feed.ready(80, 24);
    f.session([{ id: 1 }]);
    mb(f, 8);
    expect(f.state.closes).toBe(0);
    f.live(1);
    expect(f.state.closes).toBe(0);
  });

  test('the program ended while the terminal was behind: attached at once, so the replay holds its last output before the end is said', () => {
    const f = attached();
    for (let i = 0; i < 9; i++) f.pane('o', 1, new Uint8Array(512 << 10));
    f.take();
    // Paused: the channel has the pane, and isn't attached. Its end comes to every client.
    f.pane('x', 1, '3');
    expect(f.take()).toEqual({ sent: ['a 1 {"cols":80,"rows":24,"redraw":"auto"}'], events: ['replay'] });
    f.pane('o', 1, 'last words');
    f.live(1, { ended: true });
    f.pane('x', 1, '3');
    expect(f.take().events).toEqual(['output last words', 'live 80x24 driver', 'ended 3']);
    // Seen only once the terminal has drawn it all: the 4.5 MB from before, and the replay.
    f.feed.seen(2);
    f.feed.drawn(9 * (512 << 10));
    expect(f.take().sent).toEqual([]);
    f.feed.drawn(10);
    expect(f.take().sent).toEqual(['k 1']);
  });

  test("the program ended as the terminal was paused, before the new channel's hello: the session says so, and it is attached at once", () => {
    const f = attached();
    for (let i = 0; i < 9; i++) f.pane('o', 1, new Uint8Array(512 << 10));
    f.take();
    // The end went to the clients there then: this channel has only the session's word for it.
    f.session([{ id: 1, ended: true }]);
    expect(f.take()).toEqual({ sent: ['a 1 {"cols":80,"rows":24,"redraw":"auto"}'], events: ['replay'] });
    f.pane('o', 1, 'last words');
    f.live(1, { ended: true });
    f.pane('x', 1, '3');
    expect(f.take().events).toEqual(['output last words', 'live 80x24 driver', 'ended 3']);
  });

  test('the pane went while the terminal was behind: gone, and what it draws afterwards attaches nothing', () => {
    const f = attached();
    for (let i = 0; i < 9; i++) f.pane('o', 1, new Uint8Array(512 << 10));
    f.take();
    f.pane('g', 1);
    expect(f.take().events).toEqual(['gone']);
    // It would have been a replay of nothing, over the output the terminal still shows.
    f.feed.drawn(9 * (512 << 10));
    expect(f.take()).toEqual({ sent: [], events: [] });
  });

  test('an answer from a terminal that is behind goes nowhere: it is about output from before', () => {
    const f = attached();
    for (let i = 0; i < 9; i++) f.pane('o', 1, new Uint8Array(512 << 10));
    f.take();
    f.feed.type(utf8Encode('\x1b[1;1R'), true);
    expect(f.take().sent).toEqual([]);
    // What the person types still does (^C at a program that prints without end).
    f.feed.type(Uint8Array.of(3));
    expect(f.take().sent).toEqual(['d 1', 'i 1 <03>']);
  });

  test('the pane ended while the terminal caught up: the replay brings its end', () => {
    const f = printed(4);
    f.pane('o', 1, utf8Encode('x'));
    f.session([{ id: 1, ended: true }]);
    f.feed.drawn(behindLimit + 1);
    f.take();
    f.live(1, { ended: true });
    f.pane('x', 1, '0');
    expect(f.take().events).toEqual(['live 80x24 driver', 'ended 0']);
  });

  test('the pane went meanwhile: gone', () => {
    const f = printed(4);
    f.pane('o', 1, utf8Encode('x'));
    f.take();
    f.session([{ id: 2 }]);
    expect(f.take().events).toEqual(['gone']);
  });

  test('no link for the new channel: the terminal waits, and the link coming back replays', () => {
    const f = printed(4);
    f.state.up = false;
    f.pane('o', 1, utf8Encode('x'));
    expect(f.take().events).toEqual(['output x', 'waiting: Connecting to hold on box.']);
    expect(f.feed.writable).toBe(false);
    f.state.up = true;
    f.feed.linkUp();
    f.session([{ id: 1 }]);
    expect(f.take().events).toEqual(['replay']);
  });

  test('the link lost while it caught up: nothing is attached on the dead channel', () => {
    const f = printed(4);
    f.pane('o', 1, utf8Encode('x'));
    f.closed('link');
    f.take();
    f.feed.drawn(behindLimit + 1);
    expect(f.take()).toEqual({ sent: [], events: [] });
  });
});
