// hold's frames and the link's channels (src/core/hold-frames.ts): what the app sends, byte for
// byte as hold/main.go and hold/link.go read it, and what comes back, from reads split anywhere.
import { describe, expect, test } from 'vitest';
import * as F from '../../src/core/hold-frames';
import { terminalLook } from '../../src/core/terminal-look';
import { utf8Decode, utf8Encode } from '../../src/core/utf8';

const bytes = (...n: number[]) => Uint8Array.from(n);
const text = (b: Uint8Array) => utf8Decode(b);
const cat = (parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((p) => [...p]));
const read = (o: { channels: boolean; limit?: number }, chunks: Uint8Array[]) => {
  const r = new F.FrameReader({ channels: o.channels, limit: o.limit ?? 1 << 20 });
  const out = chunks.flatMap((c) => r.push(c)).map((f) => ({ channel: f.channel, type: f.type, payload: [...f.payload] }));
  return { out, problem: r.problem };
};

describe('encoding', () => {
  test('a frame is its type, its length as a big-endian uint32, its payload', () => {
    expect([...F.frame('P')]).toEqual([0x50, 0, 0, 0, 0]);
    expect([...F.frame('o', bytes(1, 2, 3))]).toEqual([0x6f, 0, 0, 0, 3, 1, 2, 3]);
    expect([...F.frame('o', new Uint8Array(0x01_02_03)).subarray(0, 5)]).toEqual([0x6f, 0, 1, 2, 3]);
  });
  test("a pane's frame starts its payload with the pane's id; on the link a frame has its channel first", () => {
    expect([...F.paneFrame('i', 0x0102, bytes(9))]).toEqual([0x69, 0, 0, 0, 5, 0, 0, 1, 2, 9]);
    expect([...F.onChannel(7, F.frame('P'))]).toEqual([0, 0, 0, 7, 0x50, 0, 0, 0, 0]);
  });
  test('what the app sends', () => {
    const body = (f: Uint8Array, skip = 5) => text(f.subarray(skip));
    expect(body(F.toHold.hello(true))).toBe('{"v":3,"driver":true}');
    expect(body(F.toHold.hello(false))).toBe('{"v":3,"driver":false}');
    expect(body(F.toHold.attach(2, 120, 40), 9)).toBe('{"cols":120,"rows":40,"redraw":"auto"}');
    expect([...F.toHold.attach(2, 1, 1).subarray(0, 9)]).toEqual([0x61, 0, 0, 0, 39, 0, 0, 0, 2]);
    expect([...F.toHold.resize(3, 300, 50)]).toEqual([0x72, 0, 0, 0, 8, 0, 0, 0, 3, 1, 44, 0, 50]);
    expect([...F.toHold.take(1)]).toEqual([0x64, 0, 0, 0, 4, 0, 0, 0, 1]);
    expect([...F.toHold.seen(1)][0]).toBe(0x6b);
    expect([...F.toHold.looked(2)]).toEqual([0x6d, 0, 0, 0, 4, 0, 0, 0, 2]);
    expect([...F.toHold.close(1)][0]).toBe(0x63);
    expect([...F.toHold.layout()]).toEqual([0x47, 0, 0, 0, 0]);
    expect(JSON.parse(body(F.toHold.open({ tag: 't1', cmd: ['/bin/zsh'], dir: '/x y', cols: 80, rows: 24 })))).toEqual({ tag: 't1', cmd: ['/bin/zsh'], dir: '/x y', cols: 80, rows: 24 });
    expect(JSON.parse(body(F.toHold.open({ tag: 't2', place: { of: 3, dir: 'down' }, cmd: ['sh'], dir: '', cols: 80, rows: 24 })))).toMatchObject({ tag: 't2', place: { of: 3, dir: 'down' } });
    expect(JSON.parse(body(F.toHold.open({ tag: 't3', place: { tab: true }, cmd: ['sh'], dir: '', cols: 80, rows: 24 })))).toMatchObject({ place: { tab: true } });
    expect([...F.toHold.foreground()]).toEqual([0x46, 0, 0, 0, 0]);
    expect(body(F.toHold.colours({ fg: 'rgb:f8f8/f8f8/f2f2', bg: 'rgb:2828/2a2a/3636', cursor: 'rgb:f8f8/f8f8/f2f2' }))).toBe('{"fg":"rgb:f8f8/f8f8/f2f2","bg":"rgb:2828/2a2a/3636","cursor":"rgb:f8f8/f8f8/f2f2"}');
    // The link's own channel: the channel it is about, then the session's name.
    expect([...F.toLink.attach(5, 'né')]).toEqual([0, 0, 0, 0, 0x2b, 0, 0, 0, 7, 0, 0, 0, 5, 0x6e, 0xc3, 0xa9]);
    expect([...F.toLink.detach(5)]).toEqual([0, 0, 0, 0, 0x2d, 0, 0, 0, 4, 0, 0, 0, 5]);
  });
  test('input goes in pieces hold takes, in order, and none for nothing', () => {
    const big = Uint8Array.from({ length: F.inputChunk * 2 + 5 }, (_, i) => i % 251);
    const frames = F.toHold.input(4, big);
    expect(frames.map((f) => f.length - 9)).toEqual([F.inputChunk, F.inputChunk, 5]);
    expect(frames.every((f) => f.length <= F.maxClientFrame)).toBe(true);
    expect([...cat(frames.map((f) => f.subarray(9)))]).toEqual([...big]);
    expect(F.toHold.input(4, new Uint8Array(0))).toEqual([]);
  });
  test("the look's colours, as a terminal reports them", () => {
    expect(F.oscColour('#F8f8f2')).toBe('rgb:f8f8/f8f8/f2f2');
    expect([F.oscColour('f8f8f2'), F.oscColour('#fff'), F.oscColour('#gggggg')]).toEqual([null, null, null]);
    expect(F.holdColours(terminalLook.theme)).toEqual({ fg: 'rgb:f8f8/f8f8/f2f2', bg: 'rgb:2828/2a2a/3636', cursor: 'rgb:f8f8/f8f8/f2f2' });
    expect(F.holdColours(terminalLook.light)).toEqual({ fg: 'rgb:1f1f/1f1f/1f1f', bg: 'rgb:ffff/fbfb/ebeb', cursor: 'rgb:1f1f/1f1f/1f1f' });
    expect(F.holdColours({})).toEqual({ fg: '', bg: '', cursor: '' });
  });
});

