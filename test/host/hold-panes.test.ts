// HoldHolder's link and its panes (M7 step 5, commit 4), against a `hold link` in memory
// (test/support/sim-hold.ts): the link started once hold is ready and again when it ends, a
// terminal's pane attached and attached again, and the verbs that write to a pane. The real
// hold is test/thismac/hold-link.test.ts and test/hosts/hold-link.test.ts.
import { afterEach, describe, expect, test } from 'vitest';
import { commandResult } from '../../src/core/command-result';
import { holdVersionLine } from '../../src/core/hold';
import type { PaneEvent, PaneHandle } from '../../src/core/pane-feed';
import { devProfile, hostSide } from '../../src/core/profile';
import { utf8Decode, utf8Encode } from '../../src/core/utf8';
import { HoldHolder } from '../../src/host/hold-holder';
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

function world() {
  const sim = simHold();
  const log: string[] = [];
  const state: { now: HolderHost['state'] } = { now: { kind: 'ready' } };
  let listed = 0;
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
    reconnect: () => undefined, now: () => 2000, sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 20))),
    log: (l) => { log.push(l); },
    events: { listed: () => undefined, agentsChanged: () => undefined, agentsPolled: () => undefined },
  };
  const holder = new HoldHolder(host, { binaries, system: () => 'Linux aarch64', pollMs: 15 });
  open.push(holder);
  /** A terminal on a session: what it was told, as text. */
  const terminal = (session: string) => {
    const events: string[] = [];
    const show = (e: PaneEvent) => (e.kind === 'output' ? `output ${utf8Decode(e.bytes)}` : e.kind === 'waiting' ? `waiting: ${e.text}` : e.kind === 'ended' ? `ended ${String(e.status)}`
      : e.kind === 'size' ? `size ${String(e.cols)}x${String(e.rows)}` : e.kind === 'live' ? `live ${String(e.cols)}x${String(e.rows)}` : e.kind === 'driver' ? `driver ${e.on ? 'on' : 'off'}` : e.kind);
    const handle: PaneHandle = holder.panes(session, (e) => { events.push(show(e)); });
    return { events, handle, take: () => events.splice(0) };
  };
  return { sim, holder, log, state, terminal, listed: () => listed };
}

/** hold ready and its link up, with a session `proj` of one pane. */
async function up() {
  const w = world();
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
    t.handle.seen();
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

  test("send: a paste, then Return unless asked not; bracketed when the pane's terminal says the program asked", async () => {
    const w = await up();
    expect(await w.holder.send('proj', 1, 'echo hi\nls', true)).toBeNull();
    expect(await w.holder.send('proj', 1, 'x', false)).toBeNull();
    expect(w.sim.pane('proj', 1).input).toBe('echo hi\rls\rx');
    const t = w.terminal('proj');
    t.handle.ready(80, 24);
    await until(() => t.events.includes('live 80x24'));
    t.handle.modes({ bracketed: true });
    w.sim.pane('proj', 1).input = '';
    expect(await w.holder.send('proj', 1, 'a\nb', true)).toBeNull();
    await until(() => w.sim.pane('proj', 1).input !== '');
    expect(w.sim.pane('proj', 1).input).toBe(`${esc}[200~a\rb${esc}[201~\r`);
  });

  test('what can\'t be written says why: no such pane, an ended one, a program that reads nothing, no session', async () => {
    const w = await up();
    expect(await w.holder.writeBytes('proj', 9, utf8Encode('x'))).toBe('proj has no pane 9.');
    w.sim.pane('proj', 1).full = true;
    expect(await w.holder.writeBytes('proj', 1, utf8Encode('x'))).toBe("The program in pane 1 isn't reading: nothing more was written.");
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
    w.sim.refuse = 'ending';
    expect(await w.holder.newTab('proj', { name: 'x', folder: null, line: 'x', what: 'codex', shown: false }))
      .toEqual({ ok: false, message: "Could not start codex: hold couldn't open a pane in proj: ending" });
  });
});
