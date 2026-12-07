// The Codex installed on this Mac (`npm run check:agents`), where the everyday tests have
// test/support/fake-codex.mjs: `codex app-server` started by the app's own launch script and
// driven by the app's own client, its model the stand-in (test/support/fake-responses.mjs), so
// no model is called and no sign-in is needed; every message checked against Codex's schema;
// and what Codex leaves running once the app, a pane or a session is done with it.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { agentLaunch } from '../../src/core/agent-launch';
import { parsePanes } from '../../src/core/agents';
import { applyEvents, emptyConversation, type Conversation } from '../../src/core/conversation';
import { holdAgentOf } from '../../src/core/hold-agents';
import { CodexClient } from '../../src/host/codex-client';
import { start } from '../../src/host/process';
import { methodsIn, schemaCheck } from '../support/codex-schema';
import { thisMac, type ThisMac } from '../thismac/harness';
import { agentEnv, codexConfig, codexOwn, endAll, installed, leftAfter, named, pause, realBin, repository, standIn, until as waitFor, writeZshrc, type Left } from './installed';
import { holdSession, tapped, zellijSession, type WireMessage } from './panes';

const codex = installed('codex');
const builtWith = join(repository, 'test/fixtures/codex/schema');

/** What test/support/fake-codex.mjs sends: the methods the everyday tests know. */
const fakeSends = new Set([
  'thread/started', 'thread/status/changed', 'turn/started', 'turn/completed', 'turn/diff/updated', 'item/started', 'item/completed',
  'item/agentMessage/delta', 'item/commandExecution/outputDelta', 'serverRequest/resolved',
  'item/commandExecution/requestApproval', 'item/tool/requestUserInput',
]);

const say = (what: string, lines: readonly string[]) => { console.log(`[codex ${codex.version ?? ''}] ${what}${lines.length === 0 ? ': none' : `:\n  ${lines.join('\n  ')}`}`); };
const shown = (l: readonly Left[]) => l.map((x) => `${String(x.pid)} ${x.command.slice(0, 200)}`);