describe('reading frames from reads split anywhere', () => {
  const frames = [F.frame('S', utf8Encode('{"a":1}')), F.frame('P'), F.paneFrame('o', 3, bytes(0xff, 0, 0x1b)), F.frame('L', bytes(0, 0, 0, 1))];
  const want = [
    { channel: 0, type: 'S', payload: [...utf8Encode('{"a":1}')] }, { channel: 0, type: 'P', payload: [] },
    { channel: 0, type: 'o', payload: [0, 0, 0, 3, 0xff, 0, 0x1b] }, { channel: 0, type: 'L', payload: [0, 0, 0, 1] },
  ];
  test('whole, byte by byte, and split at every one place: inside the type, the length and the payload', () => {
    const all = cat(frames);
    expect(read({ channels: false }, [all])).toEqual({ out: want, problem: null });
    expect(read({ channels: false }, [...all].map((b) => bytes(b))).out).toEqual(want);
    for (let i = 0; i <= all.length; i++) expect(read({ channels: false }, [all.subarray(0, i), all.subarray(i)]).out).toEqual(want);
  });
  test("the link's stream: a channel before each frame, split inside it too", () => {
    const all = cat(frames.map((f, i) => F.onChannel(i === 1 ? 0x01020304 : i, f)));
    const onLink = want.map((f, i) => ({ ...f, channel: i === 1 ? 0x01020304 : i }));
    expect(read({ channels: true }, [all]).out).toEqual(onLink);
    for (let i = 0; i <= all.length; i++) expect(read({ channels: true }, [all.subarray(0, i), all.subarray(i)]).out).toEqual(onLink);
    for (let i = 0; i < all.length - 3; i++) expect(read({ channels: true }, [all.subarray(0, i), all.subarray(i, i + 3), all.subarray(i + 3)]).out).toEqual(onLink);
  });
  test('an empty read gives nothing, and a frame waits for its last byte', () => {
    const f = F.frame('o', bytes(1, 2));
    const r = new F.FrameReader({ channels: false, limit: 10 });
    expect(r.push(new Uint8Array(0))).toEqual([]);
    expect(r.push(f.subarray(0, f.length - 1))).toEqual([]);
    expect(r.push(f.subarray(f.length - 1)).map((x) => [...x.payload])).toEqual([[1, 2]]);
  });
  test('a frame at the limit is read; one over it ends the stream, with what came before it kept', () => {
    const fits = F.frame('o', new Uint8Array(8)), over = F.frame('o', new Uint8Array(9)), after = F.frame('P');
    expect(read({ channels: false, limit: 8 }, [fits]).out.length).toBe(1);
    const r = read({ channels: false, limit: 8 }, [cat([fits, over, after])]);
    expect([r.out.length, r.problem]).toEqual([1, 'a frame of 9 bytes, over the 8 allowed']);
    // The length alone says so: its payload is never waited for, nor room made for it.
    const huge = bytes(0x6f, 0xff, 0xff, 0xff, 0xff);
    expect(read({ channels: false, limit: F.maxServerFrame }, [huge]).problem).toBe(`a frame of 4294967295 bytes, over the ${String(F.maxServerFrame)} allowed`);
    const reader = new F.FrameReader({ channels: false, limit: 8 });
    reader.push(over);
    expect(reader.push(after)).toEqual([]);
  });
  test('a payload is its own bytes: a later read does not change a frame already given', () => {
    const r = new F.FrameReader({ channels: false, limit: 100 });
    const chunk = F.frame('o', bytes(1, 2, 3));
    const [got] = r.push(chunk);
    chunk.fill(0);
    r.push(F.frame('o', bytes(7, 7, 7)));
    expect([...(got?.payload ?? [])]).toEqual([1, 2, 3]);
  });
});

