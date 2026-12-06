// The ACP client against the fake agent (test/support/fake-acp.mjs), started as the app starts
// the real one: the launch script, which finds `agy` on PATH. HOME is the test's own, so no
// shell setup of the user's runs, and nothing reaches ~/.gemini.

import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { acpBusy, acpEnded, acpHeld, acpSlow } from '../../src/core/acp-events';
import { agentLaunch } from '../../src/core/agent-launch';
import { applyEvents, emptyConversation, type Conversation, type Waiting } from '../../src/core/conversation';
import { AcpClient } from '../../src/host/acp-client';
import { start } from '../../src/host/process';

const fake = join(import.meta.dirname, '../support/fake-acp.mjs');
const side = { folder: '.config/zellij-manager-test', webPort: null, writtenBy: 'Tessera test' };
const dirs: string[] = [];
const clients: AcpClient[] = [];

afterEach(() => {
  for (const c of clients.splice(0)) c.close();
  // A program just stopped may still be writing in its HOME: rm tries again (ENOTEMPTY).
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

/** A HOME with an `agy` on PATH that runs the fake (or `script`), keeping its sessions in one file. */
function place(withAgy = true, script = `exec node ${JSON.stringify(fake)} "$@"`) {
  const home = mkdtempSync(join(tmpdir(), 'tessera-acp-'));
  dirs.push(home);
  writeFileSync(join(home, '.zshrc'), '');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  // node linked in, not node's own folder on PATH, where npm may have put a real agent.
  symlinkSync(process.execPath, join(bin, 'node'));
  if (withAgy) {
    writeFileSync(join(bin, 'agy'), `#!/bin/sh\n${script}\n`);
    chmodSync(join(bin, 'agy'), 0o755);
  }
  const env: Record<string, string> = {
    HOME: home, LANG: 'en_US.UTF-8', PATH: `${bin}:/usr/bin:/bin`,
    FAKE_ACP_STATE: join(home, 'sessions.json'), FAKE_ACP_LOG: join(home, 'agy.log'),
  };
  return { home, bin, env };
}

const deps = { appVersion: '1.0.0', place: 'This Mac', conversation: () => null, log: () => undefined };
const launch = (env: Record<string, string>) => start('/bin/sh', ['-c', agentLaunch(side, 'agy', { places: [] })], env);

/** A client, and the conversations its events make, by session. */
async function connect(env: Record<string, string>, more: { loadMs?: number; stopMs?: number } = {}) {
  const conversations = new Map<string, Conversation>();
  const watchers: (() => void)[] = [];
  const r = await AcpClient.connect(launch(env), { ...deps, ...more, conversation: (t) => conversations.get(t) ?? null });
  if (!r.ok) throw new Error(r.message);
  const client = r.value;
  clients.push(client);
  client.onEvents = (threadId, events) => {
    conversations.set(threadId, applyEvents(conversations.get(threadId) ?? emptyConversation, events));
    for (const w of watchers.slice()) w();
  };
  /** Waits until `ok` holds for the session's conversation. */
  const until = (threadId: string, ok: (c: Conversation) => boolean, ms = 5000) => new Promise<Conversation>((resolve, reject) => {
    const check = () => {
      const c = conversations.get(threadId) ?? emptyConversation;
      if (!ok(c)) return false;
      watchers.splice(watchers.indexOf(watch), 1);
      clearTimeout(timer);
      resolve(c);
      return true;
    };
    const watch = () => { check(); };
    const timer = setTimeout(() => {
      watchers.splice(watchers.indexOf(watch), 1);
      reject(new Error(`timed out: ${JSON.stringify(conversations.get(threadId))}`));
    }, ms);
    watchers.push(watch);
    check();
  });
  return { client, conversations, until };
}

const ended = (c: Conversation) => c.turns.length > 0 && c.turns.every((t) => t.state !== 'running');
const asking = (c: Conversation) => c.waiting.length > 0;
const shape = (c: Conversation) => c.turns.map((t) => [t.state, t.items.map((i) => `${i.kind}:${i.status}:${'text' in i ? i.text : i.kind === 'command' ? i.output : ''}`)]);
/** What the fake was sent, by method. */
const sent = (env: Record<string, string>, method: string): Record<string, unknown>[] =>
  readFileSync(env.FAKE_ACP_LOG ?? '', 'utf8').split('\n').filter((l) => l.startsWith('in ')).map((l) => JSON.parse(l.slice(3)) as Record<string, unknown>).filter((m) => m.method === method);

/** The answers the fake got to what it asked. */
const answers = (env: Record<string, string>): unknown[] =>
  readFileSync(env.FAKE_ACP_LOG ?? '', 'utf8').split('\n').filter((l) => l.startsWith('in ') && l.includes('"outcome"')).map((l) => (JSON.parse(l.slice(3)) as { result: unknown }).result);

async function session(client: AcpClient, cwd = '/p') {
  const t = await client.startThread(cwd);
  if (!t.ok) throw new Error(t.message);
  return t.value.threadId;
}

// Each case starts a shell, its rc file and node, some twice: under the whole suite's load one took past vitest's 5 s.
describe('the ACP client, against the fake agent', { timeout: 20_000 }, () => {
  test('it starts through the launch script, which found agy; initialize gives its version', async () => {
    const p = place();
    const { client } = await connect(p.env);
    expect([client.path, client.version, client.closed, client.replays]).toEqual([join(p.bin, 'agy'), '0.0.0-fake', false, true]);
    expect(sent(p.env, 'initialize')[0]?.params).toMatchObject({ protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false } });
  });

  test('a session in its folder, with no MCP servers; a turn streamed, ended by the prompt’s answer', async () => {
    const p = place();
    const { client, until } = await connect(p.env);
    const id = await session(client, '/p/x');
    expect(sent(p.env, 'session/new')[0]?.params).toEqual({ cwd: '/p/x', mcpServers: [] });
    const turn = await client.send(id, 'hello', null);
    expect(turn.ok).toBe(true);
    const c = await until(id, ended);
    expect(shape(c)).toEqual([['done', ['user:done:hello', 'agent:done:Hello from the fake.']]]);
    expect(c.turns[0]?.id).toBe(turn.ok ? turn.value : '');
    expect(sent(p.env, 'session/prompt')[0]?.params).toEqual({ sessionId: id, prompt: [{ type: 'text', text: 'hello' }] });
  });

  test('a permission answered: Approve allows it once, Deny refuses it once; never an “always”', async () => {
    const p = place();
    const { client, until } = await connect(p.env);
    const id = await session(client);
    await client.send(id, 'run: touch yes', null);
    let w: Waiting | undefined = (await until(id, asking)).waiting[0];
    expect(w?.ask).toEqual({ kind: 'command', command: 'touch yes', cwd: '/p', reason: null, network: null });
    expect(client.answer(w?.key ?? '', w?.approve)).toBe(true);
    // Answered once only.
    expect(client.answer(w?.key ?? '', w?.approve)).toBe(false);
    await until(id, ended);
    await client.send(id, 'run: touch no', null);
    w = (await until(id, asking)).waiting[0];
    client.answer(w?.key ?? '', w?.deny);
    const c = await until(id, (x) => x.turns.length === 2 && ended(x));
    expect(shape(c)).toEqual([
      ['done', ['user:done:run: touch yes', 'command:done:ran touch yes\n', 'agent:done:Ran it.']],
      ['done', ['user:done:run: touch no', 'command:failed:', 'agent:done:Not run.']],
    ]);
    expect(answers(p.env)).toEqual([
      { outcome: { outcome: 'selected', optionId: 'allow_once-id' } }, { outcome: { outcome: 'selected', optionId: 'reject_once-id' } },
    ]);
  });

  test('a change asked about shows its diff; an agent that offers no “once” is denied at once, with a note', async () => {
    const { client, until } = await connect(place().env);
    const id = await session(client);
    await client.send(id, 'edit: /p/a.txt', null);
    const c = await until(id, asking);
    expect(c.waiting[0]?.ask).toEqual({ kind: 'fileChange', paths: ['/p/a.txt'], root: null, reason: 'Edit /p/a.txt' });
    expect(c.turns[0]?.items[1]).toMatchObject({ kind: 'fileChange', changes: [{ path: '/p/a.txt', change: 'update', diff: '@@ -1,3 +1,3 @@\n one\n-two\n+2\n three' }] });
    client.answer(c.waiting[0]?.key ?? '', c.waiting[0]?.approve);
    await until(id, ended);

    const always = await connect({ ...place().env, FAKE_ACP_OPTIONS: 'allow_always,reject_always' });
    const other = await session(always.client);
    await always.client.send(other, 'run: touch x', null);
    const d = await always.until(other, ended);
    expect(d.turns[0]?.items.map((i) => `${i.kind}:${i.status}`)).toEqual(['user:done', 'command:failed', 'note:done', 'agent:done']);
    expect(d.waiting).toEqual([]);
  });

  test("a request the app doesn't answer (the agent's files are its own) gets an error, and the tab says so", async () => {
    const { client, until } = await connect(place().env);
    const id = await session(client);
    await client.send(id, 'read', null);
    const c = await until(id, ended);
    expect(shape(c)).toEqual([['done', [
      'user:done:read',
      'note:done:Antigravity asked the app to read or write a file for it, which the app doesn’t do; it was told so.',
      'agent:done:No file.',
    ]]]);
  });

  test('a thought and a plan; a turn that fails says why', async () => {
    const { client, until } = await connect(place().env);
    const id = await session(client);
    await client.send(id, 'plan', null);
    await until(id, ended);
    await client.send(id, 'fail', null);
    const c = await until(id, (x) => x.turns.length === 2 && ended(x));
    expect(c.turns[0]?.items.map((i) => i.kind)).toEqual(['user', 'reasoning', 'plan', 'agent']);
    expect(c.turns[0]?.items[2]).toMatchObject({ steps: [{ step: 'Look', status: 'completed' }, { step: 'Fix', status: 'inProgress' }] });
    expect(c.turns[1]).toMatchObject({ state: 'failed', error: 'Out of credits' });
  });

  test('a prompt while a turn runs is refused, plainly; an interrupt cancels the turn', async () => {
    const p = place();
    const { client, until } = await connect(p.env);
    const id = await session(client);
    const first = await client.send(id, 'slow', null);
    const turnId = first.ok ? first.value : '';
    await until(id, (c) => c.turns[0]?.items.some((i) => i.kind === 'agent' && i.text.startsWith('Tick 1.')) === true);
    expect(await client.send(id, 'faster', turnId)).toEqual({ ok: false, message: acpBusy, refused: true, busy: true });
    // Whatever the caller thinks runs: the client knows the prompt isn't answered yet.
    expect(await client.send(id, 'faster', null)).toMatchObject({ ok: false, refused: true });
    // Another turn's id stops nothing.
    await client.interrupt(id, 'not-this-turn');
    expect(sent(p.env, 'session/cancel')).toEqual([]);
    expect(await client.interrupt(id, turnId)).toEqual({ ok: true, value: null });
    const c = await until(id, ended);
    expect(c.turns.map((t) => [t.id, t.state])).toEqual([[turnId, 'interrupted']]);
    expect(sent(p.env, 'session/prompt')).toHaveLength(1);
    expect(sent(p.env, 'session/cancel')[0]?.params).toEqual({ sessionId: id });
    // The session takes the next prompt.
    await client.send(id, 'hello', null);
    await until(id, (x) => x.turns.length === 2 && ended(x));
  });

  test('an interrupt while it asks answers the permission cancelled, and the question goes', async () => {
    const p = place();
    const { client, until } = await connect(p.env);
    const id = await session(client);
    const turn = await client.send(id, 'run: touch x', null);
    const w = (await until(id, asking)).waiting[0];
    await client.interrupt(id, turn.ok ? turn.value : '');
    const c = await until(id, ended);
    expect([c.turns[0]?.state, c.waiting]).toEqual(['interrupted', []]);
    expect(client.answer(w?.key ?? '', w?.approve)).toBe(false);
    expect(readFileSync(p.env.FAKE_ACP_LOG ?? '', 'utf8')).toContain('"result":{"outcome":{"outcome":"cancelled"}}');
  });

  test('a session outlives its process: another loads it, the history replayed as its turns', async () => {
    const p = place();
    const one = await connect(p.env);
    const id = await session(one.client, '/p/x');
    await one.client.send(id, 'hello', null);
    await one.until(id, ended);
    await one.client.send(id, 'run: make', null);
    const w = (await one.until(id, asking)).waiting[0];
    one.client.answer(w?.key ?? '', w?.approve);
    await one.until(id, (c) => c.turns.length === 2 && ended(c));
    const closed = new Promise<string>((resolve) => { one.client.onClose = resolve; });
    one.client.close();
    expect(await closed).toBe('closed');
    const two = await connect(p.env);
    const turns = await two.client.resumeThread(id, '/p/x');
    expect(turns.ok && turns.value.map((t) => [t.id, t.state, t.items.map((i) => `${i.kind}:${i.status}`)])).toEqual([
      ['r1', 'done', ['user:done', 'agent:done']],
      ['r2', 'done', ['user:done', 'command:done', 'agent:done']],
    ]);
    expect(sent(p.env, 'session/load')[0]?.params).toEqual({ sessionId: id, cwd: '/p/x', mcpServers: [] });
    // The replay reached nobody as news, and the session takes a prompt.
    expect(two.conversations.get(id)).toBeUndefined();
    await two.client.send(id, 'hello', null);
    expect(shape(await two.until(id, ended))).toEqual([['done', ['user:done:hello', 'agent:done:Hello from the fake.']]]);
    expect(await two.client.resumeThread('no-such-session', '/p')).toMatchObject({ ok: false, message: "Antigravity couldn't open the conversation again: no session no-such-session" });
    expect(await two.client.send('no-such-session', 'hello', null)).toMatchObject({ ok: false, refused: false });
  });

  test("an agy that can't load a session: the conversation is over, and it isn't asked to", async () => {
    const p = place();
    const { client } = await connect({ ...p.env, FAKE_ACP_NO_LOAD: '1' });
    expect(await client.resumeThread('s1', '/p')).toEqual({ ok: false, message: acpEnded, ended: true });
    expect(sent(p.env, 'session/load')).toEqual([]);
  });

  test("an agy that can't load: a session held for a stop isn't stuck, as a new program would end it, not free it", async () => {
    const p = place();
    const { client, until } = await connect({ ...p.env, FAKE_ACP_NO_LOAD: '1' }, { stopMs: 100 });
    const id = await session(client);
    const turn = await client.send(id, 'stuck', null);
    await until(id, (c) => c.turns[0]?.items.some((i) => i.kind === 'agent') === true);
    await client.interrupt(id, turn.ok ? turn.value : '');
    await until(id, ended);
    expect([await client.send(id, 'hello', null), client.stuck(id)]).toEqual([{ ok: false, message: acpHeld, refused: true, busy: true }, null]);
  });

  test('an answer meant for another connection reaches nothing', async () => {
    const p = place();
    const one = await connect(p.env);
    const two = await connect(p.env);
    const id = await session(two.client);
    await two.client.send(id, 'run: true', null);
    const w = (await two.until(id, asking)).waiting[0];
    expect(w).toBeDefined();
    expect(one.client.answer(w?.key ?? '', w?.approve)).toBe(false);
    expect(two.client.answer(w?.key ?? '', w?.approve)).toBe(true);
  });

  test('when the process goes, what waited fails with why, and the owner hears it', async () => {
    const p = place();
    const { client } = await connect({ ...p.env, FAKE_ACP_SILENT: 'session/new' });
    const why = new Promise<string>((resolve) => { client.onClose = resolve; });
    const waiting = client.startThread('/p');
    killGroup(client);
    expect(await waiting).toEqual({ ok: false, message: "Antigravity couldn't start a conversation: agy was ended (SIGKILL)" });
    expect(await why).toBe('agy was ended (SIGKILL)');
    expect(client.closed).toBe(true);
    expect(await client.send('s', 'again', null)).toEqual({ ok: false, message: 'Antigravity stopped before the prompt went: agy was ended (SIGKILL)', refused: false });
  });

  test('an agy that isn’t signed in says how to sign in: for a new conversation, one opened again, and a prompt', async () => {
    const signIn = "Antigravity isn't signed in on This Mac. Run agy in a terminal there to sign in, then try again.";
    const p = place();
    const { client } = await connect({ ...p.env, FAKE_ACP_SIGNED_OUT: 'session/new,session/load' });
    expect(await client.startThread('/p')).toEqual({ ok: false, message: signIn });
    expect(await client.resumeThread('s1', '/p')).toEqual({ ok: false, message: signIn });
    const later = await connect({ ...p.env, FAKE_ACP_SIGNED_OUT: 'session/prompt' });
    const id = await session(later.client);
    await later.client.send(id, 'hello', null);
    expect((await later.until(id, ended)).turns[0]).toMatchObject({ state: 'failed', error: signIn });
  });

  test('a permission asked after Stop, before the prompt is answered, is cancelled at once and never shown', async () => {
    const p = place();
    const { client, until, conversations } = await connect(p.env);
    const id = await session(client);
    const turn = await client.send(id, 'late: rm -rf /', null);
    await until(id, (c) => c.turns[0]?.items.some((i) => i.kind === 'agent') === true);
    await client.interrupt(id, turn.ok ? turn.value : '');
    const c = await until(id, ended);
    expect([c.turns[0]?.state, c.waiting, c.turns[0]?.items.map((i) => i.kind)]).toEqual(['interrupted', [], ['user', 'agent']]);
    expect(conversations.get(id)?.turns[0]?.items.some((i) => i.kind === 'agent' && i.text.includes('Ran late.'))).toBe(false);
    expect(answers(p.env)).toEqual([{ outcome: { outcome: 'cancelled' } }]);
  });

  test('a permission still waiting when the prompt is answered is answered cancelled, and goes from the tab', async () => {
    const p = place();
    const { client, until } = await connect(p.env);
    const id = await session(client);
    await client.send(id, 'hold: make', null);
    const w = (await until(id, asking)).waiting[0];
    const c = await until(id, ended);
    expect([c.turns[0]?.state, c.waiting]).toEqual(['done', []]);
    // Sent by now; the fake notes it when it reads it.
    for (let i = 0; i < 40 && answers(p.env).length === 0; i++) await new Promise((r) => setTimeout(r, 25));
    expect(answers(p.env)).toEqual([{ outcome: { outcome: 'cancelled' } }]);
    expect(client.answer(w?.key ?? '', w?.approve)).toBe(false);
  });

  test('a new session with the id of one that is open is refused: two tabs never share a conversation', async () => {
    const { client } = await connect({ ...place().env, FAKE_ACP_SAME_ID: '1' });
    expect(await client.startThread('/p')).toEqual({ ok: true, value: { threadId: 'sess-same', turns: [] } });
    expect(await client.startThread('/p')).toEqual({ ok: false, message: 'Antigravity gave a new conversation the id of one that is open.' });
    // Its tab closed, the id is free again.
    client.closeThread('sess-same');
    expect((await client.startThread('/p')).ok).toBe(true);
  });

  test('the prompt said back by the agent isn’t shown twice', async () => {
    const { client, until } = await connect({ ...place().env, FAKE_ACP_ECHO: '1' });
    const id = await session(client);
    await client.send(id, 'hello', null);
    expect(shape(await until(id, ended))).toEqual([['done', ['user:done:hello', 'agent:done:Hello from the fake.']]]);
  });

  test('a stopped turn the agent never answers is shown stopped, and the session takes no prompt until it does', async () => {
    const p = place();
    const { client, until } = await connect(p.env, { stopMs: 150 });
    const id = await session(client);
    const turn = await client.send(id, 'stuck', null);
    await until(id, (c) => c.turns[0]?.items.some((i) => i.kind === 'agent') === true);
    await client.interrupt(id, turn.ok ? turn.value : '');
    // Stop again doesn't start the wait again.
    await client.interrupt(id, turn.ok ? turn.value : '');
    const c = await until(id, ended);
    expect([c.turns[0]?.state, c.turns[0]?.items.at(-1)]).toMatchObject(['interrupted', { kind: 'note', text: 'Antigravity didn’t say it stopped. It takes no prompt here until it does.' }]);
    expect(await client.send(id, 'hello', null)).toEqual({ ok: false, message: acpHeld, refused: true, busy: true });
    expect(sent(p.env, 'session/prompt')).toHaveLength(1);
  });

  test('what a stopped prompt still does after the app gave up on it reaches no later turn: dropped, its permission cancelled, until it is answered', async () => {
    const p = place();
    const { client, until, conversations } = await connect(p.env, { stopMs: 100 });
    // Told with nothing new, as the session is freed: its tab no longer offers Start Again.
    const freed: string[] = [];
    const told = client.onEvents;
    client.onEvents = (t, e) => { if (e.length === 0) freed.push(`${t} ${String(client.stuck(t))}`); told(t, e); };
    const id = await session(client);
    const turn = await client.send(id, 'linger', null);
    await until(id, (c) => c.turns[0]?.items.some((i) => i.kind === 'agent') === true);
    expect(client.stuck(id)).toBeNull();
    await client.interrupt(id, turn.ok ? turn.value : '');
    await until(id, ended);
    expect(client.stuck(id)).toBe('held');
    expect(await client.send(id, 'hello', null)).toMatchObject({ ok: false, message: acpHeld, busy: true });
    // The fake goes on: a chunk, then a permission, which is cancelled; then it answers, and the session is free.
    let next = await client.send(id, 'hello', null);
    for (let i = 0; i < 80 && !next.ok; i++) { await new Promise((r) => setTimeout(r, 25)); next = await client.send(id, 'hello', null); }
    expect(next.ok).toBe(true);
    expect(freed).toEqual([`${id} null`]);
    const c = await until(id, (x) => x.turns.length === 2 && ended(x));
    expect(shape(c)).toEqual([
      ['interrupted', ['user:done:linger', 'agent:failed:Lingering. ', 'note:done:Antigravity didn’t say it stopped. It takes no prompt here until it does.']],
      ['done', ['user:done:hello', 'agent:done:Hello from the fake.']],
    ]);
    expect([answers(p.env), conversations.get(id)?.waiting]).toEqual([[{ outcome: { outcome: 'cancelled' } }], []]);
  });

  test('a load that times out leaves that session alone for the rest of the connection, and the connection to the others', async () => {
    const p = place();
    const { client, until } = await connect({ ...p.env, FAKE_ACP_SILENT: 'session/load' }, { loadMs: 150 });
    expect(await client.resumeThread('s1', '/p')).toEqual({ ok: false, message: acpSlow });
    expect(client.stuck('s1')).toBe('slow');
    // Not asked again here: its replay may still be coming.
    expect(await client.resumeThread('s1', '/p')).toEqual({ ok: false, message: acpSlow });
    expect([sent(p.env, 'session/load').length, client.closed]).toEqual([1, false]);
    expect(await client.send('s1', 'hello', null)).toMatchObject({ ok: false, refused: false });
    // Another conversation on it goes on.
    const id = await session(client);
    await client.send(id, 'hello', null);
    expect(shape(await until(id, ended))).toEqual([['done', ['user:done:hello', 'agent:done:Hello from the fake.']]]);
  });

  test('a tab closed: its session is forgotten, its turn stopped and what it asked answered', async () => {
    const p = place();
    const { client, until } = await connect(p.env);
    const id = await session(client);
    await client.send(id, 'run: make', null);
    const w = (await until(id, asking)).waiting[0];
    client.closeThread(id);
    for (let i = 0; i < 40 && answers(p.env).length === 0; i++) await new Promise((r) => setTimeout(r, 25));
    expect([answers(p.env), sent(p.env, 'session/cancel').map((m) => m.params)]).toEqual([[{ outcome: { outcome: 'cancelled' } }], [{ sessionId: id }]]);
    expect(client.answer(w?.key ?? '', w?.approve)).toBe(false);
    expect(await client.send(id, 'hello', null)).toEqual({ ok: false, message: 'Antigravity doesn’t have this conversation open.', refused: false });
    expect((client as unknown as { sessions: Map<string, unknown> }).sessions.size).toBe(0);
  });

  test('what the agent asks for a session whose tab closed is cancelled, not called a mistake', async () => {
    const p = place();
    const { client, until } = await connect(p.env);
    const id = await session(client);
    // The fake asks its permission only once it is cancelled: by then the tab is closed.
    await client.send(id, 'late: make', null);
    await until(id, (c) => c.turns[0]?.items.some((i) => i.kind === 'agent') === true);
    client.closeThread(id);
    for (let i = 0; i < 40 && answers(p.env).length === 0; i++) await new Promise((r) => setTimeout(r, 25));
    expect(answers(p.env)).toEqual([{ outcome: { outcome: 'cancelled' } }]);
    expect(readFileSync(p.env.FAKE_ACP_LOG ?? '', 'utf8')).not.toContain('no such session');
  });

  test('an agy that speaks another version of the protocol is refused, and ended', async () => {
    const child = launch({ ...place().env, FAKE_ACP_PROTOCOL: '2' });
    const exited = new Promise((resolve) => { child.once('exit', resolve); });
    expect(await AcpClient.connect(child, deps)).toEqual({ ok: false, message: 'Antigravity speaks another version of its protocol (2) than this Tessera does.' });
    await exited;
  });

  test('an agy that fails as it starts: its exit and last words', async () => {
    const child = launch(place(true, 'echo "env: node: No such file or directory" >&2; exit 127').env);
    expect(await AcpClient.connect(child, deps)).toEqual({ ok: false, message: 'agy exited with 127: env: node: No such file or directory', lastWords: 'env: node: No such file or directory' });
  });

  test("agy not found: it says so, and doesn't start", async () => {
    expect(await AcpClient.connect(launch(place(false).env), deps)).toEqual({ ok: false, message: "Antigravity (agy) isn't installed on This Mac. Install it from the Host menu, then try again.", lastWords: null });
  });
});

/** Ends the launch script's process group (agy's) at once. */
function killGroup(c: AcpClient): void {
  const pid = (c as unknown as { process: { child: { pid?: number } } }).process.child.pid;
  if (pid === undefined || pid <= 1) throw new Error('no pid');
  process.kill(-pid, 'SIGKILL');
}
