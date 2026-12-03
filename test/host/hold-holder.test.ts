// HoldHolder against a host that answers as the test says (M7 step 5): a host that isn't
// reached is not a host without hold, a write the host turned down isn't sent again, a session
// that started has started whatever the list after it says, and a server slow to answer keeps
// its session. The real hosts are test/thismac/hold.test.ts and test/hosts/hold.test.ts.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, test } from 'vitest';
import { commandResult, type CommandResult } from '../../src/core/command-result';
import { holdNotAnswering, holdVersionLine } from '../../src/core/hold';
import { devProfile, hostSide } from '../../src/core/profile';
import { HoldHolder } from '../../src/host/hold-holder';
import type { HolderHost } from '../../src/host/holder-host';
import { simHold } from '../support/sim-hold';

const binaries = mkdtempSync(join(tmpdir(), 'zm-holder-'));
const carried = { build: 'b2', protocol: 1 };
writeFileSync(join(binaries, 'hold-linux-arm64'), 'the bytes');
writeFileSync(join(binaries, 'manifest.json'), JSON.stringify({ ...carried, targets: { 'linux-arm64': { file: 'hold-linux-arm64', size: 9, sha256: 'x' } } }));
afterAll(() => { rmSync(binaries, { recursive: true, force: true }); });

const ok = (stdout = '') => commandResult({ status: 0, overSSH: true, stdout });
const timedOut = commandResult({ status: null, timedOut: true, overSSH: true });
const lost = commandResult({ status: 255, overSSH: true, stderr: 'Connection closed' });
const refused = commandResult({ status: 0, overSSH: true, sessionRefused: true });
const says = (v: { build: string; protocol: number }) => ok(`${holdVersionLine(v)}\n`);
const now = 1_800_000_000;
const line = (name: string, socket: string) => JSON.stringify({ name, socket, folder: `/home/zm/${name}`, created: now - 5, build: 'b2', clients: 0, panes: [{ id: 1, ended: false }] });
const silent = (socket: string) => JSON.stringify({ socket, answering: false });

type Asked = 'version' | 'install' | 'list' | 'new' | 'kill';

/** A host whose answers the test sets, by what is asked; each ask is counted. */
function fake(system = 'Linux aarch64') {
  const answers: Record<Asked, CommandResult> = { version: says(carried), install: ok(), list: ok(), new: ok(), kill: ok() };
  const asked: Asked[] = [];
  const log: string[] = [];
  const sim = simHold();
  const state: { kind: 'ready' } | { kind: 'connecting'; step: string } = { kind: 'ready' };
  let listed = 0;
  const what = (script: string): Asked =>
    script.includes('cat > "$t"') ? 'install' : script.includes('" list ') ? 'list' : script.includes('" new ') ? 'new' : script.includes('" kill ') ? 'kill' : 'version';
  const answer = (script: string) => {
    const a = what(script);
    asked.push(a);
    return Promise.resolve(answers[a]);
  };
  const host: HolderHost = {
    name: 'box', isLocal: false, side: hostSide(devProfile('/Users/me', '/tmp/'), 'x'), home: '/home/zm', state,
    run: answer, runDirect: answer,
    stream: () => ({ ok: false, message: 'none' }),
    duplex: (script, to) => sim.duplex(script, to),
    reconnect: () => undefined, now: () => now * 1000, sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 20))),
    log: (l) => { log.push(l); },
    events: { listed: () => { listed += 1; }, agentsChanged: () => undefined, agentsPolled: () => undefined },
  };
  const holder = new HoldHolder(host, { binaries, system: () => system, pollMs: 15 });
  const count = (a: Asked) => asked.filter((x) => x === a).length;
  return { holder, answers, asked, log, count, listed: () => listed, sim };
}

const open: HoldHolder[] = [];
afterEach(() => { for (const h of open.splice(0)) h.away(); });
function connected(system?: string) {
  const f = fake(system);
  open.push(f.holder);
  return f;
}
const until = (f: () => boolean) => expect.poll(f, { interval: 5, timeout: 3000 }).toBe(true);

