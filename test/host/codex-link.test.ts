// A Codex link against the fake app-server on This Mac: the program killed mid-turn and
// mid-approval, started again and the thread resumed; a host that is down; no codex; a tab
// kept from before; a program that keeps crashing; starts overtaken by tabs closing; and a
// branch, and an edit's drop, from Codex's own record: refused past a turn with a prompt
// added as it ran, and read again when a drop fails.

import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { agentLaunch, agentMissingMessage } from '../../src/core/agent-launch';
import type { LinkState } from '../../src/core/agent-link';
import type { Conversation } from '../../src/core/conversation';
import { rewindProblems } from '../../src/core/conversation-actions';
import { CodexClient } from '../../src/host/codex-client';
import { HostAgentLink } from '../../src/host/agent-link';
import { start, type PipedChild } from '../../src/host/process';

const fake = join(import.meta.dirname, '../support/fake-codex.mjs');
const side = { folder: '.config/zellij-manager-test', webPort: null, writtenBy: 'Tessera test' };
const dirs: string[] = [];
const links: HostAgentLink[] = [];
afterEach(() => {
  for (const l of links.splice(0)) l.close();
  // A program just stopped may still be writing in its HOME: rm tries again (ENOTEMPTY).
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

/** A HOME with the fake as `codex` (or none), keeping its threads in one file. */
function env(withCodex = true): Record<string, string> {
  const home = mkdtempSync(join(tmpdir(), 'tessera-link-'));
  dirs.push(home);
  writeFileSync(join(home, '.zshrc'), '');
  mkdirSync(join(home, 'bin'));
  // node linked in, not node's own folder on PATH, where npm puts a real codex.
  symlinkSync(process.execPath, join(home, 'bin/node'));
  if (withCodex) {
    writeFileSync(join(home, 'bin/codex'), `#!/bin/sh\nexec node ${JSON.stringify(fake)} "$@"\n`);
    chmodSync(join(home, 'bin/codex'), 0o755);
  }
  return {
    HOME: home, LANG: 'en_US.UTF-8', PATH: `${join(home, 'bin')}:/usr/bin:/bin`,
    FAKE_CODEX_STATE: join(home, 'threads.json'), FAKE_CODEX_LOG: join(home, 'codex.log'),
  };
}

type Later = (ms: number, f: () => void) => () => void;
const realLater: Later = (ms, f) => { const t = setTimeout(f, ms); return () => { clearTimeout(t); }; };

/** This Mac as a link's host, keeping what it started; `up` can be turned off. */
function link(e: Record<string, string>, later: Later = realLater, now: () => number = () => Date.now()) {
  const started: PipedChild[] = [];
  const host = {
    name: 'This Mac', up: true,
    startAgent: () => {
      const c = start('/bin/sh', ['-c', agentLaunch(side, 'codex', { places: [] })], e);
      started.push(c);
      return Promise.resolve({ ok: true as const, value: c });
    },
  };
  const l = new HostAgentLink(host, 'codex', { appVersion: '1.0.0', log: () => undefined, later, now });
  links.push(l);
  const watchers = new Set<() => void>();
  const states: LinkState[] = [];
  l.onChanged = () => { for (const w of [...watchers]) w(); };
  l.onState = () => { states.push(l.state); for (const w of [...watchers]) w(); };
  /** Waits until `ok` holds. */
  const until = (ok: () => boolean, ms = 8000) => new Promise<void>((resolve, reject) => {
    const w = () => { if (ok()) { watchers.delete(w); clearTimeout(t); resolve(); } };
    const t = setTimeout(() => { watchers.delete(w); reject(new Error(`timed out: ${JSON.stringify(l.state)}`)); }, ms);
    watchers.add(w);
    w();
  });
  const kill = () => { const pid = started.at(-1)?.pid; if (pid !== undefined && pid > 1) process.kill(-pid, 'SIGKILL'); };
  return { l, host, started, states, until, kill };
}

/** Threads made in the fake's state by a program of their own, which then ends. */
async function threads(e: Record<string, string>, n: number): Promise<string[]> {
  const r = await CodexClient.connect(start('/bin/sh', ['-c', agentLaunch(side, 'codex', { places: [] })], e), { appVersion: '1.0.0', place: 'This Mac', conversation: () => null, log: () => undefined });
  if (!r.ok) throw new Error(r.message);
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    const t = await r.value.startThread('/p');
    if (!t.ok) throw new Error(t.message);
    ids.push(t.value.threadId);
  }
  r.value.close();
  return ids;
}

/** What the fake was asked, by method. */
const asked = (e: Record<string, string>, method: string): number =>
  (existsSync(e.FAKE_CODEX_LOG ?? '') ? readFileSync(e.FAKE_CODEX_LOG ?? '', 'utf8') : '').split('\n').filter((x) => x.startsWith('in ') && x.includes(`"method":"${method}"`)).length;
const exited = (c: PipedChild | undefined) => new Promise((resolve) => { if (c?.exitCode !== null || c.signalCode !== null) resolve(null); else c.once('exit', resolve); });

const conv = (l: HostAgentLink, id: string): Conversation => l.conversation(id) ?? { turns: [], waiting: [], dropped: 0, droppedTurn: null, made: 0 };
const shape = (c: Conversation) => c.turns.map((t) => [t.state, t.items.map((i) => `${i.kind}:${i.status}`)]);
const idle = (c: Conversation) => c.turns.length > 0 && c.turns.every((t) => t.state !== 'running');

async function thread(l: HostAgentLink): Promise<string> {
  const r = await l.startThread('/p');
  if (!r.ok) throw new Error(r.message);
  return r.value;
}

test('a thread started, a turn answered; the program ends with the last tab', async () => {
  const { l, until, started } = link(env());
  const id = await thread(l);
  expect(l.state).toMatchObject({ kind: 'on', version: '0.136.0-alpha.2' });
  expect((await l.send(id, 'hello')).ok).toBe(true);
  await until(() => idle(conv(l, id)));
  expect(shape(conv(l, id))).toEqual([['done', ['user:done', 'agent:done']]]);
  const exited = new Promise((resolve) => { started[0]?.once('exit', resolve); });
  l.closeThread(id);
  await exited;
  expect([l.state, l.threadIds]).toEqual([{ kind: 'off' }, []]);
});

test('killed mid-turn: the turn is cut off, the program starts again, and the thread is resumed and merged', async () => {
  const e = env();
  const { l, host, until, kill, started } = link(e);
  const id = await thread(l);
  await l.send(id, 'slow');
  await until(() => conv(l, id).turns[0]?.items.some((i) => i.kind === 'agent') === true);
  // Its host gone with it, so it waits to start again.
  host.up = false;
  kill();
  await until(() => conv(l, id).turns[0]?.state === 'cutOff');
  // Meanwhile another Codex client takes a turn on the thread: only Codex's record has it.
  const other = await CodexClient.connect(start('/bin/sh', ['-c', agentLaunch(side, 'codex', { places: [] })], e), { appVersion: '1.0.0', place: 'This Mac', conversation: () => null, log: () => undefined });
  if (!other.ok) throw new Error(other.message);
  await other.value.resumeThread(id);
  await other.value.send(id, 'elsewhere', null);
  await new Promise((r) => setTimeout(r, 200));
  other.value.close();
  host.up = true;
  l.hostUp();
  await until(() => l.state.kind === 'on' && started.length === 2 && conv(l, id).turns.length === 2);
  // What the app saw stays (the agent's half-written text), with the other client's turn after it.
  expect(shape(conv(l, id))).toEqual([['cutOff', ['user:done', 'agent:failed']], ['done', ['user:done', 'agent:done']]]);
  expect(asked(e, 'thread/resume')).toBeGreaterThanOrEqual(2);
  // The fake takes a turn only on a thread resumed in this process: the link did resume it.
  expect((await l.send(id, 'hello')).ok).toBe(true);
  await until(() => conv(l, id).turns.length === 3 && idle(conv(l, id)));
  expect(shape(conv(l, id))[2]).toEqual(['done', ['user:done', 'agent:done']]);
});

test('killed while it asked: the question is lost, saying so, and an answer to it reaches nothing', async () => {
  const { l, until, kill } = link(env());
  const id = await thread(l);
  await l.send(id, 'run: touch x');
  await until(() => conv(l, id).waiting.length > 0);
  const key = conv(l, id).waiting[0]?.key ?? '';
  kill();
  await until(() => conv(l, id).turns[0]?.state === 'cutOff' && l.state.kind === 'on');
  const c = conv(l, id);
  expect([c.waiting, c.turns[0]?.items.at(-1)]).toMatchObject([[], { kind: 'note', error: true, app: true }]);
  expect(l.answer(id, key, true)).toBe(false);
});

test('the host down: no start on its own until it is back, then the thread is resumed', async () => {
  const { l, host, until, kill, started } = link(env());
  const id = await thread(l);
  await l.send(id, 'hello');
  await until(() => idle(conv(l, id)));
  host.up = false;
  kill();
  await until(() => l.state.kind === 'down');
  expect(l.state).toEqual({ kind: 'down', message: 'Codex stopped: codex was ended (SIGKILL)', retrying: false, words: null });
  await new Promise((r) => setTimeout(r, 300));
  expect(started).toHaveLength(1);
  host.up = true;
  l.hostUp();
  await until(() => l.state.kind === 'on');
  expect(started).toHaveLength(2);
  expect(shape(conv(l, id))).toEqual([['done', ['user:done', 'agent:done']]]);
});

test("no codex: the tab says so, and it doesn't try again on its own, nor when its host lists", async () => {
  const { l, started } = link(env(false));
  expect(await l.openThread('t1', '/p')).toEqual({ ok: false, message: agentMissingMessage('codex', 'This Mac') });
  expect(l.state).toMatchObject({ kind: 'down', retrying: false });
  l.hostUp();
  l.hostUp();
  await new Promise((r) => setTimeout(r, 300));
  expect(started).toHaveLength(1);
  // A prompt tries again (the person may have installed it).
  expect((await l.send('t1', 'hello')).ok).toBe(false);
  expect(started).toHaveLength(2);
});

test('a program that keeps crashing is started again later each time, not at once', async () => {
  const e = env();
  const [id = ''] = await threads(e, 1);
  const delays: number[] = [];
  // Each retry runs at once, its delay noted, four times.
  const { l, until } = link({ ...e, FAKE_CODEX_EXIT_ON: 'thread/resume' }, (ms, f) => {
    delays.push(ms);
    if (delays.length > 4) return () => undefined;
    const t = setTimeout(f, 10);
    return () => { clearTimeout(t); };
  });
  void l.openThread(id, '/p');
  await until(() => delays.length > 4, 15_000);
  expect(delays.slice(0, 5)).toEqual([0, 1000, 2000, 4000, 8000]);
  // Its host listing again doesn't cut the wait short.
  const n = delays.length;
  l.hostUp();
  await new Promise((r) => setTimeout(r, 300));
  expect(delays.length).toBe(n);
  expect(l.state).toMatchObject({ kind: 'down', message: 'Codex stopped: codex exited with 3: fake codex: crashed on thread/resume', retrying: true });
  // Its only tab closed while it waits: nothing is left to retry.
  l.closeThread(id);
  expect(l.state).toEqual({ kind: 'off' });
}, 20_000);

test('a program that ran a minute or more is started again at once; one that went sooner waits longer', async () => {
  let clock = 0;
  const delays: number[] = [];
  const { l, until, kill, started } = link(env(), (ms, f) => {
    delays.push(ms);
    const t = setTimeout(f, 10);
    return () => { clearTimeout(t); };
  }, () => clock);
  await thread(l);
  for (const [ran, n] of [[61_000, 2], [1000, 3], [1000, 4], [60_000, 5]] as const) {
    clock += ran;
    kill();
    await until(() => l.state.kind === 'on' && started.length === n);
  }
  expect(delays).toEqual([0, 1000, 2000, 0]);
}, 20_000);

test('a new tab that found no codex leaves the link off', async () => {
  const { l } = link(env(false));
  expect(await l.startThread('/p')).toEqual({ ok: false, message: agentMissingMessage('codex', 'This Mac') });
  expect(l.state).toEqual({ kind: 'off' });
});

test('a prompt for a tab already closed starts nothing', async () => {
  const { l, started } = link(env());
  const id = await thread(l);
  l.closeThread(id);
  await exited(started[0]);
  expect(await l.send(id, 'hello')).toEqual({ ok: false, message: 'The conversation is closed.' });
  expect([started.length, l.state]).toEqual([1, { kind: 'off' }]);
});

test("the last tab closed while a new one starts: the new one's start goes on", async () => {
  const { l } = link(env());
  const a = await thread(l);
  const b = l.startThread('/p');
  l.closeThread(a);
  // An id it doesn't have changes nothing either.
  l.closeThread('nobody');
  const r = await b;
  expect(r.ok).toBe(true);
  expect(l.state.kind).toBe('on');
});

test('a tab closed while its program starts, then another opened: the other starts afresh', async () => {
  const e = env();
  const [a = '', b = ''] = await threads(e, 2);
  const { l, started } = link(e);
  const first = l.openThread(a, '/p');
  l.closeThread(a);
  const second = await l.openThread(b, '/p');
  expect(second).toEqual({ ok: true, value: null });
  expect(await first).toMatchObject({ ok: false });
  expect(l.state.kind).toBe('on');
  // The overtaken start's program is ended.
  await exited(started[0]);
  expect(started).toHaveLength(2);
});

test('closed for good while a start fails: it stays off and says nothing more', async () => {
  const { l, states } = link(env(false));
  const r = l.openThread('t1', '/p');
  l.close();
  const after = states.length;
  expect(await r).toMatchObject({ ok: false });
  await new Promise((res) => setTimeout(res, 200));
  expect([l.state, states.length]).toEqual([{ kind: 'off' }, after]);
});

test("a thread Codex won't start leaves no program running for nothing", async () => {
  const { l, started } = link({ ...env(), FAKE_CODEX_REFUSE: 'thread/start' });
  expect(await l.startThread('/p')).toEqual({ ok: false, message: "Codex couldn't start a conversation: thread/start refused" });
  await exited(started[0]);
  expect(l.state).toEqual({ kind: 'off' });
});

test('a tab closed while its turn runs, others open: the turn is stopped, not left to run unseen', async () => {
  const e = env();
  const { l, until } = link(e);
  const a = await thread(l);
  await thread(l);
  await l.send(a, 'slow');
  await until(() => conv(l, a).turns[0]?.items.some((i) => i.kind === 'agent') === true);
  l.closeThread(a);
  for (let i = 0; i < 20 && asked(e, 'turn/interrupt') === 0; i++) await new Promise((r) => setTimeout(r, 50));
  expect(asked(e, 'turn/interrupt')).toBe(1);
});

test('a tab closed while its turn runs and a new one starts: the turn is stopped too', async () => {
  const e = env();
  const { l, until } = link(e);
  const a = await thread(l);
  await l.send(a, 'slow');
  await until(() => conv(l, a).turns[0]?.items.some((i) => i.kind === 'agent') === true);
  const b = l.startThread('/p');
  l.closeThread(a);
  expect((await b).ok).toBe(true);
  for (let i = 0; i < 20 && asked(e, 'turn/interrupt') === 0; i++) await new Promise((r) => setTimeout(r, 50));
  expect(asked(e, 'turn/interrupt')).toBe(1);
});

test("a tab kept from before: its thread opened on a new program, with Codex's record", async () => {
  const e = env();
  const one = link(e);
  const id = await thread(one.l);
  await one.l.send(id, 'hello');
  await one.until(() => idle(conv(one.l, id)));
  one.l.close();
  const two = link(e);
  expect(two.l.loaded(id)).toBe(false);
  expect(await two.l.openThread(id, '/p')).toEqual({ ok: true, value: null });
  expect(shape(conv(two.l, id))).toEqual([['done', ['user:done', 'agent:done']]]);
  // Its history is in: what comes next is news, what came with it isn't.
  expect(two.l.loaded(id)).toBe(true);
  expect((await two.l.openThread('no-such-thread', '/p')).ok).toBe(false);
  expect(conv(two.l, 'no-such-thread').turns[0]?.items[0]).toMatchObject({ kind: 'note', error: true });
  expect(two.l.loaded('no-such-thread')).toBe(false);
  two.l.closeThread(id);
  expect(two.l.loaded(id)).toBe(false);
});

test("a branch from a turn: Codex's copy of the thread with its last turns dropped, what the app saw of the rest kept; neither while a turn runs", async () => {
  const e = env();
  const { l, until } = link(e);
  const id = await thread(l);
  for (const [i, p] of ['look', 'code', 'hello'].entries()) {
    expect((await l.send(id, p)).ok).toBe(true);
    await until(() => conv(l, id).turns.length === i + 1 && idle(conv(l, id)));
  }
  const [first, second] = conv(l, id).turns;
  if (first === undefined || second === undefined) throw new Error('no turns');
  const r = await l.branchThread(id, second.id);
  if (!r.ok) throw new Error(r.message);
  const b = r.value;
  // Its first two turns, with the commands the app saw: Codex's record has the messages only.
  expect([b !== id, l.threadIds.includes(b), l.loaded(b)]).toEqual([true, true, true]);
  expect(conv(l, b).turns.map((t) => t.id)).toEqual([first.id, second.id]);
  expect(shape(conv(l, b))).toEqual(shape(conv(l, id)).slice(0, 2));
  expect([asked(e, 'thread/fork'), asked(e, 'thread/rollback')]).toEqual([1, 1]);
  // The branch goes on from there; the conversation it came from is as it was.
  expect((await l.send(b, 'hello')).ok).toBe(true);
  await until(() => conv(l, b).turns.length === 3 && idle(conv(l, b)));
  expect(conv(l, id).turns).toHaveLength(3);
  // From the last turn: nothing to drop.
  const whole = await l.branchThread(id, conv(l, id).turns[2]?.id ?? '');
  expect(whole.ok && conv(l, whole.value).turns.length).toBe(3);
  expect(asked(e, 'thread/rollback')).toBe(1);
  expect(await l.branchThread(id, 'turn-none')).toEqual({ ok: false, message: 'Codex has no record of that turn.' });
  await l.send(id, 'slow');
  await until(() => conv(l, id).turns.length === 4);
  expect(await l.branchThread(id, first.id)).toEqual({ ok: false, message: 'Wait for Codex to finish the turn first.' });
  expect(await l.dropLastTurn(id, conv(l, id).turns[3]?.id ?? '')).toEqual({ ok: false, message: 'Wait for Codex to finish the turn first.' });
  await l.interrupt(id);
  await until(() => idle(conv(l, id)));
});

test("an edit's drop: the last turn out of Codex's record and the tab's, only when it is the last in both", async () => {
  const e = env();
  const { l, until } = link(e);
  const id = await thread(l);
  for (const [i, p] of ['hello', 'code'].entries()) {
    expect((await l.send(id, p)).ok).toBe(true);
    await until(() => conv(l, id).turns.length === i + 1 && idle(conv(l, id)));
  }
  const [first, last] = conv(l, id).turns;
  if (first === undefined || last === undefined) throw new Error('no turns');
  expect(await l.dropLastTurn(id, first.id)).toEqual({ ok: false, message: 'That prompt is no longer the last one.' });
  expect(await l.dropLastTurn(id, last.id)).toEqual({ ok: true, value: { only: false } });
  expect(conv(l, id).turns.map((t) => t.id)).toEqual([first.id]);
  // The prompt sent next follows the first turn in Codex's record too.
  expect((await l.send(id, 'hello')).ok).toBe(true);
  await until(() => conv(l, id).turns.length === 2 && idle(conv(l, id)));
  const ids = conv(l, id).turns.map((t) => t.id);
  expect(ids[0]).toBe(first.id);
  l.close();
  // Codex's record, read by a new program, is the tab's.
  const again = link(e);
  expect(await again.l.openThread(id, '/p')).toEqual({ ok: true, value: null });
  expect(conv(again.l, id).turns.map((t) => t.id)).toEqual(ids);
  // Dropping the only turn left says so: its prompt, edited, names the tab again.
  expect(await again.l.dropLastTurn(id, ids[1] ?? '')).toEqual({ ok: true, value: { only: false } });
  expect(await again.l.dropLastTurn(id, ids[0] ?? '')).toEqual({ ok: true, value: { only: true } });
  expect(conv(again.l, id).turns).toEqual([]);
});

test('a turn with a prompt added as it ran: not dropped for an edit nor branched past, as Codex may count prompts', async () => {
  const e = env();
  const { l, until } = link(e);
  const id = await thread(l);
  expect((await l.send(id, 'hello')).ok).toBe(true);
  await until(() => conv(l, id).turns.length === 1 && idle(conv(l, id)));
  expect((await l.send(id, 'slow')).ok).toBe(true);
  await until(() => conv(l, id).turns.length === 2);
  expect((await l.send(id, 'and faster')).ok).toBe(true);
  await until(() => conv(l, id).turns[1]?.items.filter((i) => i.kind === 'user').length === 2);
  await l.interrupt(id);
  await until(() => idle(conv(l, id)));
  const [first, steered] = conv(l, id).turns;
  if (first === undefined || steered === undefined) throw new Error('no turns');
  expect(await l.branchThread(id, first.id)).toEqual({ ok: false, message: rewindProblems.uneven });
  expect(await l.dropLastTurn(id, steered.id)).toEqual({ ok: false, message: rewindProblems.uneven });
  // From the turn itself: nothing after it to drop.
  expect((await l.branchThread(id, steered.id)).ok).toBe(true);
  expect([asked(e, 'thread/fork'), asked(e, 'thread/rollback')]).toEqual([1, 0]);
});

describe("an edit's drop that failed: the tab changes only as Codex's record says", () => {
  const twoTurns = async (e: Record<string, string>) => {
    const { l, until } = link(e);
    const id = await thread(l);
    for (const [i, p] of ['hello', 'code'].entries()) {
      expect((await l.send(id, p)).ok).toBe(true);
      await until(() => conv(l, id).turns.length === i + 1 && idle(conv(l, id)));
    }
    return { l, id, until, ids: conv(l, id).turns.map((t) => t.id) };
  };
  const turnIds = (x: { l: HostAgentLink; id: string }) => conv(x.l, x.id).turns.map((t) => t.id);
  /** A prompt, its turn over: the turns the tab then has. */
  const prompted = async (x: Awaited<ReturnType<typeof twoTurns>>, turns: number) => {
    expect((await x.l.send(x.id, 'hello')).ok).toBe(true);
    await x.until(() => conv(x.l, x.id).turns.length === turns && idle(conv(x.l, x.id)));
    return turnIds(x);
  };

  test('done, its answer lost: read again at once, the turn goes from the tab too', async () => {
    const lost = await twoTurns({ ...env(), FAKE_CODEX_LOSE: 'thread/rollback' });
    expect((await lost.l.dropLastTurn(lost.id, lost.ids[1] ?? '')).ok).toBe(false);
    expect(turnIds(lost)).toEqual(lost.ids.slice(0, 1));
  });
  test('refused, not done: the turn stays', async () => {
    const refused = await twoTurns({ ...env(), FAKE_CODEX_REFUSE: 'thread/rollback' });
    expect(await refused.l.dropLastTurn(refused.id, refused.ids[1] ?? '')).toEqual({ ok: false, message: "Codex couldn't go back in the conversation: thread/rollback refused" });
    expect(turnIds(refused)).toEqual(refused.ids);
  });
  test("never done, Codex gone before it could be read: the turn stays, and still does once its record says so", async () => {
    const gone = await twoTurns({ ...env(), FAKE_CODEX_EXIT_ON: 'thread/rollback' });
    expect(await gone.l.dropLastTurn(gone.id, gone.ids[1] ?? '')).toEqual({ ok: false, message: rewindProblems.unsure });
    expect(turnIds(gone)).toEqual(gone.ids);
    // The next contact resumes the thread on a new program: the turn is in Codex's record.
    expect((await prompted(gone, 3)).slice(0, 2)).toEqual(gone.ids);
  });
  test("done, Codex gone before it answered: the turn stays until Codex's record is read, then goes", async () => {
    const done = await twoTurns({ ...env(), FAKE_CODEX_EXIT_AFTER: 'thread/rollback' });
    expect(await done.l.dropLastTurn(done.id, done.ids[1] ?? '')).toEqual({ ok: false, message: rewindProblems.unsure });
    expect(turnIds(done)).toEqual(done.ids);
    const now = await prompted(done, 2);
    expect([now[0], now.includes(done.ids[1] ?? '')]).toEqual([done.ids[0], false]);
  });
  test('done late, after the record was read again: the next prompt, edit or branch reads it, and the tab follows', async () => {
    const env2 = { ...env(), FAKE_CODEX_LATE: 'thread/rollback' };
    const late = await twoTurns(env2);
    expect(await late.l.dropLastTurn(late.id, late.ids[1] ?? '')).toEqual({ ok: false, message: "Codex couldn't go back in the conversation: thread/rollback had no answer in time" });
    expect(turnIds(late)).toEqual(late.ids);
    await new Promise((r) => setTimeout(r, 500));
    const now = await prompted(late, 2);
    expect([now[0], now.includes(late.ids[1] ?? '')]).toEqual([late.ids[0], false]);
    // An edit tried again reads the record first: the turn goes, not "no record" for good.
    const edit = await twoTurns(env2);
    await edit.l.dropLastTurn(edit.id, edit.ids[1] ?? '');
    await new Promise((r) => setTimeout(r, 500));
    expect(await edit.l.dropLastTurn(edit.id, edit.ids[1] ?? '')).toEqual({ ok: false, message: rewindProblems.noTurn('codex') });
    expect(turnIds(edit)).toEqual(edit.ids.slice(0, 1));
    // As does a branch, which then goes on from what is left.
    const branch = await twoTurns(env2);
    await branch.l.dropLastTurn(branch.id, branch.ids[1] ?? '');
    await new Promise((r) => setTimeout(r, 500));
    const made = await branch.l.branchThread(branch.id, branch.ids[0] ?? '');
    expect([made.ok, turnIds(branch)]).toEqual([true, branch.ids.slice(0, 1)]);
  });
});
