// HoldHolder's link and its panes (M7 step 5, commit 4), against a `hold link` in memory
// (test/support/sim-hold.ts): the link started once hold is ready and again when it ends, a
// terminal's pane attached and attached again, and the verbs that write to a pane. And a
// session's tabs and panes (step 6, commit 3): its layout kept, the page fed the focused pane.
// The real hold is test/thismac/hold-link.test.ts and test/hosts/hold-link.test.ts.
import { afterEach, describe, expect, test } from 'vitest';
import { commandResult } from '../../src/core/command-result';
import { holdVersionLine, sendReturnAfterMs } from '../../src/core/hold';
import { holdProtocol, maxWrite } from '../../src/core/hold-frames';
import { behindLimit, type PaneEvent } from '../../src/core/pane-feed';
import { devProfile, hostSide } from '../../src/core/profile';
import { utf8Decode, utf8Encode } from '../../src/core/utf8';
import { HoldHolder } from '../../src/host/hold-holder';
import { linkSilentMs } from '../../src/host/hold-link';
import type { HolderHost } from '../../src/host/holder-host';
import { panePage, type PanePage } from '../support/page-session';
import { simHold } from '../support/sim-hold';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const binaries = mkdtempSync(join(tmpdir(), 'zm-panes-'));
const carried = { build: 'b2', protocol: 1 };
writeFileSync(join(binaries, 'hold-linux-arm64'), 'the bytes');
writeFileSync(join(binaries, 'manifest.json'), JSON.stringify({ ...carried, targets: { 'linux-arm64': { file: 'hold-linux-arm64', size: 9, sha256: 'x' } } }));

const esc = '\x1b';
const until = (f: () => boolean) => expect.poll(f, { interval: 5, timeout: 3000 }).toBe(true);
const open: HoldHolder[] = [];
afterEach(() => { for (const h of open.splice(0)) h.away(); });
process.on('exit', () => { rmSync(binaries, { recursive: true, force: true }); });

function world(o: { jobMs?: number; mirrorAll?: boolean } = {}) {
  const sim = simHold();
  const log: string[] = [];
  const state: { now: HolderHost['state'] } = { now: { kind: 'ready' } };
  let listed = 0;
  /** Sessions whose server an older hold started, speaking a protocol below the app's window; and a newer one, above it. */
  const older = new Set<string>();
  const newer = new Set<string>();
  /** Every wait asked of the host, in ms: they are cut to 20 ms here. */
  const sleeps: number[] = [];
  /** What proj's first pane had been written as each wait began. */
  const written: string[] = [];
  /** The host's clock, in ms. */
  const clock = { ms: 2000 };
  /** How many times the holder said its agents changed, and polled with nothing new. */
  const agentsTold = { changed: 0, polled: 0 };
  const host: HolderHost = {
    name: 'box', isLocal: false, side: hostSide(devProfile('/Users/me', '/tmp/'), 'x'), home: '/home/zm',
    get state() { return state.now; },
    run: (script) => {
      if (!script.includes('" list ')) return Promise.resolve(commandResult({ status: 0, overSSH: true, stdout: `${holdVersionLine(carried)}\n` }));
      listed += 1;
      const lines = [...sim.sessions].map(([name, panes]) => JSON.stringify({ name, socket: name, folder: '/p', created: 1, build: 'b2', protocol: older.has(name) ? 1 : newer.has(name) ? holdProtocol + 1 : holdProtocol, clients: 0, panes: panes.map((p) => ({ id: p.id, ended: p.ended })) }));
      return Promise.resolve(commandResult({ status: 0, overSSH: true, stdout: lines.join('\n') }));
    },
    runDirect: () => Promise.resolve(commandResult({ status: 0, overSSH: true })),
    stream: () => ({ ok: false, message: 'none' }),
    duplex: (script, to) => sim.duplex(script, to),
    reconnect: () => undefined, now: () => clock.ms,
    sleep: (ms) => {
      sleeps.push(ms);
      written.push(sim.sessions.get('proj')?.[0]?.input ?? '');
      return new Promise((r) => setTimeout(r, Math.min(ms, 20)));
    },
    log: (l) => { log.push(l); },
    events: { listed: () => undefined, agentsChanged: () => { agentsTold.changed += 1; }, agentsPolled: () => { agentsTold.polled += 1; } },
  };
  const holder = new HoldHolder(host, { binaries, system: () => 'Linux aarch64', pollMs: 15, ...o });
  open.push(holder);
  /** A terminal on a session: what it was told, as text. */
  const terminal = (session: string) => {
    const events: string[] = [];
    const show = (e: PaneEvent) => (e.kind === 'output' ? `output ${utf8Decode(e.bytes)}` : e.kind === 'waiting' ? `waiting: ${e.text}` : e.kind === 'ended' ? `ended ${String(e.status)}`
      : e.kind === 'size' ? `size ${String(e.cols)}x${String(e.rows)}` : e.kind === 'live' ? `live ${String(e.cols)}x${String(e.rows)}` : e.kind === 'driver' ? `driver ${e.on ? 'on' : 'off'}` : e.kind);
    let gen = 0;
    const page = panePage((ev) => holder.session(session, ev), (e) => {
      if (e.kind === 'replay') gen = e.gen;
      // As a page that draws what it gets.
      if (e.kind === 'output' && draws.on) handle.drawn(e.bytes.length);
      events.push(e.kind === 'refused' ? `refused: ${e.text}` : show(e));
    });
    if (page === null) throw new Error('no page');
    const handle: PanePage = page;
    const draws = { on: true };
    return { events, handle, draws, take: () => events.splice(0), seen: () => { handle.seen(gen); } };
  };
  return { sim, holder, log, state, terminal, sleeps, written, older, newer, clock, agentsTold, listed: () => listed };
}

/** hold ready and its link up, with a session `proj` of one pane. */
async function up(o: { jobMs?: number; mirrorAll?: boolean } = {}) {
  const w = world(o);
  w.sim.add('proj');
  w.holder.ready(() => true);
  await until(() => w.holder.linkUp);
  return w;
}