describe('a host that is not reached is not a host without hold', () => {
  test.each([['a lost connection', lost, 'Connection closed'], ['a refused ssh session', refused, 'the host allows no more ssh sessions on this connection (MaxSessions)']])(
    '%s on the check: unknown, said once, asked again at each poll; a start is refused and nothing is run', async (_what, r, why) => {
      const f = connected();
      f.answers.version = r;
      f.holder.ready(() => true);
      await until(() => f.count('version') >= 3);
      expect([f.holder.state, f.holder.problem]).toEqual(['unknown', `Couldn't ask box for its hold: ${why}`]);
      expect(f.log).toEqual([`box: hold isn't answering yet: Couldn't ask box for its hold: ${why}`]);
      expect(await f.holder.startSession('~/proj')).toBe(holdNotAnswering('box'));
      expect(await f.holder.refreshSessions()).toBe(true);
      expect([f.count('new'), f.count('list'), f.count('install'), f.listed()]).toEqual([0, 0, 0, 0]);
      // It answers: hold is there, and its sessions are listed.
      f.answers.version = says(carried);
      f.answers.list = ok(`${line('a', 'aa')}\n`);
      await until(() => f.holder.state === 'ready');
      await until(() => f.holder.live.length === 1);
      expect([f.holder.problem, f.holder.writes, f.log.at(-1)]).toEqual([null, 0, 'box: hold b2 is there']);
      expect(await f.holder.startSession('~/proj')).toBeNull();
      expect(f.count('new')).toBe(1);
    });

  test('the connection made again: the list stays while the check is out, and no session starts meanwhile', async () => {
    const f = connected();
    f.answers.list = ok(`${line('a', 'aa')}\n`);
    f.holder.ready(() => true);
    await until(() => f.holder.live.length === 1);
    f.holder.away();
    expect([f.holder.state, f.holder.live.map((s) => s.name)]).toEqual(['unknown', ['a']]);
    f.answers.version = timedOut;
    f.holder.ready(() => true);
    await until(() => f.count('version') >= 3);
    expect([f.holder.state, f.holder.live.map((s) => s.name)]).toEqual(['unknown', ['a']]);
    expect(await f.holder.startSession('~/a')).toBe(holdNotAnswering('box'));
    f.answers.version = says(carried);
    f.answers.list = ok('');
    await until(() => f.holder.state === 'ready' && f.holder.live.length === 0);
  });

  test("a list that isn't reached keeps the list, the state and the poll", async () => {
    const f = connected();
    f.answers.list = ok(`${line('a', 'aa')}\n`);
    f.holder.ready(() => true);
    await until(() => f.holder.live.length === 1);
    f.answers.list = lost;
    const lists = f.count('list');
    await until(() => f.count('list') >= lists + 4);
    expect([f.holder.state, f.holder.live.map((s) => s.name), f.count('version')]).toEqual(['ready', ['a'], 1]);
  });

  test('a poll that no longer has the connection stops', async () => {
    const f = connected();
    let live = true;
    f.holder.ready(() => live);
    await until(() => f.count('list') >= 2);
    live = false;
    await new Promise((r) => setTimeout(r, 40));
    const lists = f.count('list');
    await new Promise((r) => setTimeout(r, 60));
    expect(f.count('list')).toBe(lists);
  });
});

