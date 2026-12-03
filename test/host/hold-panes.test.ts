// HoldHolder's link and its panes (M7 step 5, commit 4), against a `hold link` in memory
// (test/support/sim-hold.ts): the link started once hold is ready and again when it ends, a
// terminal's pane attached and attached again, and the verbs that write to a pane. The real
// hold is test/thismac/hold-link.test.ts and test/hosts/hold-link.test.ts.
import { afterEach, describe, expect, test } from 'vitest';
import { commandResult } from '../../src/core/command-result';
import { holdVersionLine, sendReturnAfterMs } from '../../src/core/hold';
import { maxWrite } from '../../src/core/hold-frames';
import type { PaneEvent, PaneHandle } from '../../src/core/pane-feed';
import { devProfile, hostSide } from '../../src/core/profile';
import { utf8Decode, utf8Encode } from '../../src/core/utf8';
import { HoldHolder } from '../../src/host/hold-holder';
import { linkSilentMs } from '../../src/host/hold-link';
import type { HolderHost } from '../../src/host/holder-host';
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

function world(o: { jobMs?: number } = {}) {
  const sim = simHold();
  const log: string[] = [];
  const state: { now: HolderHost['state'] } = { now: { kind: 'ready' } };
  let listed = 0;
  /** Every wait asked of the host, in ms: they are cut to 20 ms here. */
  const sleeps: number[] = [];
  /** What proj's first pane had been written as each wait began. */
  const written: string[] = [];
  const host: HolderHost = {
    name: 'box', isLocal: false, side: hostSide(devProfile('/Users/me', '/tmp/'), 'x'), home: '/home/zm',
    get state() { return state.now; },
    run: (script) => {
      if (!script.includes('" list ')) return Promise.resolve(commandResult({ status: 0, overSSH: true, stdout: `${holdVersionLine(carried)}\n` }));
      listed += 1;
      const lines = [...sim.sessions].map(([name, panes]) => JSON.stringify({ name, socket: name, folder: '/p', created: 1, build: 'b2', clients: 0, panes: panes.map((p) => ({ id: p.id, ended: p.ended })) }));
      return Promise.resolve(commandResult({ status: 0, overSSH: true, stdout: lines.join('\n') }));
    },
    runDirect: () => Promise.resolve(commandResult({ status: 0, overSSH: true })),
    stream: () => ({ ok: false, message: 'none' }),
    duplex: (script, to) => sim.duplex(script, to),
    reconnect: () => undefined, now: () => 2000,
    sleep: (ms) => {
      sleeps.push(ms);
      written.push(sim.sessions.get('proj')?.[0]?.input ?? '');
      return new Promise((r) => setTimeout(r, Math.min(ms, 20)));
    },
    log: (l) => { log.push(l); },
    events: { listed: () => undefined, agentsChanged: () => undefined, agentsPolled: () => undefined },
  };
  const holder = new HoldHolder(host, { binaries, system: () => 'Linux aarch64', pollMs: 15, ...o });
  open.push(holder);
  /** A terminal on a session: what it was told, as text. */
  const terminal = (session: string) => {
    const events: string[] = [];
    const show = (e: PaneEvent) => (e.kind === 'output' ? `output ${utf8Decode(e.bytes)}` : e.kind === 'waiting' ? `waiting: ${e.text}` : e.kind === 'ended' ? `ended ${String(e.status)}`
      : e.kind === 'size' ? `size ${String(e.cols)}x${String(e.rows)}` : e.kind === 'live' ? `live ${String(e.cols)}x${String(e.rows)}` : e.kind === 'driver' ? `driver ${e.on ? 'on' : 'off'}` : e.kind);
    let gen = 0;
    const handle: PaneHandle = holder.panes(session, (e) => {
      if (e.kind === 'replay') gen = e.gen;
      // As a page that draws what it gets.
      if (e.kind === 'output' && draws.on) handle.drawn(e.bytes.length);
      events.push(e.kind === 'refused' ? `refused: ${e.text}` : show(e));
    });
    const draws = { on: true };
    return { events, handle, draws, take: () => events.splice(0), seen: () => { handle.seen(gen); } };
  };
  return { sim, holder, log, state, terminal, sleeps, written, listed: () => listed };
}