describe('the link', () => {
  test('started once hold is ready on the host, one for the host, with the link script', async () => {
    const w = world();
    expect([w.sim.starts, w.holder.linkUp]).toEqual([0, false]);
    w.holder.ready(() => true);
    await until(() => w.holder.linkUp);
    // The poll goes on, and starts no second one.
    const lists = w.listed();
    await until(() => w.listed() >= lists + 3);
    expect([w.sim.starts, w.log]).toEqual([1, ['box: hold b2 is there']]);
  });

  test('it ended by itself: said once, started again, and the terminals attached again with a replay', async () => {
    const w = await up();
    const t = w.terminal('proj');
    t.handle.ready(80, 24);
    await until(() => t.events.includes('live 80x24'));
    w.sim.output('proj', 1, 'one');
    await until(() => t.events.includes('output one'));
    t.take();
    w.sim.kill(1);
    await until(() => t.events.includes('live 80x24'));
    expect(t.take()).toEqual(["waiting: hold's link to box ended (1)", 'replay', 'driver on', 'size 80x24', 'output one', 'live 80x24']);
    expect([w.sim.starts, w.log.at(-1)]).toEqual([2, "box: hold's link to box ended (1)"]);
  });

  test('the connection made again: the link stops with it, the terminal says it waits, and it comes back with the next', async () => {
    const w = await up();
    const t = w.terminal('proj');
    t.handle.ready(80, 24);
    await until(() => t.events.includes('live 80x24'));
    t.take();
    w.state.now = { kind: 'connecting', step: 'Reconnecting to box', attempt: 1 } as HolderHost['state'];
    w.holder.away();
    expect([w.sim.running, t.take()]).toEqual([false, ['waiting: Not connected to box.']]);
    w.state.now = { kind: 'ready' };
    w.holder.ready(() => true);
    await until(() => t.events.includes('live 80x24'));
    expect(w.sim.starts).toBe(2);
  });

  test('no ssh session to spare for it: the terminal is told, and it is tried again', async () => {
    const w = world();
    w.sim.add('proj');
    w.sim.refuse = 'link:box has no ssh session to spare for hold\'s link.';
    w.holder.ready(() => true);
    const t = w.terminal('proj');
    await until(() => w.log.includes("box: box has no ssh session to spare for hold's link."));
    t.handle.ready(80, 24);
    expect(t.take().at(-1)).toBe("waiting: box has no ssh session to spare for hold's link.");
    w.sim.refuse = null;
    await until(() => t.events.includes('live 80x24'));
    expect(w.log.filter((l) => l.includes('spare')).length).toBe(1);
    // The wait for a link's version is for one that started.
    expect(w.log.filter((l) => l.includes('said nothing'))).toEqual([]);
  });

  test('a link that says nothing (its host took the session, then hung) is ended after 15 s and started again', async () => {
    const w = world();
    w.sim.add('proj');
    w.sim.silent = true;
    w.holder.ready(() => true);
    await until(() => w.sim.starts >= 2);
    expect([w.holder.linkUp, w.sleeps.includes(linkSilentMs), w.log.includes("box: hold's link to box said nothing")]).toEqual([false, true, true]);
    w.sim.silent = false;
    await until(() => w.holder.linkUp);
    // One that has spoken isn't ended by the wait that was started with it.
    const starts = w.sim.starts;
    await new Promise((r) => setTimeout(r, 60));
    expect([w.holder.linkUp, w.sim.starts]).toEqual([true, starts]);
  });

  test("a link that speaks another protocol isn't used", async () => {
    const w = world();
    w.sim.add('proj');
    w.sim.protocol = 1;
    w.holder.ready(() => true);
    await until(() => w.log.some((l) => l.includes('protocol 1, not 3')));
    expect([w.holder.linkUp, await w.holder.writeBytes('proj', 1, utf8Encode('x'))]).toEqual([false, "hold's link speaks protocol 1, not 3"]);
  });

  test("while hold hasn't answered on the host, a terminal says so, and attaches once it has", async () => {
    const w = world();
    w.sim.add('proj');
    const t = w.terminal('proj');
    t.handle.ready(80, 24);
    expect(t.take()).toEqual(["waiting: hold isn't answering on box yet."]);
    w.holder.ready(() => true);
    await until(() => t.events.includes('live 80x24'));
  });
});

describe("a terminal's pane", () => {
  test('typed input reaches the program, a resize the pane, and Day the colours hold answers with', async () => {
    const w = await up();
    const t = w.terminal('proj');
    t.handle.ready(100, 30);
    await until(() => t.events.includes('live 100x30'));
    expect(w.sim.colours.get('proj')).toEqual({ fg: 'rgb:f8f8/f8f8/f2f2', bg: 'rgb:2828/2a2a/3636', cursor: 'rgb:f8f8/f8f8/f2f2' });
    t.handle.input(utf8Encode('ls\r'));
    t.handle.resize(120, 40);
    expect(await w.holder.setTheme('proj', false)).toBe(true);
    await until(() => w.sim.pane('proj', 1).cols === 120);
    expect([w.sim.pane('proj', 1).input, w.sim.pane('proj', 1).rows]).toEqual(['ls\r', 40]);
    await until(() => (w.sim.colours.get('proj') as { bg: string }).bg === 'rgb:ffff/fbfb/ebeb');
  });

  test('its end is shown and, once seen, the session goes: the list is asked at once', async () => {
    const w = await up();
    const t = w.terminal('proj');
    t.handle.ready(80, 24);
    await until(() => t.events.includes('live 80x24'));
    await until(() => w.holder.status('proj') === 'running');
    w.sim.end('proj', 1, 7);
    await until(() => t.events.includes('ended 7'));
    expect(w.sim.sessions.has('proj')).toBe(true);
    t.seen();
    await until(() => t.events.includes('gone'));
    await until(() => w.holder.status('proj') === 'closed');
    expect(w.sim.sessions.has('proj')).toBe(false);
  });

  test("the terminal goes: its channel is let go, and the pane goes back to the app's headless terminal", async () => {
    const w = await up();
    const t = w.terminal('proj');
    t.handle.ready(80, 24);
    // The page's, the headless terminal's, and the session's own.
    await until(() => w.sim.channels().length === 3 && w.sim.pane('proj', 1).standby.length === 1 && t.events.includes('live 80x24'));
    const headless = w.sim.pane('proj', 1).standby[0];
    expect(w.sim.pane('proj', 1).driver).not.toBe(headless);
    t.handle.stop();
    await until(() => w.sim.channels().length === 2);
    expect(w.sim.pane('proj', 1).driver).toBe(headless);
  });
});