describe('a hold that hangs is given up after three timeouts in a row, until the next connect', () => {
  const hangs = "hold on box didn't answer 3 times in a row, so it isn't used until the next connect.";
  const quiet = () => new Promise((r) => setTimeout(r, 80));

  test('the check (a bin/hold whose version hangs): two leave it unknown, the third makes it unusable, said once, and nothing more is asked', async () => {
    const f = connected();
    f.answers.version = timedOut;
    f.holder.ready(() => true);
    await until(() => f.count('version') >= 2);
    expect(f.holder.state).toBe('unknown');
    expect(await f.holder.startSession('~/proj')).toBe(holdNotAnswering('box'));
    await until(() => f.holder.state === 'unusable');
    await quiet();
    expect([f.count('version'), f.count('install'), f.count('list'), f.holder.problem, f.listed()]).toEqual([3, 0, 0, hangs, 1]);
    expect(f.log).toEqual(["box: hold isn't answering yet: Couldn't ask box for its hold: it timed out", `box: ${hangs}`]);
    // The next connect asks again.
    f.answers.version = says(carried);
    f.holder.away();
    f.holder.ready(() => true);
    await until(() => f.holder.state === 'ready');
  });

  test('the list: the last one is kept, so its names stay taken; a kill that works takes its row', async () => {
    const f = connected();
    f.answers.list = ok(`${line('a', 'aa')}\n${line('b', 'bb')}\n`);
    f.holder.ready(() => true);
    await until(() => f.holder.live.length === 2);
    const told = f.listed();
    f.answers.list = timedOut;
    await until(() => f.holder.state === 'unusable');
    await quiet();
    const lists = f.count('list');
    await quiet();
    expect([f.count('list'), f.holder.problem, f.listed(), f.log.at(-1)]).toEqual([lists, hangs, told + 1, `box: ${hangs}`]);
    expect([f.holder.live.map((s) => s.name), f.holder.status('a')]).toEqual([['a', 'b'], 'running']);
    expect(await f.holder.killSession('a')).toBeNull();
    expect([f.holder.live.map((s) => s.name), f.listed()]).toEqual([['b'], told + 2]);
    f.answers.kill = timedOut;
    expect(await f.holder.killSession('b')).toBe('it timed out');
    expect(f.holder.live.map((s) => s.name)).toEqual(['b']);
  });

  test('an answer between them starts the count again; a lost connection neither counts nor clears it', async () => {
    const f = connected();
    f.answers.list = ok(`${line('a', 'aa')}\n`);
    f.holder.ready(() => true);
    await until(() => f.holder.live.length === 1);
    for (let i = 0; i < 3; i++) {
      f.answers.list = timedOut;
      expect(await f.holder.refreshSessions()).toBe(false);
      expect(await f.holder.refreshSessions()).toBe(false);
      f.answers.list = lost;
      expect(await f.holder.refreshSessions()).toBe(false);
      f.answers.list = ok(`${line('a', 'aa')}\n`);
      expect(await f.holder.refreshSessions()).toBe(true);
      expect(f.holder.state).toBe('ready');
    }
  });

  test('a write that timed out is not sent again at the next poll, nor at the next connect', async () => {
    const f = connected();
    f.answers.version = ok('');
    f.answers.install = timedOut;
    f.holder.ready(() => true);
    await until(() => f.holder.state === 'unusable');
    f.holder.away();
    f.holder.ready(() => true);
    await until(() => f.holder.state === 'unusable');
    await quiet();
    expect([f.count('install'), f.holder.problem]).toEqual([1, "Couldn't write hold on box: it timed out (not tried again until the app starts again)"]);
  });
});