/** hold ready and its link up, with a session `proj` of one pane. */
async function up(o: { jobMs?: number } = {}) {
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
    w.sim.protocol = 2;
    w.holder.ready(() => true);
    await until(() => w.log.some((l) => l.includes('protocol 2')));
    expect([w.holder.linkUp, await w.holder.writeBytes('proj', 1, utf8Encode('x'))]).toEqual([false, "hold's link speaks protocol 2, not 1"]);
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

  test('the terminal goes: its channel is let go', async () => {
    const w = await up();
    const t = w.terminal('proj');
    t.handle.ready(80, 24);
    await until(() => w.sim.channels().length === 1);
    t.handle.stop();
    await until(() => w.sim.channels().length === 0);
    expect(w.sim.pane('proj', 1).driver).toBeNull();
  });
});

describe('writing to a pane', () => {
  test('with no terminal on it: a channel of its own takes the pane, writes, and lets it go', async () => {
    const w = await up();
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
    expect([w.sim.pane('proj', 1).driver, w.sim.channels().length, t.events.includes('driver off')]).toEqual([driver, 1, false]);
  });

  test("keys by zellij's names; one no terminal can write is said, and nothing is written", async () => {
    const w = await up();
    expect(await w.holder.keys('proj', 1, ['Ctrl c', 'Up', 'Enter', 'Alt b'])).toBeNull();
    expect(w.sim.pane('proj', 1).input).toBe(`\x03${esc}[A\r${esc}b`);
    expect(await w.holder.keys('proj', 1, ['a', 'Super x'])).toBe("“Super x” can't be written to a program in this kind of session.");
    expect(w.sim.pane('proj', 1).input).toBe(`\x03${esc}[A\r${esc}b`);
  });

  test("keys: the arrows as the program asked for them, when the pane's terminal says it asked", async () => {
    const w = await up();
    const t = w.terminal('proj');
    t.handle.ready(80, 24);
    await until(() => t.events.includes('live 80x24'));
    t.handle.modes({ bracketed: false, appCursor: true });
    expect(await w.holder.keys('proj', 1, ['Up', 'Ctrl c'])).toBeNull();
    expect(w.sim.pane('proj', 1).input).toBe(`${esc}OA\x03`);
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
    const w = await up();
    w.sim.afterHello = () => { w.sim.afterHello = null; w.sim.end('proj', 1, 0); };
    expect(await w.holder.writeBytes('proj', 1, utf8Encode('x'))).toBe('Pane 1 of proj has ended.');
    expect(w.sim.pane('proj', 1).input).toBe('');
  });

  test("a write that waits for its terminal's replay and times out: taken back, so it isn't written later", async () => {
    const w = await up({ jobMs: 60 });
    w.sim.stalled = true;
    const t = w.terminal('proj');
    t.handle.ready(80, 24);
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
    const t = w.terminal('proj');
    t.handle.ready(80, 24);
    await until(() => t.events.includes('live 80x24'));
    t.handle.modes({ bracketed: true, appCursor: false });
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
    expect(w.sim.channels()).toEqual([]);
  });

  test('with no link, a write says why at once', async () => {
    const w = world();
    w.sim.add('proj');
    expect(await w.holder.writeBytes('proj', 1, utf8Encode('x'))).toBe("hold isn't answering on box yet.");
  });

  test("a new tab: a pane running the session's shell in the tab's folder, with its line typed", async () => {
    const w = await up();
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
    const w = await up({ jobMs: 60 });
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
    const w = await up({ jobMs: 60 });
    w.sim.mute = true;
    expect(await w.holder.newTab('proj', { name: 'x', folder: null, line: 'codex', what: 'codex', shown: false }))
      .toEqual({ ok: false, message: "Could not start codex: hold on box didn't answer for proj. Its pane was closed." });
    expect([w.sim.closed, w.sim.sessions.get('proj')?.map((p) => p.id)]).toEqual([[2], [1]]);
    await until(() => w.sim.channels().length === 0);
  });
});
