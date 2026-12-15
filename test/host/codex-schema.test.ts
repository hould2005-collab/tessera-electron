// What passes between the app and app-server, checked against the JSON schema Codex itself
// generates (`codex app-server generate-json-schema`, 0.136.0-alpha.2, in
// test/fixtures/codex/schema/): what the app's client sends, what the fake app-server sends
// back (so the fake can't drift from the real protocol), and the recordings of the real one.

import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Ajv, type ValidateFunction } from 'ajv';
import { afterAll, describe, expect, test } from 'vitest';
import { agentLaunch } from '../../src/core/agent-launch';
import { applyEvents, emptyConversation, type Conversation } from '../../src/core/conversation';
import { CodexClient } from '../../src/host/codex-client';
import { start } from '../../src/host/process';
import { recording } from '../core/codex-replay';

const schemaDir = join(import.meta.dirname, '../fixtures/codex/schema');
const ajv = new Ajv({ strict: false, allErrors: true, validateFormats: false });
const schemas = new Map<string, ValidateFunction>();
function schema(name: string): ValidateFunction {
  let v = schemas.get(name);
  if (v === undefined) {
    v = ajv.compile(JSON.parse(readFileSync(join(schemaDir, `${name}.json`), 'utf8')) as object);
    schemas.set(name, v);
  }
  return v;
}

/** The schema for the answer to each request, by the request's method. */
const answers: Readonly<Record<string, string>> = {
  initialize: 'InitializeResponse',
  'thread/start': 'ThreadStartResponse',
  'thread/resume': 'ThreadResumeResponse',
  'thread/read': 'ThreadReadResponse',
  // No schema of their own is committed: their thread, all the client reads of them, is a
  // Thread as thread/read's is (its turns given, the schema says, for fork and rollback too).
  'thread/fork': 'ThreadReadResponse',
  'thread/rollback': 'ThreadReadResponse',
  'thread/list': 'ThreadListResponse',
  'turn/start': 'TurnStartResponse',
  'turn/steer': 'TurnSteerResponse',
  'turn/interrupt': 'TurnInterruptResponse',
  'item/commandExecution/requestApproval': 'CommandExecutionRequestApprovalResponse',
  'item/fileChange/requestApproval': 'FileChangeRequestApprovalResponse',
  'item/permissions/requestApproval': 'PermissionsRequestApprovalResponse',
};

type Message = Record<string, unknown>;
interface Problem { side: string; message: string; errors: string }

/**
 * Each message checked: `fromServer` are app-server's, the rest the client's. An answer is
 * checked against the schema for what it answers; an error answer only for its shape.
 */
function check(messages: readonly { fromServer: boolean; msg: Message }[]): { problems: Problem[]; checked: Set<string> } {
  const asked = new Map<string, string>();
  const problems: Problem[] = [];
  const checked = new Set<string>();
  for (const { fromServer, msg } of messages) {
    // The transport's field: Codex's schema has the message without it.
    const { jsonrpc: _, ...m } = msg;
    const method = typeof m.method === 'string' ? m.method : null;
    const side = fromServer ? 'server' : 'client';
    let name: string | undefined;
    if (method !== null && 'id' in m) {
      name = fromServer ? 'ServerRequest' : 'ClientRequest';
      asked.set(`${side}:${JSON.stringify(m.id)}`, method);
    } else if (method !== null) name = fromServer ? 'ServerNotification' : 'ClientNotification';
    else if ('error' in m) {
      const e = m.error as Message | null;
      if (typeof e?.code !== 'number' || typeof e.message !== 'string') problems.push({ side, message: JSON.stringify(m), errors: 'not an error answer' });
      continue;
    } else {
      const to = asked.get(`${fromServer ? 'client' : 'server'}:${JSON.stringify(m.id)}`);
      name = to === undefined ? undefined : answers[to];
      if (name === undefined) { problems.push({ side, message: JSON.stringify(m).slice(0, 300), errors: `an answer to ${to ?? 'no request'} with no schema here` }); continue; }
      const v = schema(name);
      if (!v(m.result)) problems.push({ side, message: JSON.stringify(m).slice(0, 300), errors: ajv.errorsText(v.errors) });
      checked.add(`${name} (${to ?? ''})`);
      continue;
    }
    const v = schema(name);
    if (!v(m)) problems.push({ side, message: JSON.stringify(m).slice(0, 300), errors: ajv.errorsText(v.errors).slice(0, 500) });
    checked.add(`${name} ${method}`);
  }
  return { problems, checked };
}