describe('a host that can have no hold', () => {
  test('no build for its system: unusable, said once, an empty list told, and nothing polled', async () => {
    const f = connected('SunOS sun4v');
    f.holder.ready(() => true);
    await until(() => f.holder.state === 'unusable');
    await new Promise((r) => setTimeout(r, 60));
    expect(f.asked).toEqual([]);
    expect([f.holder.problem, f.listed(), f.log]).toEqual(['hold has no build for SunOS sun4v.', 1, ['box: no hold here: hold has no build for SunOS sun4v.']]);
    expect(await f.holder.startSession('~/proj')).toBe("Couldn't start a session on box: hold has no build for SunOS sun4v.");
  });

  test('a write the host turned down is made once in this run of the app, however often it connects', async () => {
    const f = connected();
    f.answers.version = ok('');
    f.answers.install = commandResult({ status: 6, overSSH: true, stderr: "hold doesn't run here: Permission denied" });
    const why = "Couldn't write hold on box: hold doesn't run here: Permission denied";
    f.holder.ready(() => true);
    await until(() => f.holder.state === 'unusable');
    expect([f.holder.problem, f.count('install')]).toEqual([why, 1]);
    for (let i = 0; i < 2; i++) {
      f.holder.away();
      f.holder.ready(() => true);
      await until(() => f.holder.state === 'unusable');
    }
    expect([f.holder.problem, f.count('install'), f.count('version')]).toEqual([`${why} (not tried again until the app starts again)`, 1, 3]);
    // Another holder is another run of the app (or another host): it tries.
    const next = connected();
    next.answers.version = ok('');
    next.holder.ready(() => true);
    await until(() => next.holder.state === 'ready');
    expect([next.count('install'), next.holder.writes, next.log]).toEqual([1, 1, ['box: wrote hold b2']]);
  });

  test('turned down with an older hold that speaks alike: that one is used, and the write is not made again', async () => {
    const f = connected();
    f.answers.version = says({ build: 'b1', protocol: 1 });
    f.answers.install = commandResult({ status: 5, overSSH: true, stderr: "Couldn't write /home/zm/bin/hold.7" });
    f.holder.ready(() => true);
    await until(() => f.holder.state === 'ready');
    f.holder.away();
    f.holder.ready(() => true);
    await until(() => f.holder.state === 'ready');
    expect([f.holder.version, f.holder.writes, f.count('install')]).toEqual([{ build: 'b1', protocol: 1 }, 0, 1]);
    expect(f.log).toEqual([
      "box: Couldn't write hold on box: Couldn't write /home/zm/bin/hold.7; keeping hold b1",
      "box: Couldn't write hold on box: Couldn't write /home/zm/bin/hold.7 (not tried again until the app starts again); keeping hold b1",
    ]);
  });

  test("a write that didn't reach the host is tried again at the next poll", async () => {
    const f = connected();
    f.answers.version = ok('');
    f.answers.install = lost;
    f.holder.ready(() => true);
    await until(() => f.count('install') >= 2);
    expect(f.holder.state).toBe('unknown');
    f.answers.install = ok();
    f.answers.version = ok('');
    await until(() => f.holder.state === 'ready');
    expect([f.holder.writes, f.holder.version]).toEqual([1, carried]);
  });
});

describe('sessions', () => {
  async function ready(list = '') {
    const f = connected();
    f.answers.list = ok(list);
    f.holder.ready(() => true);
    await until(() => f.holder.state === 'ready' && f.count('list') >= 1);
    return f;
  }

  test('`hold new` ended with 0: it started, though the list after it failed or lacks it', async () => {
    for (const after of [timedOut, lost, ok('')]) {
      const f = await ready();
      f.answers.list = after;
      expect(await f.holder.startSession('~/proj')).toBeNull();
      expect(f.log.at(-1)).toBe("box: started ~∕proj, but couldn't list it yet");
      // The next poll makes it good.
      f.answers.list = ok(`${line('~∕proj', 'aa')}\n`);
      await until(() => f.holder.status('~∕proj') === 'running');
    }
  });

  test('`hold new` that failed says so; a folder that has gone is said plainly', async () => {
    const f = await ready();
    f.answers.new = commandResult({ status: 1, overSSH: true, stdout: 'hold: ~∕proj already has a session' });
    expect(await f.holder.startSession('~/proj')).toBe('hold did not start the session: hold: ~∕proj already has a session');
    f.answers.new = commandResult({ status: 3, overSSH: true });
    expect(await f.holder.startSession('~/proj')).toBe('The folder ~/proj no longer exists on box.');
  });

  test("a server that doesn't answer for a poll keeps its session, and its name isn't free", async () => {
    const f = await ready(`${line('a', 'aa')}\n${line('b', 'bb')}\n`);
    expect(f.holder.live.map((s) => s.name)).toEqual(['a', 'b']);
    f.answers.list = ok(`${silent('bb')}\n${line('a', 'aa')}\n`);
    expect(await f.holder.refreshSessions()).toBe(true);
    expect(f.holder.live.map((s) => [s.name, s.socket])).toEqual([['a', 'aa'], ['b', 'bb']]);
    expect(f.holder.status('b')).toBe('running');
    // Its socket gone from the list: the session has.
    f.answers.list = ok(`${line('a', 'aa')}\n`);
    expect(await f.holder.refreshSessions()).toBe(true);
    expect(f.holder.live.map((s) => s.name)).toEqual(['a']);
  });
});