describe('writing to a pane', () => {
  test('with no terminal on it, not even a headless one: a channel of its own takes the pane, writes, and lets it go', async () => {
    const w = await up({ mirrorAll: false });
    expect(await w.holder.writeBytes('proj', 1, Uint8Array.of(0x61, 0xff, 0x1b))).toBeNull();
    expect(w.sim.pane('proj', 1).input).toBe('a�\x1b');
    await until(() => w.sim.channels().length === 0);
    expect(w.sim.pane('proj', 1).driver).toBeNull();
    expect(await w.holder.writeBytes('proj', 1, new Uint8Array(0))).toBeNull();
  });

  test('through the terminal that shows the pane, which stays its driver', async () => {
    const w = await up();
    const t = w.terminal('proj');
    t.handle.ready(80, 24);
    await until(() => t.events.includes('live 80x24'));
    const driver = w.sim.pane('proj', 1).driver;
    expect(await w.holder.typeText('proj', 1, 'héllo')).toBeNull();
    await until(() => w.sim.pane('proj', 1).input === 'héllo');
    // Its channel, the headless terminal's and the session's.
    expect([w.sim.pane('proj', 1).driver, w.sim.channels().length, t.events.includes('driver off')]).toEqual([driver, 3, false]);
  });

  test('with no page on it: through its headless terminal, which keeps the pane to answer the program', async () => {
    const w = await up();
    await until(() => w.sim.pane('proj', 1).driver !== null);
    const headless = w.sim.pane('proj', 1).driver;
    expect(await w.holder.writeBytes('proj', 1, utf8Encode('ls\r'))).toBeNull();
    expect([w.sim.pane('proj', 1).input, w.sim.pane('proj', 1).driver, w.sim.channels().length]).toEqual(['ls\r', headless, 1]);
  });

  test("keys by zellij's names; one no terminal can write is said, and nothing is written", async () => {
    const w = await up();
    expect(await w.holder.keys('proj', 1, ['Ctrl c', 'Up', 'Enter', 'Alt b'])).toBeNull();
    expect(w.sim.pane('proj', 1).input).toBe(`\x03${esc}[A\r${esc}b`);
    expect(await w.holder.keys('proj', 1, ['a', 'Super x'])).toBe("“Super x” can't be written to a program in this kind of session.");
    expect(w.sim.pane('proj', 1).input).toBe(`\x03${esc}[A\r${esc}b`);
  });

  test('keys: as the program asked for them, from what its headless terminal has read', async () => {
    const w = await up();
    await until(() => w.sim.pane('proj', 1).driver !== null);
    // Application cursor keys, and kitty's first level.
    w.sim.output('proj', 1, `${esc}[?1h${esc}[>1uasked`);
    await expect.poll(async () => { const r = await w.holder.screen('proj', 1, { full: false, ansi: false }); return r.ok && r.value.startsWith('asked'); }).toBe(true);
    expect(await w.holder.keys('proj', 1, ['Up', 'Ctrl c', 'Shift Enter'])).toBeNull();
    expect(w.sim.pane('proj', 1).input).toBe(`${esc}OA${esc}[99;5u${esc}[13;2u`);
  });

  test('during a replay the write waits for it, through the terminal: the pane is never taken from it', async () => {
    const w = await up();
    w.sim.stalled = true;
    const t = w.terminal('proj');
    t.handle.ready(80, 24);
    // The link's pipe is full: the terminal's channel isn't even attached yet.
    const wrote = w.holder.typeText('proj', 1, 'early');
    w.sim.drain();
    await until(() => t.events.includes('live 80x24'));
    const driver = w.sim.pane('proj', 1).driver;
    const second = w.holder.typeText('proj', 1, ' late');
    expect([await wrote, await second]).toEqual([null, null]);
    expect([w.sim.pane('proj', 1).input, w.sim.pane('proj', 1).driver === driver, t.events.includes('driver off')]).toEqual(['early late', true, false]);
  });

  test("a write to a program that isn't reading, through its terminal: the verb says so, the terminal doesn't; what is typed there is said there", async () => {
    const w = await up();
    const t = w.terminal('proj');
    t.handle.ready(80, 24);
    await until(() => t.events.includes('live 80x24'));
    w.sim.pane('proj', 1).full = true;
    expect(await w.holder.typeText('proj', 1, 'x')).toBe("The program in pane 1 of proj isn't reading: only part of that was written.");
    expect(t.events.some((e) => e.startsWith('refused'))).toBe(false);
    t.handle.input(utf8Encode('y'));
    await until(() => t.events.includes("refused: The program isn't reading: only part of that was written."));
  });

  test('more than one write may be is refused whole, by a verb and from a terminal, and nothing of it is written', async () => {
    const w = await up();
    const big = new Uint8Array(maxWrite + 1).fill(0x61);
    expect(await w.holder.writeBytes('proj', 1, big)).toBe('That is too long to write at once: 768 KB is the most.');
    const t = w.terminal('proj');
    t.handle.ready(80, 24);
    await until(() => t.events.includes('live 80x24'));
    expect(await w.holder.writeBytes('proj', 1, big)).toBe('That is too long to write at once: 768 KB is the most.');
    t.handle.input(big);
    expect(t.events.at(-1)).toBe('refused: Too long to paste at once.');
    expect(w.sim.pane('proj', 1).input).toBe('');
  });

  test('another client changes the layout while a verb writes: its refusal is still heard', async () => {
    const w = await up();
    w.sim.layoutOnInput = true;
    w.sim.pane('proj', 1).full = true;
    // Every client got an 'L' just before the refusal: it marks nothing.
    expect(await w.holder.writeBytes('proj', 1, utf8Encode('x'))).toBe("The program in pane 1 of proj isn't reading: only part of that was written.");
    w.sim.pane('proj', 1).full = false;
    expect(await w.holder.writeBytes('proj', 1, utf8Encode('y'))).toBeNull();
    expect(w.sim.pane('proj', 1).input).toBe('y');
  });

  test("hold stops answering after the input went: the verb says it may have been written, not that it wasn't", async () => {
    const w = await up({ jobMs: 60 });
    w.sim.mute = true;
    expect(await w.holder.writeBytes('proj', 1, utf8Encode('rm x\r'))).toBe("hold on box didn't answer for proj. It may have been written.");
    expect(w.sim.pane('proj', 1).input).toBe('rm x\r');
    // Through a terminal too.
    const t = w.terminal('proj');
    t.handle.ready(80, 24);
    await until(() => t.events.includes('live 80x24'));
    expect(await w.holder.writeBytes('proj', 1, utf8Encode('y'))).toBe("hold on box didn't answer for proj. It may have been written.");
    // Before any input went, nothing was.
    w.sim.mute = false;
    w.sim.stalled = true;
    expect(await w.holder.writeBytes('proj', 9, utf8Encode('z'))).toBe("hold on box didn't answer for proj.");
    w.sim.drain();
  });

  test("a pane that ends between the session's word and the write: the verb says so, not that it went", async () => {
    const w = await up({ mirrorAll: false });
    w.sim.afterHello = () => { w.sim.afterHello = null; w.sim.end('proj', 1, 0); };
    expect(await w.holder.writeBytes('proj', 1, utf8Encode('x'))).toBe('Pane 1 of proj has ended.');
    expect(w.sim.pane('proj', 1).input).toBe('');
  });

  test("a write that waits for its terminal's replay and times out: taken back, so it isn't written later", async () => {
    const w = await up({ jobMs: 60, mirrorAll: false });
    // The page's feed starts once the session's channel (the first hello) has said the layout;
    // its attach waits behind a stalled link.
    let hellos = 0;
    w.sim.afterHello = () => { if (++hellos === 2) w.sim.stalled = true; };
    const t = w.terminal('proj');
    t.handle.ready(80, 24);
    await until(() => w.sim.stalled);
    expect(await w.holder.writeBytes('proj', 1, utf8Encode('rm x\r'))).toBe("hold on box didn't answer for proj.");
    w.sim.drain();
    await until(() => t.events.includes('live 80x24'));
    t.handle.input(utf8Encode('y'));
    await until(() => w.sim.pane('proj', 1).input === 'y');
  });

  test("send: a paste, then Return unless asked not; bracketed when the pane's terminal says the program asked", async () => {
    const w = await up();
    expect(await w.holder.send('proj', 1, 'echo hi\nls', true)).toBeNull();
    // Return is written on its own, 0.2 s after the paste: with it, a program takes it for more of the paste.
    const gap = w.sleeps.lastIndexOf(sendReturnAfterMs);
    expect([gap >= 0, w.written[gap], w.sim.pane('proj', 1).input]).toEqual([true, 'echo hi\rls', 'echo hi\rls\r']);
    const waits = w.sleeps.filter((ms) => ms === sendReturnAfterMs).length;
    expect(await w.holder.send('proj', 1, 'x', false)).toBeNull();
    expect(w.sim.pane('proj', 1).input).toBe('echo hi\rls\rx');
    // No text: Return alone, with no wait; neither: nothing, as zellij's path.
    w.sim.pane('proj', 1).input = '';
    expect([await w.holder.send('proj', 1, '', true), await w.holder.send('proj', 1, '', false)]).toEqual([null, null]);
    expect([w.sim.pane('proj', 1).input, w.sleeps.filter((ms) => ms === sendReturnAfterMs).length]).toEqual(['\r', waits]);
    // A line end at the end is the Return asked for, not a second one.
    w.sim.pane('proj', 1).input = '';
    expect(await w.holder.send('proj', 1, 'ls\n', true)).toBeNull();
    expect(w.sim.pane('proj', 1).input).toBe('ls\r');
    w.sim.pane('proj', 1).input = '';
    w.sim.output('proj', 1, `${esc}[?2004hpaste here`);
    await expect.poll(async () => { const r = await w.holder.screen('proj', 1, { full: false, ansi: false }); return r.ok && r.value.startsWith('paste here'); }).toBe(true);
    w.sim.pane('proj', 1).input = '';
    expect(await w.holder.send('proj', 1, 'a\nb', true)).toBeNull();
    await until(() => w.sim.pane('proj', 1).input !== '');
    expect(w.sim.pane('proj', 1).input).toBe(`${esc}[200~a\rb${esc}[201~\r`);
  });

  test('what can\'t be written says why: no such pane, an ended one, a program that reads nothing, no session', async () => {
    const w = await up();
    expect(await w.holder.writeBytes('proj', 9, utf8Encode('x'))).toBe('proj has no pane 9.');
    w.sim.pane('proj', 1).full = true;
    expect(await w.holder.writeBytes('proj', 1, utf8Encode('x'))).toBe("The program in pane 1 of proj isn't reading: only part of that was written.");
    w.sim.end('proj', 1, 0);
    expect(await w.holder.writeBytes('proj', 1, utf8Encode('x'))).toBe('Pane 1 of proj has ended.');
    expect(await w.holder.writeBytes('nowhere', 1, utf8Encode('x'))).toBe("nowhere isn't running in hold on box.");
    // The headless terminal's, still showing the ended pane.
    expect(w.sim.channels()).toEqual(['proj']);
  });

  test('with no link, a write says why at once', async () => {
    const w = world();
    w.sim.add('proj');
    expect(await w.holder.writeBytes('proj', 1, utf8Encode('x'))).toBe("hold isn't answering on box yet.");
  });

  test("a new tab: a pane running the session's shell in the tab's folder, with its line typed", async () => {
    const w = await up({ mirrorAll: false });
    const r = await w.holder.newTab('proj', { name: 'nvim', folder: '/p/src', line: "nvim 'a b'", what: 'nvim', shown: true });
    expect(r).toEqual({ ok: true, value: 2 });
    expect(w.sim.pane('proj', 2)).toMatchObject({ command: ['/bin/zsh'], folder: '/p/src', input: "nvim 'a b'\r", cols: 80, rows: 24 });
    // The session's own folder when the tab names none.
    expect(await w.holder.newTab('proj', { name: 'x', folder: null, line: 'x', what: 'x', shown: false })).toEqual({ ok: true, value: 3 });
    expect(w.sim.pane('proj', 3).folder).toBe('');
    await until(() => w.sim.channels().length === 0);
    // Its tags are this app's own: another Mac's app on the session counts its tabs from 1 too.
    const other = await up();
    expect(w.holder.tabTag(1)).not.toBe(other.holder.tabTag(1));
    expect(w.holder.tabTag(1)).toMatch(/^tab-[0-9a-f]{12}-1$/);
    w.sim.refuse = 'ending';
    expect(await w.holder.newTab('proj', { name: 'x', folder: null, line: 'x', what: 'codex', shown: false }))
      .toEqual({ ok: false, message: "Could not start codex: hold couldn't open a pane in proj: ending" });
  });

  test("a new tab whose pane opens after the wait for it ended: closed again, since nobody was told of it", async () => {
    const w = await up({ jobMs: 60, mirrorAll: false });
    w.sim.slowOpen = true;
    expect(await w.holder.newTab('proj', { name: 'x', folder: null, line: 'codex', what: 'codex', shown: false }))
      .toEqual({ ok: false, message: "Could not start codex: hold on box didn't answer for proj." });
    // The channel is kept to hear of it.
    expect(w.sim.channels()).toEqual(['proj']);
    w.sim.open();
    await until(() => w.sim.closed.length === 1);
    expect([w.sim.closed, w.sim.sessions.get('proj')?.map((p) => p.id)]).toEqual([[2], [1]]);
    await until(() => w.sim.channels().length === 0);
  });

  test("a new tab whose line hold doesn't say it has read: its pane is closed too, and the caller told", async () => {
    const w = await up({ jobMs: 60, mirrorAll: false });
    w.sim.mute = true;
    expect(await w.holder.newTab('proj', { name: 'x', folder: null, line: 'codex', what: 'codex', shown: false }))
      .toEqual({ ok: false, message: "Could not start codex: hold on box didn't answer for proj. Its pane was closed." });
    expect([w.sim.closed, w.sim.sessions.get('proj')?.map((p) => p.id)]).toEqual([[2], [1]]);
    await until(() => w.sim.channels().length === 0);
  });
});