describe('what comes back', () => {
  const j = (v: unknown) => utf8Encode(JSON.stringify(v));
  test("a pane's frame, a size, a replay's end, an exit status", () => {
    expect(F.paneOf(bytes(0, 0, 1, 0, 5, 6))).toEqual({ pane: 256, body: bytes(5, 6) });
    expect(F.paneOf(bytes(0, 0, 1))).toBeNull();
    expect(F.sizeOf(bytes(1, 44, 0, 50))).toEqual({ cols: 300, rows: 50 });
    expect(F.sizeOf(bytes(1, 44, 0))).toBeNull();
    expect(F.replayEnd(j({ cols: 80, rows: 24, trimmed: true, keptBytes: 9, redraw: true, driver: true, ended: false })))
      .toEqual({ cols: 80, rows: 24, trimmed: true, redraw: true, driver: true, ended: false });
    expect(F.replayEnd(j({ cols: 80, rows: 24 }))).toEqual({ cols: 80, rows: 24, trimmed: false, redraw: false, driver: false, ended: false });
    expect([F.replayEnd(j({ rows: 24 })), F.replayEnd(utf8Encode('nope'))]).toEqual([null, null]);
    expect([F.exitStatus(utf8Encode('0')), F.exitStatus(utf8Encode('130')), F.exitStatus(utf8Encode('x'))]).toEqual([0, 130, 0]);
  });
  test("the session's word: its panes by id, with what each runs and whether it ended", () => {
    const s = F.sessionInfo(j({ name: 'proj', folder: '/p', panes: [
      { id: 3, command: ['/bin/zsh'], folder: '/p/x', cols: 90, rows: 30, ended: true, status: 2 },
      { id: 1, command: ['/bin/zsh', '-l'], folder: '/p', cols: 80, rows: 24, ended: false, status: null }, { command: [] },
    ] }));
    expect(s).toEqual({ name: 'proj', folder: '/p', panes: [
      { id: 1, command: ['/bin/zsh', '-l'], folder: '/p', cols: 80, rows: 24, ended: false, status: null, tag: '', place: null, attention: null },
      { id: 3, command: ['/bin/zsh'], folder: '/p/x', cols: 90, rows: 30, ended: true, status: 2, tag: '', place: null, attention: null },
    ] });
    expect([F.sessionInfo(j({ name: 'x' })), F.sessionInfo(utf8Encode('['))]).toEqual([null, null]);
    expect(F.openedPane(j({ id: 4, command: ['sh'], tag: 'tab-1' }))).toMatchObject({ id: 4, tag: 'tab-1', command: ['sh'], place: null });
    // Its place as its opener gave it, kept by hold; one the layout can't use is none.
    expect(F.openedPane(j({ id: 5, tag: 'p', place: { of: 4, dir: 'right' } }))?.place).toEqual({ of: 4, dir: 'right' });
    expect([{ tab: true }, { of: 0, dir: 'right' }, { of: 4, dir: 'up' }, 'right', null].map((place) => F.openedPane(j({ id: 5, place }))?.place)).toEqual([{ tab: true }, null, null, null, null]);
    expect(F.refusal(j({ what: 'input', why: 'full' }))).toEqual({ what: 'input', why: 'full', tag: '' });
    expect(F.refusal(utf8Encode('?'))).toEqual({ what: '', why: '', tag: '' });
  });
  test("a pane's facts (M7 step 7): in its JSON from a server that keeps them, and in 's'", () => {
    const facts = {
      title: '✳ Fix it', front: 'codex', bell: 5, seen: 4, ended: 0,
      reports: [{ state: 'working', app: 'codex', at: 1 }, { id: 'build/test', state: 'blocked', kind: 'permission', msg: 'Run it?', title: 'Tests', at: 2 }, { id: 'x' }],
      notice: { title: 'Codex', at: 3 },
    };
    const want = {
      title: '✳ Fix it', front: 'codex', bell: 5, seen: 4, ended: 0, notice: { title: 'Codex', body: '', at: 3 },
      reports: [
        { id: '', state: 'working', app: 'codex', kind: '', msg: '', title: '', at: 1 },
        { id: 'build/test', state: 'blocked', app: '', kind: 'permission', msg: 'Run it?', title: 'Tests', at: 2 },
      ],
    };
    expect(F.openedPane(j({ id: 4, attention: facts }))?.attention).toEqual(want);
    // An older server says none; hold's own JSON leaves out what is empty.
    expect(F.openedPane(j({ id: 4 }))?.attention).toBeNull();
    expect(F.readFacts({ reports: [] })).toEqual({ title: '', reports: [], notice: null, bell: 0, front: '', seen: 0, ended: 0 });
    expect(F.factsOf(j(facts))).toEqual(want);
    expect([F.factsOf(j({ title: 'x' })), F.factsOf(j({ reports: [1] })), F.factsOf(utf8Encode('{'))]).toEqual([null, null, null]);
  });
  test("'F': what each running pane has in front; one without an id or group is passed over", () => {
    expect(F.foregrounds(j([{ id: 1, pgid: 700, name: 'vim', folder: '/p/x y' }, { id: 2, pgid: 9 }, { pgid: 3 }, { id: 4 }]))).toEqual([
      { id: 1, pgid: 700, name: 'vim', folder: '/p/x y' }, { id: 2, pgid: 9, name: '', folder: '' },
    ]);
    expect([F.foregrounds(j([])), F.foregrounds(j({ id: 1 })), F.foregrounds(utf8Encode('['))]).toEqual([[], null, null]);
  });
  test("the link's own notes", () => {
    const about = (t: string, ch: number, why = '') => ({ type: t, payload: cat([bytes(0, 0, 0, ch), utf8Encode(why)]) });
    expect(F.linkNote({ type: 'V', payload: j({ build: 'abc', protocol: 1 }) })).toEqual({ kind: 'version', build: 'abc', protocol: 1 });
    expect(F.linkNote({ type: 'V', payload: utf8Encode('{}') })).toBeNull();
    expect(F.linkNote(about('+', 4))).toEqual({ kind: 'attached', channel: 4 });
    expect(F.linkNote(about('-', 4, 'no session'))).toEqual({ kind: 'free', channel: 4, why: 'no session' });
    expect(F.linkNote(about('E', 4, 'the channel is in use'))).toEqual({ kind: 'refused', channel: 4, why: 'the channel is in use' });
    expect([F.linkNote({ type: '-', payload: bytes(0, 0) }), F.linkNote(about('?', 1))]).toEqual([null, null]);
  });
});