const dirs: string[] = [];
/** Closed here too, so a test that fails part way leaves no fake running. */
const clients: CodexClient[] = [];
afterAll(() => {
  for (const c of clients) c.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

describe('the messages, against Codex\'s schema', () => {
  test.each(['turns', 'kill-mid-turn'])('the recording of the real app-server: %s', (name) => {
    const r = check(recording(name).flatMap((l) => (l.msg === undefined ? [] : [{ fromServer: l.dir === 'in', msg: l.msg }])));
    expect(r.problems).toEqual([]);
  });

  test("the app's client and the fake app-server, through every kind of turn the fake has", async () => {
    const home = mkdtempSync(join(tmpdir(), 'tessera-codex-schema-'));
    dirs.push(home);
    writeFileSync(join(home, '.zshrc'), '');
    mkdirSync(join(home, 'bin'));
    writeFileSync(join(home, 'bin/codex'), `#!/bin/sh\nexec node ${JSON.stringify(join(import.meta.dirname, '../support/fake-codex.mjs'))} "$@"\n`);
    chmodSync(join(home, 'bin/codex'), 0o755);
    symlinkSync(process.execPath, join(home, 'bin/node'));
    const log = join(home, 'codex.log');
    const env = { HOME: home, LANG: 'en_US.UTF-8', PATH: `${join(home, 'bin')}:/usr/bin:/bin`, FAKE_CODEX_LOG: log, FAKE_CODEX_STATE: join(home, 'threads.json') };
    const side = { folder: '.config/tessera-test', webPort: null, writtenBy: 'Tessera test' };

    let c: Conversation = emptyConversation;
    let changed: () => void = () => undefined;
    const connect = async () => {
      const r = await CodexClient.connect(start('/bin/sh', ['-c', agentLaunch(side, 'codex', { places: [] })], env), { appVersion: '1.0.0', place: 'This Mac', conversation: () => c, log: () => undefined });
      if (!r.ok) throw new Error(r.message);
      clients.push(r.value);
      r.value.onEvents = (_, events) => { c = applyEvents(c, events); changed(); };
      return r.value;
    };
    const until = (ok: (x: Conversation) => boolean) => new Promise<void>((resolve, reject) => {
      const t = setTimeout(() => { reject(new Error(`timed out: ${JSON.stringify(c)}`)); }, 5000);
      changed = () => { if (ok(c)) { clearTimeout(t); resolve(); } };
      changed();
    });
    const idle = (x: Conversation) => x.turns.length > 0 && x.turns.every((t) => t.state !== 'running');

    const client = await connect();
    const started = await client.startThread('/p');
    if (!started.ok) throw new Error(started.message);
    const id = started.value.threadId;
    const turn = async (text: string, answer?: 'approve' | 'deny') => {
      const n = c.turns.length;
      const sent = await client.send(id, text, null);
      expect(sent.ok).toBe(true);
      if (answer !== undefined) {
        await until((x) => x.waiting.length > 0);
        const w = c.waiting[0];
        client.answer(w?.key ?? '', answer === 'approve' ? w?.approve : w?.deny);
      }
      await until((x) => x.turns.length > n && idle(x));
    };
    await turn('hello');
    await turn('run: true', 'approve');
    await turn('run: false', 'deny');
    await turn('ask');
    await turn('fail');
    await turn('edit: notes.md');
    expect(c.turns.at(-1)?.items.map((i) => i.kind)).toEqual(['user', 'fileChange', 'turnDiff', 'agent']);
    await turn('look');
    expect(c.turns.at(-1)?.items.map((i) => (i.kind === 'command' ? i.looks?.map((l) => l.kind).join() : i.kind))).toEqual(['user', 'read', 'reasoning', 'search', 'list', 'agent']);
    await turn('code');
    await turn('pictures');
    expect(c.turns.at(-1)?.items.map((i) => `${i.kind} ${String('pictures' in i ? i.pictures?.length ?? 0 : 0)}`)).toEqual(['user 2', 'tool 1', 'tool 1', 'tool 1', 'agent 0']);
    await turn('preview');
    // A branch's three steps: the record read, the thread copied, the copy's last turns dropped.
    const read = await client.read(id);
    const fork = await client.fork(id);
    if (!read.ok || !fork.ok) throw new Error('read or fork failed');
    expect(fork.value.turns.map((t) => t.id)).toEqual(read.value.map((t) => t.id));
    const back = await client.rollback(fork.value.threadId, 2);
    expect(back.ok && back.value.map((t) => t.id)).toEqual(read.value.slice(0, -2).map((t) => t.id));
    const slow = await client.send(id, 'slow', null);
    const turnId = slow.ok ? slow.value : '';
    await until((x) => x.turns.at(-1)?.items.some((i) => i.kind === 'agent') === true);
    await client.send(id, 'more', turnId);
    await client.interrupt(id, turnId);
    await until(idle);
    client.close();
    const again = await connect();
    await again.resumeThread(id);
    again.close();

    const lines = readFileSync(log, 'utf8').trim().split('\n');
    const r = check(lines.map((l) => ({ fromServer: l.startsWith('out '), msg: JSON.parse(l.slice(l.indexOf(' ') + 1)) as Message })));
    expect(r.problems).toEqual([]);
    // It did check each kind of message, not just some.
    expect([...r.checked].sort()).toEqual(expect.arrayContaining([
      'ClientNotification initialized', 'ClientRequest initialize', 'ClientRequest thread/resume', 'ClientRequest thread/start',
      'ClientRequest thread/fork', 'ClientRequest thread/read', 'ClientRequest thread/rollback',
      'ThreadReadResponse (thread/fork)', 'ThreadReadResponse (thread/read)', 'ThreadReadResponse (thread/rollback)',
      'ClientRequest turn/interrupt', 'ClientRequest turn/start', 'ClientRequest turn/steer',
      'CommandExecutionRequestApprovalResponse (item/commandExecution/requestApproval)',
      'InitializeResponse (initialize)', 'ServerNotification item/agentMessage/delta', 'ServerNotification item/commandExecution/outputDelta',
      'ServerNotification item/completed', 'ServerNotification item/started', 'ServerNotification serverRequest/resolved',
      'ServerNotification thread/started', 'ServerNotification thread/status/changed', 'ServerNotification turn/completed',
      'ServerNotification turn/diff/updated', 'ServerNotification turn/started', 'ServerRequest item/commandExecution/requestApproval', 'ServerRequest item/tool/requestUserInput',
      'ThreadResumeResponse (thread/resume)', 'ThreadStartResponse (thread/start)', 'TurnInterruptResponse (turn/interrupt)',
      'TurnStartResponse (turn/start)', 'TurnSteerResponse (turn/steer)',
    ]));
  });
});