describe("the app's headless terminal for each pane", () => {
  const read = async (w: Awaited<ReturnType<typeof up>>, pane = 1, o = { full: false, ansi: false }) => {
    const r = await w.holder.screen('proj', pane, o);
    return r.ok ? r.value : `failed: ${r.message}`;
  };

  test('read: what the pane shows, with its scrollback when full, its colours when asked', async () => {
    const w = await up();
    w.sim.output('proj', 1, `one\r\n${esc}[31mtwo${esc}[m`);
    await expect.poll(() => read(w)).toMatch(/^one\ntwo\n/);
    expect((await read(w, 1, { full: false, ansi: true })).split('\n')[1]).toBe(`${esc}[0;31mtwo${esc}[0m`);
    w.sim.output('proj', 1, '\r\n'.repeat(30) + 'last');
    await expect.poll(() => read(w)).toMatch(/last$/);
    expect(await read(w)).not.toMatch(/^one/);
    expect(await read(w, 1, { full: true, ansi: false })).toMatch(/^one\ntwo\n[^]*last$/);
  });

  test("what can't be read says why: no such pane, no such session, no hold yet", async () => {
    const w = await up();
    expect(await read(w, 9)).toBe('failed: proj has no pane 9.');
    expect(await w.holder.screen('nowhere', 1, { full: false, ansi: false })).toEqual({ ok: false, message: "nowhere isn't running in hold on box." });
    const away = world();
    away.sim.add('proj');
    expect(await away.holder.screen('proj', 1, { full: false, ansi: false })).toEqual({ ok: false, message: "hold isn't answering on box yet." });
  });

  test('it answers the program while no page shows the pane; under a page it leaves that to the page, and takes it back after', async () => {
    const w = await up();
    await until(() => w.sim.pane('proj', 1).driver !== null);
    w.sim.output('proj', 1, `${esc}[6n`);
    await until(() => w.sim.pane('proj', 1).input === `${esc}[1;1R`);
    // Its colours are the app's terminals'.
    w.sim.pane('proj', 1).input = '';
    w.sim.output('proj', 1, `${esc}]11;?\x07`);
    await until(() => w.sim.pane('proj', 1).input.startsWith(`${esc}]11;rgb:`));
    const t = w.terminal('proj');
    t.handle.ready(80, 24);
    await until(() => t.events.includes('live 80x24'));
    w.sim.pane('proj', 1).input = '';
    w.sim.output('proj', 1, `x${esc}[6n`);
    await new Promise((r) => setTimeout(r, 60));
    expect(w.sim.pane('proj', 1).input).toBe('');
    t.handle.stop();
    await until(() => w.sim.pane('proj', 1).driver === w.sim.pane('proj', 1).standby[0]);
    w.sim.output('proj', 1, `${esc}[6n`);
    await until(() => w.sim.pane('proj', 1).input === `${esc}[1;2R`);
  });

  test('watch: each screen as it changes, no more often than it is read, until it is stopped', async () => {
    const w = await up();
    const screens: string[] = [];
    await expect.poll(() => read(w)).toBe('\n'.repeat(23));
    const watch = w.holder.watch('proj', 1, false, (s) => { screens.push(s); });
    if (!watch.ok) throw new Error(watch.message);
    await until(() => screens.length === 1);
    w.sim.output('proj', 1, 'one');
    await until(() => screens.at(-1)?.startsWith('one') === true);
    const before = screens.length;
    for (let i = 0; i < 30; i++) w.sim.output('proj', 1, `\r${String(i)}`);
    await until(() => screens.at(-1)?.startsWith('29') === true);
    expect(screens.length - before).toBeLessThanOrEqual(3);
    watch.value.stop();
    expect(await watch.value.done).toBe('stopped');
  });

  test('a watch ends with its pane, with its session, or with the connection', async () => {
    const w = await up();
    const tab = await w.holder.newTab('proj', { name: 'x', folder: null, line: 'x', what: 'x', shown: false });
    expect(tab).toEqual({ ok: true, value: 2 });
    const watching = (pane: number) => {
      const r = w.holder.watch('proj', pane, false, () => undefined);
      if (!r.ok) throw new Error(r.message);
      return r.value.done;
    };
    const two = watching(2), one = watching(1);
    w.sim.gone('proj', 2);
    expect(await two).toBe('paneGone');
    w.sim.gone('proj', 1);
    expect(await one).toBe('sessionGone');
    const again = await up();
    const r = again.holder.watch('proj', 1, false, () => undefined);
    if (!r.ok) throw new Error(r.message);
    again.holder.away();
    expect(await r.value.done).toBe('lost');
  });

  test("the link goes down: a watch ends lost rather than say nothing, and none is begun until it is back", async () => {
    const w = await up();
    await until(() => w.sim.pane('proj', 1).standby.length === 1);
    const r = w.holder.watch('proj', 1, false, () => undefined);
    if (!r.ok) throw new Error(r.message);
    w.sim.refuse = 'link:no way in';
    w.sim.kill(1);
    expect(await r.value.done).toBe('lost');
    expect(w.holder.watch('proj', 1, false, () => undefined).ok).toBe(false);
    w.sim.refuse = null;
    await until(() => w.holder.linkUp);
    const again = w.holder.watch('proj', 1, false, () => undefined);
    expect(again.ok).toBe(true);
    if (again.ok) again.value.stop();
  });

  test("a session started by an older or a newer Tessera: listed, with no headless terminal and no channel; reading, writing or showing it says why", async () => {
    const w = world();
    w.sim.add('proj');
    w.sim.add('next');
    w.older.add('proj');
    w.newer.add('next');
    w.holder.ready(() => true);
    await until(() => w.holder.linkUp && w.listed() >= 2);
    expect(w.holder.live.map((s) => [s.name, s.startedBy]).sort()).toEqual([['next', 'newer'], ['proj', 'older']]);
    expect([w.sim.pane('proj', 1).standby, w.sim.pane('next', 1).standby, w.sim.channels()]).toEqual([[], [], []]);
    const said = 'proj on box was started by an older Tessera, which this one can no longer open. Its programs keep running: end the session when they are done, and start it again to use it here.';
    expect(await w.holder.screen('proj', 1, { full: false, ansi: false })).toEqual({ ok: false, message: said });
    expect(w.holder.watch('proj', 1, false, () => undefined)).toEqual({ ok: false, message: said });
    expect(await w.holder.writeBytes('proj', 1, utf8Encode('x'))).toBe(said);
    const newer = "next on box was started by a newer Tessera, which this one can't open. Use the newer Tessera for it, or end it and start it again here.";
    expect(await w.holder.writeBytes('next', 1, utf8Encode('x'))).toBe(newer);
    // Nor is a tab started in it (the + on its row), which would ask its server for a pane.
    const before = w.sim.pane('proj', 1).standby.length;
    expect(await w.holder.newTab('proj', { name: 'x', folder: null, line: 'x', what: 'x', shown: false })).toEqual({ ok: false, message: said });
    expect([w.sim.pane('proj', 1).standby.length, w.sim.channels()]).toEqual([before, []]);
    // Its page is told the same, and attaches nothing however long it is shown.
    const t = w.terminal('next');
    t.handle.ready(80, 24);
    await until(() => t.events.length > 0);
    const lists = w.listed();
    await until(() => w.listed() >= lists + 2);
    expect([[...new Set(t.take())], w.sim.channels()]).toEqual([[`waiting: ${newer}`], []]);
  });

  test("one whose channel keeps being let go gives up: its watch ends lost, and the list doesn't make it again until the next connect", async () => {
    const w = await up();
    await until(() => w.sim.pane('proj', 1).standby.length === 1);
    const r = w.holder.watch('proj', 1, false, () => undefined);
    if (!r.ok) throw new Error(r.message);
    // Let go before its replay ends, each time it attaches (the session's own channel attaches no pane).
    let hellos = 0;
    w.sim.onAttach = (ch) => { hellos += 1; w.sim.close(ch, 'ended'); return true; };
    w.sim.close(w.sim.pane('proj', 1).standby[0] ?? 0, 'ended');
    expect(await r.value.done).toBe('lost');
    const [tries, lists] = [hellos, w.listed()];
    await until(() => w.listed() >= lists + 3);
    expect([tries, hellos]).toEqual([2, 2]);
    w.sim.onAttach = null;
    w.holder.away();
    w.holder.ready(() => true);
    await until(() => w.sim.pane('proj', 1).standby.length === 1);
  });

  test("a page that fell behind lets the pane go to the headless terminal, and a verb's write doesn't take it back", async () => {
    const w = await up();
    await until(() => w.sim.pane('proj', 1).standby.length === 1);
    const t = w.terminal('proj');
    t.handle.ready(80, 24);
    await until(() => t.events.includes('live 80x24'));
    t.draws.on = false;
    for (let sent = 0; sent <= behindLimit; sent += 1 << 16) w.sim.output('proj', 1, 'x'.repeat(1 << 16));
    const p = w.sim.pane('proj', 1);
    await until(() => p.driver !== null && p.driver === p.standby[0]);
    p.input = '';
    expect(await w.holder.writeBytes('proj', 1, utf8Encode('hi'))).toBeNull();
    expect([p.input, p.driver === p.standby[0]]).toEqual(['hi', true]);
  });

  test('every pane listed has one, and a new tab its own at once; made again with the next connection', async () => {
    const w = await up();
    await until(() => w.sim.channels().length === 1);
    await w.holder.newTab('proj', { name: 'x', folder: null, line: 'x', what: 'x', shown: false });
    await until(() => w.sim.pane('proj', 2).standby.length === 1);
    w.holder.away();
    expect([w.sim.pane('proj', 1).standby, w.sim.pane('proj', 2).standby]).toEqual([[], []]);
    w.holder.ready(() => true);
    await until(() => w.sim.pane('proj', 1).standby.length === 1 && w.sim.pane('proj', 2).standby.length === 1);
  });
});

