// The Codex client against the fake app-server (test/support/fake-codex.mjs), started as the
// app starts the real one: the launch script, which finds `codex` on PATH. HOME is the test's
// own, so no shell setup of the user's runs, and nothing reaches ~/.codex.

import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { agentLaunch } from '../../src/core/agent-launch';
import { applyEvents, emptyConversation, type Conversation, type ConversationEvent, type Waiting } from '../../src/core/conversation';
import { codexProtocolVersion } from '../../src/core/codex-events';
import { CodexClient } from '../../src/host/codex-client';
import { start } from '../../src/host/process';

const fake = join(import.meta.dirname, '../support/fake-codex.mjs');
const side = { folder: '.config/zellij-manager-test', webPort: null, writtenBy: 'Tessera test' };
const dirs: string[] = [];
const clients: CodexClient[] = [];

afterEach(() => {
  for (const c of clients.splice(0)) c.close();
  // A program just stopped may still be writing in its HOME: rm tries again (ENOTEMPTY).
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
});

/**
 * A HOME with a `codex` on PATH that runs the fake (or `script`), keeping its threads in one
 * file. Node is linked into its bin rather than node's own folder put on PATH, where npm puts a
 * real `codex`.
 */
function place(withCodex = true, script = `exec node ${JSON.stringify(fake)} "$@"`) {
  const home = mkdtempSync(join(tmpdir(), 'tessera-codex-'));
  dirs.push(home);
  writeFileSync(join(home, '.zshrc'), '');
  const bin = join(home, 'bin');
  mkdirSync(bin);
  symlinkSync(process.execPath, join(bin, 'node'));
  if (withCodex) {
    writeFileSync(join(bin, 'codex'), `#!/bin/sh\n${script}\n`);
    chmodSync(join(bin, 'codex'), 0o755);
  }
  const env: Record<string, string> = {
    HOME: home, LANG: 'en_US.UTF-8', PATH: `${bin}:/usr/bin:/bin`,
    FAKE_CODEX_STATE: join(home, 'threads.json'), FAKE_CODEX_LOG: join(home, 'codex.log'),
  };
  return { home, bin, env };
}

const deps = { appVersion: '1.0.0', place: 'This Mac', conversation: () => null, log: () => undefined };

/** A client, and the conversations its events make, by thread. */
async function connect(env: Record<string, string>) {
  const conversations = new Map<string, Conversation>();
  const seen: ConversationEvent[] = [];
  const watchers: (() => void)[] = [];
  const child = start('/bin/sh', ['-c', agentLaunch(side, 'codex', { places: [] })], env);
  const r = await CodexClient.connect(child, { appVersion: '1.0.0', place: 'This Mac', conversation: (t) => conversations.get(t) ?? null, log: () => undefined });
  if (!r.ok) throw new Error(r.message);
  const client = r.value;
  clients.push(client);
  client.onEvents = (threadId, events) => {
    seen.push(...events);
    conversations.set(threadId, applyEvents(conversations.get(threadId) ?? emptyConversation, events));
    for (const w of watchers.slice()) w();
  };
  /** Waits until `ok` holds for the thread's conversation. */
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
  return { client, conversations, seen, until };
}

const ended = (c: Conversation) => c.turns.length > 0 && c.turns.every((t) => t.state !== 'running');
const asking = (c: Conversation) => c.waiting.length > 0;
const shape = (c: Conversation) => c.turns.map((t) => [t.state, t.items.map((i) => `${i.kind}:${i.status}:${'text' in i ? i.text : i.kind === 'command' ? i.output : ''}`)]);

async function thread(client: CodexClient, cwd = '/p') {
  const t = await client.startThread(cwd);
  if (!t.ok) throw new Error(t.message);
  return t.value.threadId;
}