describe.skipIf(codex.path === null)(named(codex, 'Codex'), () => {
  let mac: ThisMac;
  let env: Record<string, string>;
  let work: string;
  let model: { port: number; stop: () => void } | undefined;
  /** Every message between the app's client and app-server, as sent. */
  const wire: WireMessage[] = [];
  const clients: CodexClient[] = [];

  beforeAll(async () => {
    mac = await thisMac();
    const bin = realBin(mac.home, codex);
    work = join(mac.home, 'work');
    mkdirSync(work);
    writeZshrc(mac.home, bin);
    model = await standIn('fake-responses.mjs', join(mac.root, 'model.log'));
    // Codex's own defaults: the stand-in asks to run a command outside the sandbox (`ask:`), so
    // the approval comes as a model's would.
    codexConfig(mac.home, model.port, work);
    env = agentEnv(mac.env, bin);
  });
  afterAll(async () => {
    for (const c of clients) c.close();
    model?.stop();
    await endAll(mac.root);
    mac.stop();
  });

  let c: Conversation = emptyConversation;
  let changed: () => void = () => undefined;
  const connect = async () => {
    const r = await CodexClient.connect(tapped(start('/bin/sh', ['-c', agentLaunch(mac.side, 'codex')], env), wire),
      { appVersion: '1.0.0', place: 'This Mac', conversation: () => c, log: (l) => { console.log(`[app] ${l}`); } });
    if (!r.ok) throw new Error(`${r.message}\n${r.lastWords ?? ''}`);
    clients.push(r.value);
    r.value.onEvents = (_, events) => { c = applyEvents(c, events); changed(); };
    return r.value;
  };
  const until = (ok: (x: Conversation) => boolean, ms = 30_000) => new Promise<void>((resolve, reject) => {
    const t = setTimeout(() => { reject(new Error(`timed out: ${JSON.stringify(c).slice(-2000)}`)); }, ms);
    changed = () => { if (ok(c)) { clearTimeout(t); resolve(); } };
    changed();
  });
  const idle = (x: Conversation) => x.turns.length > 0 && x.turns.every((t) => t.state !== 'running');
  const last = () => c.turns.at(-1);
  const agentText = () => last()?.items.filter((i) => i.kind === 'agent').map((i) => i.text).join('') ?? '';

  let threadId = '';

  test('app-server, started by the app\'s launch script: the hello, a thread, and turns with the stand-in model, as the app reads them', async () => {
    const client = await connect();
    expect(client.path).toBe(join(mac.home, 'agents-bin/codex'));
    expect(client.version).toBe(codex.version);
    const started = await client.startThread(work);
    if (!started.ok) throw new Error(started.message);
    threadId = started.value.threadId;
    const turn = async (text: string, answer?: 'approve' | 'deny') => {
      const n = c.turns.length;
      const sent = await client.send(threadId, text, null);
      expect(sent).toMatchObject({ ok: true });
      if (answer !== undefined) {
        await until((x) => x.waiting.length > 0);
        const w = c.waiting[0];
        expect(w?.ask).toMatchObject({ kind: 'command' });
        client.answer(w?.key ?? '', answer === 'approve' ? w?.approve : w?.deny);
      }
      await until((x) => x.turns.length > n && idle(x));
    };
    await turn('hello');
    expect(last()?.state).toBe('done');
    expect(agentText()).toBe('Hello from the stand-in.');
    await turn('ask: touch made-yes', 'approve');
    expect(existsSync(join(work, 'made-yes'))).toBe(true);
    expect(last()?.items.map((i) => i.kind)).toContain('command');
    await turn('ask: touch made-no', 'deny');
    expect(existsSync(join(work, 'made-no'))).toBe(false);
    // Stopped once its text has begun, as the composer's Stop would.
    const slow = await client.send(threadId, 'slow', null);
    if (!slow.ok) throw new Error(slow.message);
    await until((x) => x.turns.find((t) => t.id === slow.value)?.items.some((i) => i.kind === 'agent' && i.text !== '') === true);
    expect(await client.interrupt(threadId, slow.value)).toEqual({ ok: true, value: null });
    await until(idle);
    expect(last()?.state).toBe('interrupted');
  });

  test('app-server started again: the thread resumed, with its turns', async () => {
    expect(threadId).not.toBe('');
    for (const x of clients.splice(0)) x.close();
    const again = await connect();
    const resumed = await again.resumeThread(threadId);
    if (!resumed.ok) throw new Error(resumed.message);
    expect(resumed.value.length).toBeGreaterThanOrEqual(4);
    const texts = resumed.value.flatMap((t) => t.items.filter((i) => i.kind === 'user').map((i) => i.text));
    expect(texts).toEqual(expect.arrayContaining(['hello', 'ask: touch made-yes', 'slow']));
    // A turn on the resumed thread, so the record goes on.
    const n = c.turns.length;
    const sent = await again.send(threadId, 'hello', null);
    expect(sent).toMatchObject({ ok: true });
    await until((x) => x.turns.length > n && idle(x));
    expect(agentText()).toBe('Hello from the stand-in.');
  });

  test("what the app sent, against this Codex's own schema", () => {
    const out = mkdtempSync(join(mac.root, 'schema-'));
    const r = spawnSync(codex.path ?? '', ['app-server', 'generate-json-schema', '--out', out], { env: { ...env, HOME: mac.home }, encoding: 'utf8', timeout: 60_000 });
    expect(r.status, r.stderr).toBe(0);
    const check = schemaCheck(out)(wire, 'client');
    expect(check.problems).toEqual([]);
    expect([...check.checked]).toEqual(expect.arrayContaining(['ClientRequest initialize', 'ClientRequest thread/start', 'ClientRequest thread/resume', 'ClientRequest turn/start', 'ClientRequest turn/interrupt']));
    // What changed in the protocol since the version the app was built with, for whoever looks.
    for (const kind of ['ClientRequest', 'ServerNotification', 'ServerRequest']) {
      const was = methodsIn(builtWith, kind), now = methodsIn(out, kind);
      say(`${kind} methods new since the schema the app was built with`, [...now].filter((m) => !was.has(m)).sort());
      say(`${kind} methods gone since the schema the app was built with`, [...was].filter((m) => !now.has(m)).sort());
    }
  });

  test('what Codex sent, against the schema the app was built with: what the app reads still fits it', () => {
    const r = schemaCheck(builtWith)(wire, 'server');
    // A method the old schema doesn't have fails its union: those are new, and the app passes
    // them over (the turns above came out right). The rest must still fit.
    const known = (m: string | null) => m === null || methodsIn(builtWith, 'ServerNotification').has(m) || methodsIn(builtWith, 'ServerRequest').has(m) || m in { initialize: 1, 'thread/start': 1, 'thread/resume': 1, 'turn/start': 1, 'turn/interrupt': 1, 'turn/steer': 1 };
    const sent = new Set(wire.filter((w) => w.fromServer).map((w) => w.msg.method).filter((m) => typeof m === 'string'));
    say('methods it sent that the stand-in never sends', [...sent].filter((m) => !fakeSends.has(m)).sort());
    say('methods the stand-in sends that it didn\'t send here', [...fakeSends].filter((m) => !sent.has(m)).sort());
    say('messages that differ from the schema the app was built with', r.problems.filter((p) => known(p.method)).map((p) => `${p.method ?? 'answer'}: ${p.errors}`));
    expect(r.problems.filter((p) => known(p.method)).map((p) => ({ method: p.method, errors: p.errors, message: p.message }))).toEqual([]);
  });

  test('nothing of app-server is left running once the app has closed it', async () => {
    for (const x of clients.splice(0)) x.close();
    const left = await leftAfter(mac.root, 15_000);
    say('left running 15 s after the app closed app-server', shown(left));
    expect(shown(left)).toEqual([]);
  });

  test('codex in a zellij pane: known as Codex; what it leaves running once its session ends', async () => {
    const z = await zellijSession(env, work, 'zm-codex');
    z.newPane(['codex']);
    const panes = () => parsePanes('zm-codex', z.panesJSON()) ?? [];
    await waitFor("Codex's TUI", () => panes().some((p) => p.agent === 'codex'));
    // Time to start what it starts.
    await pause(3000);
    say('the pane as the app reads it', panes().map((p) => JSON.stringify({ agent: p.agent, state: p.state, message: p.message, topic: p.topic })));
    z.kill();
    const left = await leftAfter(mac.root, 5000);
    say('left running once its zellij session ended', shown(left));
    // Codex 0.173's own daemon outlives the TUI that started it, and so may its plugin sync
    // (BACKLOG.md); anything else is new.
    expect(shown(left.filter((l) => !codexOwn(l)))).toEqual([]);
    await endAll(mac.root);
  });

  test('codex in a hold pane: known as Codex; what it leaves running once its session ends', async () => {
    const h = holdSession(mac.root, env, work, 'codex', [join(mac.home, 'agents-bin/codex')]);
    await waitFor("Codex's TUI", () => { const p = h.pane(); return p.facts !== null && holdAgentOf(p.facts, p) === 'codex'; });
    await pause(3000);
    const p = h.pane();
    say('the pane as hold keeps it', [JSON.stringify({ front: p.facts?.front, title: p.facts?.title, reports: p.facts?.reports })]);
    expect(p.facts?.front).toBe('codex');
    h.kill();
    const left = await leftAfter(mac.root, 5000);
    say('left running once its hold session ended', shown(left));
    expect(shown(left.filter((l) => !codexOwn(l)))).toEqual([]);
    await endAll(mac.root);
  });
});