describe("a session's tabs and panes", () => {
  /** The layout hold keeps for proj, by panes: [1, {row: [2, 3]}]; and its focus hint. */
  const kept = (w: { sim: { layouts: Map<string, { rev: number; blob: string }> } }) => {
    const l = w.sim.layouts.get('proj');
    if (l === undefined || l.blob === '') return null;
    const o = JSON.parse(l.blob) as { tabs: { root: unknown }[]; focus: unknown };
    const shape = (n: unknown): unknown => {
      const x = n as { pane?: number; axis?: string; parts?: { node: unknown }[] };
      return x.pane ?? { [x.axis ?? '']: (x.parts ?? []).map((p) => shape(p.node)) };
    };
    return { rev: l.rev, tabs: o.tabs.map((t) => shape(t.root)), focus: o.focus };
  };
  const ready = async (o: { panes?: number } = {}) => {
    const w = await up();
    for (let id = 2; id <= (o.panes ?? 1); id++) w.sim.sessions.get('proj')?.push({ ...w.sim.pane('proj', 1), id, driver: null, standby: [], history: `pane ${String(id)}\r\n` });
    w.sim.pane('proj', 1).history = 'pane 1\r\n';
    await w.holder.refreshSessions();
    await until(() => w.holder.shownTabs('proj') !== undefined);
    return w;
  };

  test('each session listed has a channel of the app\'s own; its layout, none written yet, is a tab a pane', async () => {
    const w = await ready({ panes: 2 });
    expect(w.holder.shownTabs('proj')).toEqual(new Set());
    const t = w.terminal('proj');
    t.handle.ready(80, 24);
    await until(() => t.events.includes('output pane 1\r\n') && t.handle.layout !== null);
    expect(t.handle.layout?.tabs.map((x) => x.root)).toEqual([{ pane: 1 }, { pane: 2 }]);
    expect(w.holder.shownTabs('proj')).toEqual(new Set([1]));
    // Reading a layout writes nothing.
    expect(kept(w)).toBeNull();
  });

  test("the focus moved by the app: the other tab's pane, fed already as a standby, is shown with no replay, and takes the page's size", async () => {
    const w = await ready({ panes: 2 });
    const t = w.terminal('proj');
    t.handle.ready(100, 30);
    await until(() => t.events.includes('live 100x30'));
    // Once the shown pane is live, the hidden tab's attaches as a standby, after the app's
    // headless terminal: it sets no size.
    await until(() => w.sim.pane('proj', 2).standby.length === 2);
    expect(w.sim.pane('proj', 2)).toMatchObject({ cols: 80, rows: 24 });
    t.take();
    await w.holder.focus('proj', 2, 2);
    await until(() => t.handle.pane === 2 && w.sim.pane('proj', 2).cols === 100 && w.sim.pane('proj', 2).rows === 30);
    expect(t.events).not.toContain('replay');
    expect([...(w.holder.shownTabs('proj') ?? [])]).toEqual([2]);
    // What is typed goes to the pane shown.
    t.handle.input(utf8Encode('ls'));
    await until(() => w.sim.pane('proj', 2).input === 'ls');
    expect(w.sim.pane('proj', 1).input).toBe('');
    w.holder.willShow('proj', 1);
    await until(() => t.handle.pane === 1);
  });

  test("a new tab is written into the layout as a tab, and shown when it is to be", async () => {
    const w = await ready();
    const t = w.terminal('proj');
    t.handle.ready(80, 24);
    await until(() => t.events.includes('live 80x24'));
    expect(await w.holder.newTab('proj', { name: 'nvim', folder: null, line: 'nvim', what: 'nvim', shown: true })).toEqual({ ok: true, value: 2 });
    await until(() => kept(w) !== null);
    expect(kept(w)).toEqual({ rev: 1, tabs: [1, 2], focus: { tab: 2, pane: 2 } });
    expect(w.sim.pane('proj', 2).place).toEqual({ tab: true });
    await until(() => t.handle.pane === 2);
    // One not to be shown is written, and the page stays where it is.
    expect((await w.holder.newTab('proj', { name: 'x', folder: null, line: 'x', what: 'x', shown: false })).ok).toBe(true);
    await until(() => kept(w)?.rev === 2);
    expect([kept(w)?.tabs, t.handle.pane]).toEqual([[1, 2, 3], 2]);
  });

  test("a split from the page: a pane beside the focused one, in its program's folder, written, focused and fed", async () => {
    const w = await ready();
    w.sim.pane('proj', 1).front = { pgid: 300, name: 'zsh', folder: '/p/deep' };
    const t = w.terminal('proj');
    t.handle.ready(120, 40);
    await until(() => t.events.includes('live 120x40'));
    t.handle.session.intent({ kind: 'split', dir: 'right' });
    await until(() => kept(w) !== null && t.handle.pane === 2);
    expect(kept(w)).toEqual({ rev: 1, tabs: [{ row: [1, 2] }], focus: { tab: 1, pane: 2 } });
    expect(w.sim.pane('proj', 2)).toMatchObject({ folder: '/p/deep', command: ['/bin/zsh'], place: { of: 1, dir: 'right' } });
    // Fed at its size in the tab: half the page.
    await until(() => w.sim.pane('proj', 2).cols === 60 && w.sim.pane('proj', 2).rows === 40);
    // Too small to split again, down, in a page of 5 rows.
    t.handle.resize(120, 5);
    t.handle.session.intent({ kind: 'split', dir: 'down' });
    await until(() => w.log.some((l) => l.includes('split refused: too small')));
    expect(w.sim.sessions.get('proj')?.length).toBe(2);
  });

  test("a write refused as stale is made again on another Mac's layout", async () => {
    const w = await ready({ panes: 3 });
    const t = w.terminal('proj');
    t.handle.ready(120, 40);
    await until(() => t.events.includes('live 120x40'));
    // Another Mac puts 1 and 2 side by side; before this app hears of it, it names its tab.
    w.sim.write('proj', JSON.stringify({ v: 1, tabs: [{ id: 1, name: '', root: { axis: 'row', parts: [{ share: 1, node: { pane: 1 } }, { share: 1, node: { pane: 2 } }] } }, { id: 2, name: '', root: { pane: 3 } }], focus: null }));
    t.handle.session.intent({ kind: 'rename', tab: 1, name: 'mine' });
    await until(() => w.sim.stale === 1);
    const name = () => (JSON.parse(w.sim.layouts.get('proj')?.blob ?? '{}') as { tabs?: { name: string }[] }).tabs?.[0]?.name;
    await until(() => (kept(w)?.rev ?? 0) >= 2 && name() === 'mine');
    expect(kept(w)?.tabs).toEqual([{ row: [1, 2] }, 3]);
  });

  test('a program that ends with 0 closes its pane, and the page is fed the pane that took its place; the last one ends the session', async () => {
    const w = await ready({ panes: 2 });
    const t = w.terminal('proj');
    t.handle.ready(80, 24);
    await until(() => t.events.includes('live 80x24'));
    w.sim.end('proj', 1, 0);
    await until(() => !w.sim.sessions.get('proj')?.some((p) => p.id === 1) && t.handle.pane === 2);
    expect(t.events).not.toContain('gone');
    w.sim.end('proj', 2, 0);
    await until(() => t.events.includes('gone'));
    expect(w.sim.sessions.has('proj')).toBe(false);
    // The page was never told a layout with no pane: what it shows of the end stays.
    expect(t.handle.layout?.tabs.map((x) => x.root)).toEqual([{ pane: 2 }]);
  });

  test("where the page's pane is and what runs in it, from 'F', asked at most every 3 s", async () => {
    const w = await ready({ panes: 2 });
    w.sim.pane('proj', 1).front = { pgid: 500, name: 'claude', folder: '/p/x y' };
    expect(await w.holder.paneSpots('proj')).toEqual([]);
    const t = w.terminal('proj');
    t.handle.ready(100, 30);
    await until(() => t.events.includes('live 100x30'));
    expect(await w.holder.paneSpots('proj')).toEqual([{ x: 0, y: 0, width: 100, height: 30, cwd: '/p/x y', focused: true, floating: false, pane: 1 }]);
    expect(await w.holder.paneSpots('proj')).toHaveLength(1);
    expect(w.sim.asked).toBe(1);
    w.sim.pane('proj', 1).front = { pgid: 501, name: 'vim', folder: '/p' };
    w.clock.ms += 3000;
    expect((await w.holder.paneSpots('proj'))[0]?.cwd).toBe('/p');
    expect(w.sim.asked).toBe(2);
    // The focused pane, for a file dropped on it, is asked of hold each time: it may have just
    // changed folder.
    w.sim.pane('proj', 1).front = { pgid: 500, name: 'claude', folder: '/p/x y' };
    expect(await w.holder.focusedPane('proj', null)).toEqual({ id: 1, kind: 'agent', cwd: '/p/x y', command: 'claude' });
    expect(w.sim.asked).toBe(3);
    // A new pane isn't in what was said: asked again for it.
    t.handle.session.intent({ kind: 'split', dir: 'right' });
    await until(() => t.handle.pane === 3);
    expect([w.sim.asked, w.sim.pane('proj', 3).folder]).toEqual([4, '/p/x y']);
    w.sim.pane('proj', 3).front = { pgid: 502, name: 'zsh', folder: '/p/x y/z' };
    expect((await w.holder.paneSpots('proj')).find((x) => x.focused)?.cwd).toBe('/p/x y/z');
    expect(w.sim.asked).toBe(5);
    // Refused as busy: the ask after it is the next answer's, not left waiting its 2 s.
    w.sim.busy = true;
    w.clock.ms += 3000;
    expect(await w.holder.paneSpots('proj')).toHaveLength(2);
    w.sim.busy = false;
    w.clock.ms += 3000;
    w.sim.pane('proj', 3).front = { pgid: 600, name: 'zsh', folder: '/q' };
    const at = Date.now();
    expect((await w.holder.paneSpots('proj')).find((x) => x.focused)?.cwd).toBe('/q');
    expect(Date.now() - at).toBeLessThan(1000);
  });

  test("a page ready before the connection is told why it waits, and fed nothing until the layout says the shown tab's panes, each at its size in it", async () => {
    const w = world();
    w.sim.add('proj');
    for (const id of [2, 3]) w.sim.sessions.get('proj')?.push({ ...w.sim.pane('proj', 1), id, driver: null, standby: [] });
    const half = { axis: 'row', parts: [{ share: 1, node: { pane: 1 } }, { share: 1, node: { pane: 2 } }] };
    w.sim.write('proj', JSON.stringify({ v: 1, tabs: [{ id: 1, name: '', root: half }, { id: 2, name: '', root: { pane: 3 } }], focus: { tab: 1, pane: 2 } }));
    const t = w.terminal('proj');
    t.handle.ready(100, 30);
    expect(t.events).toHaveLength(1);
    expect(t.events[0]).toMatch(/^waiting: /);
    w.holder.ready(() => true);
    await until(() => t.events.includes('live 50x30'));
    expect([t.handle.pane, t.events.filter((e) => e === 'replay').length]).toEqual([2, 1]);
    // Neither was taken at the page's size; the other tab's pane isn't fed.
    await until(() => w.sim.pane('proj', 1).cols === 50);
    expect(w.sim.pane('proj', 1)).toMatchObject({ cols: 50, rows: 30 });
    expect(w.sim.pane('proj', 2)).toMatchObject({ cols: 50, rows: 30 });
    expect(w.sim.pane('proj', 3)).toMatchObject({ cols: 80, rows: 24 });
  });

  test("a page ready before the connection, on a session the list makes no channel for: it makes one once connected", async () => {
    const w = world({ mirrorAll: false });
    w.sim.add('proj');
    const t = w.terminal('proj');
    t.handle.ready(80, 24);
    w.holder.ready(() => true);
    await until(() => t.events.includes('live 80x24'));
    expect(t.handle.pane).toBe(1);
  });

  test("the app's focus outlives the connection: made again, the page is fed the same pane", async () => {
    const w = await ready({ panes: 3 });
    const t = w.terminal('proj');
    t.handle.ready(80, 24);
    await until(() => t.events.includes('live 80x24'));
    t.take();
    await w.holder.focus('proj', 3, 3);
    // Shown, its page's terminal takes the pane it had as a standby.
    await until(() => t.handle.pane === 3 && t.events.includes('driver on'));
    w.holder.away();
    t.take();
    w.holder.ready(() => true);
    await until(() => t.events.includes('live 80x24') && w.holder.shownTabs('proj') !== undefined);
    await new Promise((r) => setTimeout(r, 100));
    expect([t.handle.pane, [...(w.holder.shownTabs('proj') ?? [])], t.events.filter((e) => e === 'replay').length]).toEqual([3, [3], 1]);
  });

  test("the connection made again after another Mac closed the page's pane: the page is fed another, not told the session went", async () => {
    const w = await ready({ panes: 3 });
    const t = w.terminal('proj');
    t.handle.ready(80, 24);
    await until(() => t.events.includes('live 80x24'));
    t.take();
    await w.holder.focus('proj', 3, 3);
    await until(() => t.handle.pane === 3 && t.events.includes('driver on'));
    w.holder.away();
    w.sim.gone('proj', 3);
    t.take();
    w.holder.ready(() => true);
    await until(() => t.handle.pane === 1 && t.events.includes('live 80x24'));
    expect(t.events).not.toContain('gone');
  });

  test('a newer app\'s layout: never written, but a new tab still shown', async () => {
    const w = await ready();
    w.sim.write('proj', JSON.stringify({ v: 2, anything: true }));
    const t = w.terminal('proj');
    t.handle.ready(80, 24);
    await until(() => t.events.includes('live 80x24'));
    const rev = w.sim.layouts.get('proj')?.rev;
    expect(await w.holder.newTab('proj', { name: 'x', folder: null, line: 'x', what: 'x', shown: true })).toEqual({ ok: true, value: 2 });
    await until(() => t.handle.pane === 2);
    expect(w.sim.layouts.get('proj')?.rev).toBe(rev);
  });

  test("a page of the whole tab: each pane fed at its rect, a line dragged resizes them, a click focuses one, ⌘ keys move", async () => {
    const w = await ready({ panes: 3 });
    w.sim.write('proj', JSON.stringify({ v: 1, tabs: [{ id: 1, name: '', root: { axis: 'row', parts: [{ share: 1, node: { pane: 1 } }, { share: 1, node: { pane: 2 } }] } }, { id: 2, name: 'logs', root: { pane: 3 } }], focus: null }));
    // The page as panes.ts is: every event, by pane.
    const said: string[] = [];
    let focus: { tab: number; pane: number } | null = null;
    const page = w.holder.session('proj', (e) => {
      if (e.kind === 'layout') focus = e.focus;
      else if (e.kind === 'pane') {
        said.push(e.e.kind === 'output' ? `${String(e.pane)} output ${utf8Decode(e.e.bytes)}` : e.e.kind === 'live' ? `${String(e.pane)} live ${String(e.e.cols)}x${String(e.e.rows)}` : `${String(e.pane)} ${e.e.kind}`);
        if (e.e.kind === 'output') page.drawn(e.pane, e.e.bytes.length);
      } else said.push(e.kind);
    });
    page.ready({ cols: 120, rows: 40 });
    await until(() => said.includes('1 live 60x40') && said.includes('2 live 60x40'));
    expect(said).toEqual(expect.arrayContaining(['1 output pane 1\r\n', '2 output pane 2\r\n']));
    // The other tab's pane is fed too, once these are live, as a standby: at hold's size.
    await until(() => said.includes('3 live 80x24'));
    expect(w.sim.pane('proj', 3)).toMatchObject({ cols: 80, rows: 24 });
    // Typed into each pane, each its own.
    page.input(1, utf8Encode('a'));
    page.input(2, utf8Encode('b'));
    await until(() => w.sim.pane('proj', 1).input === 'a' && w.sim.pane('proj', 2).input === 'b');
    // The line between them dragged 10 cells right: pane 1 grows, the focus stays.
    const was = focus;
    page.intent({ kind: 'resize', pane: 1, dir: 'right', cells: 10 });
    await until(() => w.sim.pane('proj', 1).cols === 70 && w.sim.pane('proj', 2).cols === 50);
    expect(focus).toEqual(was);
    // A click on pane 2, then ⌘ moves: left to pane 1, and to the second tab.
    page.intent({ kind: 'focusPane', pane: 2 });
    await until(() => focus?.pane === 2);
    await w.holder.terminalMove('proj', { kind: 'focus', direction: 'left' });
    await until(() => focus?.pane === 1);
    expect(await w.holder.terminalMove('proj', { kind: 'tabAt', place: 2 })).toBeNull();
    // Shown, it takes the pane at its size here, with no replay.
    await until(() => focus?.tab === 2 && w.sim.pane('proj', 3).cols === 120 && w.sim.pane('proj', 3).rows === 40);
    expect(said.filter((x) => x === '3 replay')).toHaveLength(1);
    expect(w.holder.shownTabs('proj')).toEqual(new Set([2]));
    // A split too small for the page is said, as zellij's refusals are.
    page.resize({ cols: 120, rows: 5 });
    expect(await w.holder.terminalMove('proj', { kind: 'split', direction: 'down' })).toBe("Couldn't do that in proj: too small");
    page.stop();
    // With no page on the session, nothing shows where a move would go.
    expect(await w.holder.terminalMove('proj', { kind: 'nextTab' })).toBe("Couldn't do that in proj: its terminal isn't open yet");
  });

  test("two pages on a session at different sizes: the one typed in drives every pane it shows, each at its rect there", async () => {
    const w = await ready({ panes: 2 });
    w.sim.write('proj', JSON.stringify({ v: 1, tabs: [{ id: 1, name: '', root: { axis: 'row', parts: [{ share: 1, node: { pane: 1 } }, { share: 1, node: { pane: 2 } }] } }], focus: null }));
    const page = (cols: number, rows: number) => {
      const live: string[] = [];
      const p = w.holder.session('proj', (e) => {
        if (e.kind !== 'pane') return;
        if (e.e.kind === 'output') p.drawn(e.pane, e.e.bytes.length);
        if (e.e.kind === 'live') live.push(String(e.pane));
      });
      p.ready({ cols, rows });
      return { p, live };
    };
    const big = page(120, 40);
    await until(() => big.live.includes('1') && big.live.includes('2'));
    const small = page(80, 20);
    await until(() => small.live.includes('1') && small.live.includes('2'));
    const sizes = () => [1, 2].map((id) => `${String(w.sim.pane('proj', id).cols)}x${String(w.sim.pane('proj', id).rows)}`);
    small.p.input(1, utf8Encode('a'));
    await until(() => sizes().join() === '40x20,40x20');
    big.p.input(2, utf8Encode('b'));
    await until(() => sizes().join() === '60x40,60x40');
    // A click in a page is the person's there too.
    small.p.intent({ kind: 'focusPane', pane: 2 });
    await until(() => sizes().join() === '40x20,40x20');
    big.p.stop();
    small.p.stop();
  });

  test("the page's close: the focused pane's program is hung up, and its pane goes", async () => {
    const w = await ready({ panes: 2 });
    const t = w.terminal('proj');
    t.handle.ready(80, 24);
    await until(() => t.events.includes('live 80x24'));
    t.handle.session.intent({ kind: 'close' });
    await until(() => w.sim.closed.includes(1) && t.handle.pane === 2);
  });
});

