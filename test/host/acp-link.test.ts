// An agy link against the fake ACP agent on This Mac, as codex-link.test.ts is for Codex: the
// program killed mid-turn and mid-permission, started again and the session loaded, its replay
// in place of what the app had; an agy that can't load; no agy; one that keeps crashing; and
// starts overtaken by tabs closing.

import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { acpBusy, acpEnded, acpSlow } from '../../src/core/acp-events';
import { agentLaunch, agentMissingMessage } from '../../src/core/agent-launch';
import type { LinkState } from '../../src/core/agent-link';
import type { Conversation } from '../../src/core/conversation';
import { AcpClient } from '../../src/host/acp-client';
import { HostAgentLink } from '../../src/host/agent-link';
import { start, type PipedChild } from '../../src/host/process';

const fake = join(import.meta.dirname, '../support/fake-acp.mjs');
const side = { folder: '.config/zellij-manager-test', webPort: null, writtenBy: 'Tessera test' };
const dirs: string[] = [];
const links: HostAgentLink[] = [];
afterEach(() => {
  for (const l of links.splice(0)) l.close();
  // A program just stopped may still be writing in its HOME: rm tries again (ENOTEMPTY).
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

/** Puts the fake in a HOME as `agy`. */
function install(home: string): void {
  writeFileSync(join(home, 'bin/agy'), `#!/bin/sh\nexec node ${JSON.stringify(fake)} "$@"\n`);
  chmodSync(join(home, 'bin/agy'), 0o755);
}

/** A HOME with the fake as `agy` (or none), keeping its sessions in one file. */
function env(withAgy = true): Record<string, string> {
  const home = mkdtempSync(join(tmpdir(), 'tessera-acplink-'));
  dirs.push(home);
  writeFileSync(join(home, '.zshrc'), '');
  mkdirSync(join(home, 'bin'));
  symlinkSync(process.execPath, join(home, 'bin/node'));
  if (withAgy) install(home);
  return {
    HOME: home, LANG: 'en_US.UTF-8', PATH: `${join(home, 'bin')}:/usr/bin:/bin`,
    FAKE_ACP_STATE: join(home, 'sessions.json'), FAKE_ACP_LOG: join(home, 'agy.log'),
  };
}

type Later = (ms: number, f: () => void) => () => void;
const realLater: Later = (ms, f) => { const t = setTimeout(f, ms); return () => { clearTimeout(t); }; };
const launch = (e: Record<string, string>) => start('/bin/sh', ['-c', agentLaunch(side, 'agy', { places: [] })], e);

/** This Mac as a link's host, keeping what it started; `up` can be turned off. */
function link(e: Record<string, string>, later: Later = realLater, more: { loadMs?: number; stopMs?: number } = {}) {
  const started: PipedChild[] = [];
  const kinds: string[] = [];
  /** What each start found: agy there or not. */
  const found: boolean[] = [];
  const host = {
    name: 'This Mac', up: true,
    startAgent: (kind: string) => {
      kinds.push(kind);
      const c = launch(e);
      started.push(c);
      return Promise.resolve({ ok: true as const, value: c });
    },
    agentFound: (_kind: string, f: boolean) => { found.push(f); },
  };
  const l = new HostAgentLink(host, 'agy', { appVersion: '1.0.0', log: () => undefined, later, now: () => Date.now(), ...more });
  links.push(l);
  const watchers = new Set<() => void>();
  const states: LinkState[] = [];
  l.onChanged = () => { for (const w of [...watchers]) w(); };
  l.onState = () => { states.push(l.state); for (const w of [...watchers]) w(); };
  /** Waits until `ok` holds. */
  const until = (ok: () => boolean, ms = 8000) => new Promise<void>((resolve, reject) => {
    const w = () => { if (ok()) { watchers.delete(w); clearTimeout(t); resolve(); } };
    const t = setTimeout(() => { watchers.delete(w); reject(new Error(`timed out: ${JSON.stringify([l.state, l.threadIds.map((id) => l.conversation(id))])}`)); }, ms);
    watchers.add(w);
    w();
  });
  const kill = () => { const pid = started.at(-1)?.pid; if (pid !== undefined && pid > 1) process.kill(-pid, 'SIGKILL'); };
  return { l, host, started, kinds, found, states, until, kill };
}

/** Sessions made in the fake's state by a program of their own, which then ends. */
async function sessions(e: Record<string, string>, n: number): Promise<string[]> {
  const r = await AcpClient.connect(launch(e), { appVersion: '1.0.0', place: 'This Mac', conversation: () => null, log: () => undefined });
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
  (existsSync(e.FAKE_ACP_LOG ?? '') ? readFileSync(e.FAKE_ACP_LOG ?? '', 'utf8') : '').split('\n').filter((x) => x.startsWith('in ') && x.includes(`"method":"${method}"`)).length;
const exited = (c: PipedChild | undefined) => new Promise((resolve) => { if (c?.exitCode !== null || c.signalCode !== null) resolve(null); else c.once('exit', resolve); });

const conv = (l: HostAgentLink, id: string): Conversation => l.conversation(id) ?? { turns: [], waiting: [], dropped: 0, droppedTurn: null, made: 0 };
const shape = (c: Conversation) => c.turns.map((t) => [t.state, t.items.map((i) => `${i.kind}:${i.status}`)]);
const idle = (c: Conversation) => c.turns.length > 0 && c.turns.every((t) => t.state !== 'running');
const ticking = (c: Conversation) => c.turns.at(-1)?.items.some((i) => i.kind === 'agent') === true;

async function thread(l: HostAgentLink): Promise<string> {
  const r = await l.startThread('/p');
  if (!r.ok) throw new Error(r.message);
  return r.value;
}

test('a session started with agy, a turn answered; the program ends with the last tab', async () => {
  const { l, until, started, kinds } = link(env());
  const id = await thread(l);
  expect([l.state, kinds]).toEqual([{ kind: 'on', version: '0.0.0-fake' }, ['agy']]);
  expect((await l.send(id, 'hello')).ok).toBe(true);
  await until(() => idle(conv(l, id)));
  expect(shape(conv(l, id))).toEqual([['done', ['user:done', 'agent:done']]]);
  const gone = exited(started[0]);
  l.closeThread(id);
  await gone;
  expect([l.state, l.threadIds]).toEqual([{ kind: 'off' }, []]);
});

test('a prompt while a turn runs is refused, and nothing of it is kept; after the turn it goes', async () => {
  const e = env();
  const { l, until } = link(e);
  const id = await thread(l);
  await l.send(id, 'slow');
  await until(() => ticking(conv(l, id)));
  expect(await l.send(id, 'faster')).toEqual({ ok: false, message: acpBusy, refused: true, busy: true });
  expect([conv(l, id).turns.length, asked(e, 'session/prompt')]).toEqual([1, 1]);
  expect(await l.interrupt(id)).toEqual({ ok: true, value: null });
  await until(() => idle(conv(l, id)));
  expect(conv(l, id).turns[0]?.state).toBe('interrupted');
  expect((await l.send(id, 'hello')).ok).toBe(true);
  await until(() => conv(l, id).turns.length === 2 && idle(conv(l, id)));
});

test('killed mid-turn: the turn is cut off, the program starts again, and the session is loaded, its replay in place of what the app had', async () => {
  const e = env();
  const { l, host, until, kill, started } = link(e);
  const id = await thread(l);
  await l.send(id, 'hello');
  await until(() => idle(conv(l, id)));
  await l.send(id, 'slow');
  await until(() => ticking(conv(l, id)));
  const live = conv(l, id).turns.map((t) => t.id);
  // Its host gone with it, so it waits to start again.
  host.up = false;
  kill();
  await until(() => conv(l, id).turns[1]?.state === 'cutOff');
  expect(l.state).toEqual({ kind: 'down', message: 'Antigravity stopped: agy was ended (SIGKILL)', retrying: false, words: null });
  host.up = true;
  l.hostUp();
  await until(() => l.state.kind === 'on' && started.length === 2 && conv(l, id).turns[0]?.id === 'r1');
  // The agent's record, its turns under the ids the replay gave them; the cut-off one still cut off.
  expect(conv(l, id).turns.map((t) => t.id)).toEqual(['r1', 'r2']);
  expect(live).not.toContain('r1');
  // (What it had said is the record's now, kept as the agent keeps it.)
  expect(shape(conv(l, id))).toEqual([['done', ['user:done', 'agent:done']], ['cutOff', ['user:done', 'agent:done']]]);
  expect(asked(e, 'session/load')).toBe(1);
  // The fake takes a prompt only on a session loaded in this process: the link did load it.
  expect((await l.send(id, 'hello')).ok).toBe(true);
  await until(() => conv(l, id).turns.length === 3 && idle(conv(l, id)));
  expect(shape(conv(l, id))[2]).toEqual(['done', ['user:done', 'agent:done']]);
});

test('killed while it asked: the permission is lost, saying so through the reload, and an answer to it reaches nothing', async () => {
  const { l, until, kill, started } = link(env());
  const id = await thread(l);
  await l.send(id, 'run: touch x');
  await until(() => conv(l, id).waiting.length > 0);
  const key = conv(l, id).waiting[0]?.key ?? '';
  kill();
  await until(() => l.state.kind === 'on' && started.length === 2 && conv(l, id).turns[0]?.id === 'r1');
  const c = conv(l, id);
  expect([c.waiting, c.turns[0]?.state, c.turns[0]?.items.at(-1)]).toMatchObject([[], 'cutOff', { kind: 'note', error: true, app: true, text: expect.stringContaining('lost with the connection') as string }]);
  expect(l.answer(id, key, true)).toBe(false);
});

test("an agy that can't load a session: when it goes the tab says the conversation is over, prompts are refused, and no program is started to learn it", async () => {
  const e = { ...env(), FAKE_ACP_NO_LOAD: '1' };
  const { l, until, kill, started } = link(e);
  const id = await thread(l);
  await l.send(id, 'slow');
  await until(() => ticking(conv(l, id)));
  kill();
  await until(() => l.state.kind === 'off' && conv(l, id).turns[0]?.state === 'cutOff');
  await exited(started[0]);
  const c = conv(l, id);
  expect([l.overWhy(id), started.length]).toEqual([acpEnded, 1]);
  expect(c.turns[0]?.state).toBe('cutOff');
  expect(c.turns.at(-1)?.items.at(-1)).toMatchObject({ kind: 'note', text: acpEnded, error: true });
  expect(await l.send(id, 'hello')).toEqual({ ok: false, message: acpEnded });
  // Nor is it started again for that tab: not by a prompt, not when its host lists.
  l.hostUp();
  await new Promise((r) => setTimeout(r, 200));
  expect([started.length, asked(e, 'session/load'), l.state]).toEqual([1, 0, { kind: 'off' }]);
  // The note is said once.
  expect(conv(l, id).turns.flatMap((t) => t.items).filter((i) => i.kind === 'note' && i.text === acpEnded)).toHaveLength(1);
  // A new conversation starts the program again, and the ended one stays ended beside it.
  const other = await thread(l);
  expect([l.state.kind, started.length, l.overWhy(other)]).toEqual(['on', 2, null]);
  expect(await l.send(id, 'hello')).toEqual({ ok: false, message: acpEnded });
  expect((await l.send(other, 'hello')).ok).toBe(true);
  await until(() => idle(conv(l, other)));
  // The ended tab closed leaves the other its program; the other closed ends it.
  l.closeThread(id);
  expect(l.state.kind).toBe('on');
  l.closeThread(other);
  expect(l.state).toEqual({ kind: 'off' });
});

test('an agy that loads a session but replays nothing: the tab keeps what the app saw', async () => {
  const e = { ...env(), FAKE_ACP_FORGETS: '1' };
  const { l, until, kill, started } = link(e);
  const id = await thread(l);
  await l.send(id, 'hello');
  await until(() => idle(conv(l, id)));
  await l.send(id, 'slow');
  await until(() => ticking(conv(l, id)));
  kill();
  await until(() => l.state.kind === 'on' && started.length === 2 && asked(e, 'session/load') === 1);
  await until(() => l.loaded(id) && conv(l, id).turns[1]?.state === 'cutOff');
  expect(shape(conv(l, id))).toEqual([['done', ['user:done', 'agent:done']], ['cutOff', ['user:done', 'agent:failed']]]);
  expect((await l.send(id, 'hello')).ok).toBe(true);
  await until(() => conv(l, id).turns.length === 3 && idle(conv(l, id)));
});

test('a new conversation given the id of an open one is refused, and the open one is untouched', async () => {
  const { l, until } = link({ ...env(), FAKE_ACP_SAME_ID: '1' });
  const id = await thread(l);
  await l.send(id, 'hello');
  await until(() => idle(conv(l, id)));
  expect(await l.startThread('/q')).toEqual({ ok: false, message: 'Antigravity gave a new conversation the id of one that is open.' });
  expect([l.threadIds, shape(conv(l, id))]).toEqual([[id], [['done', ['user:done', 'agent:done']]]]);
});

test('a conversation that doesn’t open in time: its tab says so and takes no prompt, the program stays for the others, and the next program tries again', async () => {
  const e = env();
  const [slow = ''] = await sessions(e, 1);
  const { l, until, kill, started } = link({ ...e, FAKE_ACP_SILENT: 'session/load' }, realLater, { loadMs: 200 });
  expect(await l.openThread(slow, '/p')).toEqual({ ok: false, message: acpSlow });
  expect([l.state.kind, started.length, l.loaded(slow), l.overWhy(slow)]).toEqual(['on', 1, false, null]);
  expect(await l.send(slow, 'hello')).toEqual({ ok: false, message: acpSlow });
  // Said once, asked once, and no program started for it.
  expect(conv(l, slow).turns.flatMap((t) => t.items).filter((i) => i.kind === 'note' && i.text === acpSlow)).toHaveLength(1);
  expect([asked(e, 'session/load'), started.length]).toEqual([1, 1]);
  // Another conversation on the same program isn't touched.
  const other = await thread(l);
  await l.send(other, 'hello');
  await until(() => idle(conv(l, other)));
  expect([shape(conv(l, other)), started.length]).toEqual([[['done', ['user:done', 'agent:done']]], 1]);
  // When the program starts again, for whatever reason, it is tried again.
  kill();
  await until(() => started.length === 2 && asked(e, 'session/load') >= 2);
});

test("a tab kept from before, with an agy that can't load: it says the conversation ended, and the program goes", async () => {
  const e = env();
  const [id = ''] = await sessions(e, 1);
  const { l, started } = link({ ...e, FAKE_ACP_NO_LOAD: '1' });
  expect(await l.openThread(id, '/p')).toEqual({ ok: false, message: acpEnded });
  await exited(started[0]);
  expect([l.state, l.loaded(id), started.length]).toEqual([{ kind: 'off' }, false, 1]);
  expect(conv(l, id).turns[0]?.items[0]).toMatchObject({ kind: 'note', text: acpEnded });
});

test("no agy: the tab says so, and it doesn't try again on its own, nor when its host lists", async () => {
  const { l, started } = link(env(false));
  expect(await l.openThread('s1', '/p')).toEqual({ ok: false, message: agentMissingMessage('agy', 'This Mac') });
  expect(l.state).toEqual({ kind: 'down', message: "Antigravity (agy) isn't installed on This Mac. Install it from the Host menu, then try again.", retrying: false, words: null });
  l.hostUp();
  await new Promise((r) => setTimeout(r, 300));
  expect(started).toHaveLength(1);
  // A prompt tries again (the person may have installed it).
  expect((await l.send('s1', 'hello')).ok).toBe(false);
  expect(started).toHaveLength(2);
});

test('a new tab that found no agy leaves the link off', async () => {
  const { l } = link(env(false));
  expect(await l.startThread('/p')).toEqual({ ok: false, message: agentMissingMessage('agy', 'This Mac') });
  expect(l.state).toEqual({ kind: 'off' });
});

test('an agy that keeps crashing is started again later each time, not at once', async () => {
  const e = env();
  const [id = ''] = await sessions(e, 1);
  const delays: number[] = [];
  // Each retry runs at once, its delay noted, four times.
  const { l, until } = link({ ...e, FAKE_ACP_EXIT_ON: 'session/load' }, (ms, f) => {
    delays.push(ms);
    if (delays.length > 4) return () => undefined;
    const t = setTimeout(f, 10);
    return () => { clearTimeout(t); };
  });
  void l.openThread(id, '/p');
  await until(() => delays.length > 4, 15_000);
  expect(delays.slice(0, 5)).toEqual([0, 1000, 2000, 4000, 8000]);
  expect(l.state).toMatchObject({ kind: 'down', message: 'Antigravity stopped: agy exited with 3: fake agy: crashed on session/load', retrying: true });
  l.closeThread(id);
  expect(l.state).toEqual({ kind: 'off' });
}, 20_000);

test('a tab closed while its program starts, then another opened: the other starts afresh', async () => {
  const e = env();
  const [a = '', b = ''] = await sessions(e, 2);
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

test("the last tab closed while a new one starts: the new one's start goes on", async () => {
  const { l } = link(env());
  const a = await thread(l);
  const b = l.startThread('/p');
  l.closeThread(a);
  expect((await b).ok).toBe(true);
  expect(l.state.kind).toBe('on');
});

test("a session agy won't start leaves no program running for nothing", async () => {
  const { l, started } = link({ ...env(), FAKE_ACP_REFUSE: 'session/new' });
  expect(await l.startThread('/p')).toEqual({ ok: false, message: "Antigravity couldn't start a conversation: session/new refused" });
  await exited(started[0]);
  expect(l.state).toEqual({ kind: 'off' });
});

test('a tab closed while its turn runs, others open: the turn is cancelled, not left to run unseen', async () => {
  const e = env();
  const { l, until } = link(e);
  const a = await thread(l);
  await thread(l);
  await l.send(a, 'slow');
  await until(() => ticking(conv(l, a)));
  l.closeThread(a);
  for (let i = 0; i < 20 && asked(e, 'session/cancel') === 0; i++) await new Promise((r) => setTimeout(r, 50));
  expect(asked(e, 'session/cancel')).toBe(1);
});

test("a tab kept from before: its session loaded in its folder on a new program, with agy's record", async () => {
  const e = env();
  const one = link(e);
  const id = await thread(one.l);
  await one.l.send(id, 'hello');
  await one.until(() => idle(conv(one.l, id)));
  one.l.close();
  const two = link(e);
  expect(two.l.loaded(id)).toBe(false);
  expect(await two.l.openThread(id, '/p/again')).toEqual({ ok: true, value: null });
  expect(shape(conv(two.l, id))).toEqual([['done', ['user:done', 'agent:done']]]);
  expect(two.l.loaded(id)).toBe(true);
  expect(readFileSync(e.FAKE_ACP_LOG ?? '', 'utf8')).toContain(`"method":"session/load","params":{"sessionId":"${id}","cwd":"/p/again","mcpServers":[]}`);
  expect((await two.l.openThread('no-such-session', '/p')).ok).toBe(false);
  expect(conv(two.l, 'no-such-session').turns[0]?.items[0]).toMatchObject({ kind: 'note', error: true });
  // One it couldn't open isn't over: the next prompt tries again.
  expect(await two.l.send('no-such-session', 'hello')).toMatchObject({ ok: false, message: "Antigravity couldn't open the conversation again: no session no-such-session" });
});

describe('Start Again', () => {
  test('an agy that never answers a stop: the tab is stuck; Start Again ends that program, and the conversation goes on on a new one', async () => {
    const e = env();
    const { l, until, started } = link(e, realLater, { stopMs: 150 });
    const id = await thread(l);
    const other = await thread(l);
    await l.send(id, 'stuck');
    await until(() => ticking(conv(l, id)) || conv(l, id).turns.length > 0);
    expect(l.stuck(id)).toBeNull();
    await l.interrupt(id);
    await until(() => idle(conv(l, id)));
    expect([l.stuck(id), l.stuck(other), l.stuck('no-such')]).toEqual(['held', null, null]);
    expect(await l.send(id, 'hello')).toMatchObject({ ok: false, busy: true });
    const gone = exited(started[0]);
    l.restart();
    await gone;
    // Both loaded on the new program (`loaded` stays: their record was in before).
    await until(() => l.state.kind === 'on' && started.length === 2 && asked(e, 'session/load') === 2);
    expect(l.stuck(id)).toBeNull();
    expect((await l.send(id, 'hello')).ok).toBe(true);
    await until(() => idle(conv(l, id)) && conv(l, id).turns.at(-1)?.items.some((i) => i.kind === 'agent') === true);
  });

  test('a load that timed out: stuck, and Start Again loads it again; timed out again, the tab is told it is stuck again', async () => {
    const e = env();
    const [slow = ''] = await sessions(e, 1);
    const silent: Record<string, string> = { ...e, FAKE_ACP_SILENT: 'session/load' };
    const { l, until, started } = link(silent, realLater, { loadMs: 200 });
    let told = 0;
    const tell = l.onChanged;
    l.onChanged = (id) => { if (id === slow) told += 1; tell(id); };
    expect(await l.openThread(slow, '/p')).toEqual({ ok: false, message: acpSlow });
    expect(l.stuck(slow)).toBe('slow');
    l.restart();
    expect(l.stuck(slow)).toBeNull();
    // The same note is there already: the tab is told all the same.
    const before = told;
    await until(() => l.stuck(slow) === 'slow' && started.length === 2);
    expect(told).toBeGreaterThan(before);
    expect(conv(l, slow).turns.flatMap((t) => t.items).filter((i) => i.kind === 'note' && i.text === acpSlow)).toHaveLength(1);
    // agy answers loads again; another program is needed to ask.
    delete silent.FAKE_ACP_SILENT;
    l.restart();
    await until(() => started.length === 3 && asked(e, 'session/load') === 3 && l.state.kind === 'on' && l.stuck(slow) === null);
  });

  test('Start Again while a program starts does nothing more: that start is the new program', async () => {
    const e = env();
    const [id = ''] = await sessions(e, 1);
    unlinkSync(join(e.HOME ?? '', 'bin/agy'));
    const { l, started } = link(e);
    expect((await l.openThread(id, '/p')).ok).toBe(false);
    install(e.HOME ?? '');
    // A prompt tries again, and finds it: while that starts, Start Again leaves it be.
    const send = l.send(id, 'hello');
    expect(l.state.kind).toBe('starting');
    l.restart();
    expect([await send, started.length, l.stuck(id)]).toMatchObject([{ ok: true }, 2, null]);
  });

  test('no agy, then agy installed: the tab is stuck till Start Again finds it, and the host is told each time', async () => {
    const e = env(false);
    const { l, until, found, started } = link(e);
    expect((await l.openThread('s1', '/p')).ok).toBe(false);
    expect([l.stuck('s1'), found]).toEqual(['missing', [false]]);
    install(e.HOME ?? '');
    l.restart();
    await until(() => l.state.kind === 'on');
    expect([l.stuck('s1'), found, started.length]).toEqual([null, [false, true], 2]);
  });

  test('a turn running in another tab is cut off, then loaded as agy has it; with no tab left, nothing is started', async () => {
    const e = env();
    const { l, until, started } = link(e);
    const a = await thread(l);
    const b = await thread(l);
    await l.send(b, 'slow');
    await until(() => ticking(conv(l, b)));
    l.restart();
    expect([conv(l, b).turns.at(-1)?.state, conv(l, a).turns.at(-1)?.state]).toEqual(['cutOff', undefined]);
    await until(() => l.state.kind === 'on' && started.length === 2 && asked(e, 'session/load') === 2);
    // agy's record of it is loaded in place of what the app had.
    await until(() => idle(conv(l, b)));
    l.closeThread(a);
    l.closeThread(b);
    expect(l.state).toEqual({ kind: 'off' });
    l.restart();
    expect([l.state, started.length]).toEqual([{ kind: 'off' }, 2]);
  });

  test("on an agy that can't load sessions, starting again ends its conversations, and nothing is started for them", async () => {
    const e = { ...env(), FAKE_ACP_NO_LOAD: '1' };
    const { l, started } = link(e);
    const id = await thread(l);
    const gone = exited(started[0]);
    l.restart();
    await gone;
    expect([l.overWhy(id), l.state, started.length]).toEqual([acpEnded, { kind: 'off' }, 1]);
    expect(conv(l, id).turns.at(-1)?.items.at(-1)).toMatchObject({ kind: 'note', text: acpEnded });
  });
});