describe('the Codex client, against the fake app-server', () => {
  test('it starts through the launch script, which found codex; initialize gives the version', async () => {
    const p = place();
    const { client } = await connect(p.env);
    expect([client.path, client.version, client.closed]).toEqual([join(p.bin, 'codex'), codexProtocolVersion, false]);
  });

  test('a turn streamed and completed', async () => {
    const { client, until } = await connect(place().env);
    const id = await thread(client);
    const turn = await client.send(id, 'hello', null);
    expect(turn.ok).toBe(true);
    const c = await until(id, ended);
    expect(shape(c)).toEqual([['done', ['user:done:hello', 'agent:done:Hello from the fake.']]]);
    expect(c.turns[0]?.id).toBe(turn.ok ? turn.value : '');
  });

  test('an approval answered: Approve runs it, Deny does not; each question is resolved', async () => {
    const { client, until } = await connect(place().env);
    const id = await thread(client);
    await client.send(id, 'run: touch yes', null);
    let w: Waiting | undefined = (await until(id, asking)).waiting[0];
    expect(w?.ask).toEqual({ kind: 'command', command: 'touch yes', cwd: '/p', reason: null, network: null });
    expect(client.answer(w?.key ?? '', w?.approve)).toBe(true);
    // Answered once only.
    expect(client.answer(w?.key ?? '', w?.approve)).toBe(false);
    await until(id, (c) => ended(c) && c.waiting.length === 0);
    await client.send(id, 'run: touch no', null);
    w = (await until(id, asking)).waiting[0];
    client.answer(w?.key ?? '', w?.deny);
    const c = await until(id, (x) => x.turns.length === 2 && ended(x));
    expect(shape(c)).toEqual([
      ['done', ['user:done:run: touch yes', 'command:done:ran touch yes\n', 'agent:done:Ran it.']],
      ['done', ['user:done:run: touch no', 'command:declined:', 'agent:done:Not run.']],
    ]);
    expect(c.waiting).toEqual([]);
  });

  test("a request the app can't answer gets an error answer, and the tab says so", async () => {
    const p = place();
    const { client, until } = await connect(p.env);
    const id = await thread(client);
    await client.send(id, 'ask', null);
    const c = await until(id, ended);
    expect(shape(c)).toEqual([['done', [
      'user:done:ask',
      'note:done:Codex asked a question the app can’t show yet; it was told no answer is coming.',
      'agent:done:No answer.',
    ]]]);
  });

  test('more for a running turn steers it; an interrupt ends it', async () => {
    const { client, until } = await connect(place().env);
    const id = await thread(client);
    const first = await client.send(id, 'slow', null);
    const turnId = first.ok ? first.value : '';
    await until(id, (c) => c.turns[0]?.items.some((i) => i.kind === 'agent' && i.text.startsWith('Tick 1.')) === true);
    expect(await client.send(id, 'faster', turnId)).toEqual({ ok: true, value: turnId });
    expect(await client.interrupt(id, turnId)).toEqual({ ok: true, value: null });
    const c = await until(id, ended);
    expect(c.turns.map((t) => [t.id, t.state])).toEqual([[turnId, 'interrupted']]);
    expect(c.turns[0]?.items.filter((i) => i.kind === 'user').map((i) => ('text' in i ? i.text : ''))).toEqual(['slow', 'faster']);
  });

  test("a thread outlives its process: another resumes it, with Codex's record", async () => {
    const p = place();
    const one = await connect(p.env);
    const id = await thread(one.client);
    await one.client.send(id, 'hello', null);
    await one.until(id, ended);
    const closed = new Promise<string>((resolve) => { one.client.onClose = resolve; });
    one.client.close();
    expect(await closed).toBe('closed');
    const two = await connect(p.env);
    const turns = await two.client.resumeThread(id);
    expect(turns.ok && turns.value.map((t) => [t.state, t.items.map((i) => i.id)])).toEqual([['done', ['item-1', 'item-2']]]);
    expect(await two.client.resumeThread('no-such-thread')).toMatchObject({ ok: false });
  });

  test('an answer meant for another connection reaches nothing', async () => {
    const p = place();
    const one = await connect(p.env);
    const two = await connect(p.env);
    const id = await thread(two.client);
    await two.client.send(id, 'run: true', null);
    const w = (await two.until(id, asking)).waiting[0];
    expect(w).toBeDefined();
    expect(one.client.answer(w?.key ?? '', w?.approve)).toBe(false);
    expect(one.client.answer(w?.key.replace(/^[^-]+/, 'ffffff') ?? '', w?.approve)).toBe(false);
    expect(two.client.answer(w?.key ?? '', w?.approve)).toBe(true);
  });

  test('when the process goes, what waited fails with why, and the owner hears it', async () => {
    const p = place();
    const { client } = await connect({ ...p.env, FAKE_CODEX_SILENT: 'thread/resume' });
    const id = await thread(client);
    const why = new Promise<string>((resolve) => { client.onClose = resolve; });
    const waiting = client.resumeThread(id);
    killGroup(client);
    expect(await waiting).toEqual({ ok: false, message: "Codex couldn't open the conversation again: codex was ended (SIGKILL)" });
    expect(await why).toBe('codex was ended (SIGKILL)');
    expect(client.closed).toBe(true);
    expect(await client.send(id, 'again', null)).toMatchObject({ ok: false });
  });

  test('a codex that fails as it starts: its exit and last words, not that its output closed', async () => {
    const child = start('/bin/sh', ['-c', agentLaunch(side, 'codex', { places: [] })], place(true, 'echo "env: node: No such file or directory" >&2; exit 127').env);
    expect(await CodexClient.connect(child, deps)).toEqual({ ok: false, message: 'codex exited with 127: env: node: No such file or directory', lastWords: 'env: node: No such file or directory' });
  });

  test("codex not found: it says so, and doesn't start", async () => {
    const child = start('/bin/sh', ['-c', agentLaunch(side, 'codex', { places: [] })], place(false).env);
    expect(await CodexClient.connect(child, deps)).toEqual({ ok: false, message: "Codex (codex) isn't installed on This Mac. Install it from the Host menu, then try again.", lastWords: null });
  });

  test("a launch that never gets as far as codex is given up on, and ended", async () => {
    const child = start('/bin/sh', ['-c', 'sleep 30'], place().env);
    const exited = new Promise<unknown>((resolve) => { child.once('exit', (code, signal) => { resolve(signal ?? code); }); });
    expect(await CodexClient.connect(child, { ...deps, startMs: 300 })).toEqual({ ok: false, message: "codex didn't start in 0.3 s", lastWords: null });
    expect(await exited).toBe('SIGTERM');
  });
});

/** Ends the launch script's process group (codex's) at once. */
function killGroup(c: CodexClient): void {
  const pid = (c as unknown as { process: { child: { pid?: number } } }).process.child.pid;
  if (pid === undefined || pid <= 1) throw new Error('no pid');
  process.kill(-pid, 'SIGKILL');
}