describe("a session's agents (M7 step 7)", () => {
  const rows = (h: HoldHolder) => (h.agents.get('proj') ?? []).map((a) => `${String(a.paneID)} ${a.agent} ${a.state}${a.message === '' ? '' : ` ${a.message}`}${a.focused ? ' focused' : ''}`);
  const working = { title: 'proj', reports: [{ state: 'working', app: 'codex', msg: 'Reading files', at: 1000 }] };

  test("from what each pane's program said, in the session's word and then in 's'; told when they change", async () => {
    const w = world();
    w.sim.add('proj', { attention: working });
    w.sim.sessions.get('proj')?.push({ ...w.sim.pane('proj', 1), id: 2, attention: { reports: [] } });
    w.holder.ready(() => true);
    await until(() => rows(w.holder).length === 1);
    expect(rows(w.holder)).toEqual(['1 codex working Reading files focused']);
    const told = w.agentsTold.changed;
    w.sim.facts('proj', 2, { title: '✳ Fix the sidebar', front: 'claude', bell: 2000 });
    await until(() => rows(w.holder).length === 2);
    expect(rows(w.holder)).toEqual(['1 codex working Reading files focused', '2 claude needsYou']);
    expect(w.holder.agents.get('proj')?.[1]).toMatchObject({ tabID: 2, tabPosition: 1, topic: 'Fix the sidebar', seenAnswers: true, changedAt: 2000 });
    expect(w.agentsTold.changed).toBe(told + 1);
    // The same said again is no news.
    w.sim.facts('proj', 2, { title: '✳ Fix the sidebar', front: 'claude', bell: 2000 });
    w.sim.output('proj', 1, 'x');
    await until(() => w.sim.channels().length > 0);
    expect(w.agentsTold.changed).toBe(told + 1);
  });

  test("seen, from a click or the screen, and focused: 'm' to hold, which answers the bell", async () => {
    const w = world();
    w.sim.add('proj', { attention: { reports: [], title: '✳ Claude Code', bell: 1500 } });
    w.holder.ready(() => true);
    await until(() => rows(w.holder).length === 1);
    expect(rows(w.holder)).toEqual(['1 claude needsYou focused']);
    await w.holder.markSeen('proj', 1);
    await until(() => rows(w.holder)[0] === '1 claude idle focused');
    expect(w.sim.pane('proj', 1).looked).toBe(1);
    await w.holder.focus('proj', 1, 1);
    await until(() => w.sim.pane('proj', 1).looked === 2);
  });

  test('a page shown is a poll with nothing new, so what is now on screen is cleared', async () => {
    const w = world();
    w.sim.add('proj', { attention: working });
    w.holder.ready(() => true);
    await until(() => rows(w.holder).length === 1);
    const polled = w.agentsTold.polled;
    const t = w.terminal('proj');
    t.handle.ready(80, 24);
    await until(() => w.agentsTold.polled > polled);
    expect(w.holder.shownTabs('proj')).toEqual(new Set([1]));
  });

  test("kept while the link is down, gone with the session; none from a server older than step 7, which isn't sent 'm'", async () => {
    const w = world();
    w.sim.add('proj', { attention: working });
    w.holder.ready(() => true);
    await until(() => rows(w.holder).length === 1);
    w.sim.kill(1);
    await until(() => !w.holder.linkUp);
    expect(rows(w.holder)).toHaveLength(1);
    await until(() => w.holder.linkUp);
    w.sim.gone('proj', 1);
    await w.holder.refreshSessions();
    await until(() => w.holder.agents.size === 0);
    w.sim.add('old', { attention: null, command: ['codex'] });
    await w.holder.refreshSessions();
    await until(() => w.holder.shownTabs('old') !== undefined);
    expect(w.holder.agents.size).toBe(0);
    // Not sent: hold of protocol 3 before step 7 would refuse it.
    await w.holder.markSeen('old', 1);
    await w.holder.focus('old', 1, 1);
    await w.holder.refreshSessions();
    expect([w.sim.pane('old', 1).looked, w.sim.unknown]).toEqual([0, []]);
  });
});
