// `tessera` and the conversations (M5): run through the store with stand-in links and two
// ssh hosts it can't reach, whose remembered folders show as offline rows. A conversation needs
// its host, not its session, so all but `new --agent` work here; that one is in the store suite.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, test } from 'vitest';
import { runCLI } from '../../src/app/cli-runner';
import { Store } from '../../src/app/store';
import { agentTabsText, type AgentTab } from '../../src/core/agent-tabs';
import { via, type CLIReply } from '../../src/core/cli';
import { acpBusy, acpEnded } from '../../src/core/acp-events';
import { makeItem, type AgentKind, type Waiting } from '../../src/core/conversation';
import { localEnvironment } from '../../src/core/environment';
import type { HostConfig } from '../../src/core/host-config';
import { testProfile } from '../../src/core/profile';
import { answerNeedsFull } from '../../src/core/scope';
import { nameForDisplayPath } from '../../src/core/session-name';
import { stateText } from '../../src/core/state-file';
import type { Answer } from '../../src/host/command-server';
import { fakePlatform, FakeLink } from './fakes';

// Under /tmp: a socket path must fit in 104 bytes.
const root = mkdtempSync('/tmp/zmV.');
const ssh = join(root, 'ssh');
mkdirSync(ssh);
writeFileSync(join(ssh, 'config'), 'Host nowhere\n  HostName 127.0.0.1\n  Port 1\n  ConnectTimeout 2\n');
writeFileSync(join(ssh, 'known_hosts'), '');
writeFileSync(join(ssh, 'id'), '');
const isolated = { config: join(ssh, 'config'), knownHosts: join(ssh, 'known_hosts'), identity: join(ssh, 'id') };

const GPU = 'A0B1C2D3-E4F5-4677-8899-AABBCCDDEEFF';
const LAB = '6F1C2D3E-0A1B-4C5D-8E9F-001122334455';
const entry = (id: string, name: string): HostConfig => ({ id, name, kind: 'ssh', target: 'nowhere', tokenName: null, fullAccess: false });
const A = nameForDisplayPath('~/a');
const X = nameForDisplayPath('/srv/x');
const tab = (o: Partial<AgentTab> = {}): AgentTab => ({ host: GPU, session: A, kind: 'codex', number: 1, threadId: 't1', title: 'Fix it', folder: '/home/a', ...o });
const ID = 'gpu:~/a@codex-1';
const LABID = 'lab:/srv/x@codex-1';

let n = 0;
const open: Store[] = [];
afterEach(async () => { await Promise.all(open.splice(0).map((s) => s.shutdown())); });

async function start(more: string[] = [], tabs: AgentTab[] = []) {
  const dir = join(root, `p${String(n++)}`);
  const profile = testProfile(dir, 1);
  mkdirSync(profile.folders.support, { recursive: true });
  writeFileSync(join(profile.folders.support, 'state.json'), stateText({
    hosts: [entry(GPU, 'gpu'), entry(LAB, 'lab')],
    folders: { [GPU]: ['~/a', ...more].map((path) => ({ path, lastOpened: null })), [LAB]: [{ path: '/srv/x', lastOpened: null }] },
  }));
  writeFileSync(join(profile.folders.support, 'agent-tabs.json'), agentTabsText({
    tabs: [tab(), tab({ host: LAB, session: X, threadId: 't3', title: 'Train', folder: '/srv/x' }), ...tabs], next: {},
  }));
  const links = new Map<string, FakeLink>();
  const s = await Store.start({
    profile, platform: fakePlatform(), env: localEnvironment(process.env, process.env.HOME ?? '/'), isolated, writtenBy: 'Tessera test',
    home: join(dir, 'home'), timing: { wakeMs: 0, networkMs: 0 }, agentLink: (h, kind) => { const l = new FakeLink(); links.set(`${h.id} ${kind}`, l); return l; },
  });
  open.push(s);
  const link = (id: string, kind: AgentKind = 'codex'): FakeLink => { const l = links.get(`${id} ${kind}`); if (l === undefined) throw new Error('no link'); return l; };
  /** `tessera` with these arguments, from This Mac (`mac`) or a host's socket. */
  const run = async (args: string[], from = 'mac', stdin: string | null = null): Promise<CLIReply> => {
    const a: Answer = await runCLI(s, {
      socket: from, request: { args, via: from, session: '', pane: '', cwd: '', stdin }, gone: () => false, closing: () => false,
    });
    if (!('status' in a)) throw new Error('a stream');
    return a;
  };
  return { s, link, run };
}

afterAll(() => { rmSync(root, { recursive: true, force: true }); });

const asking: Waiting = { key: 'k1', turnId: 'u1', itemId: null, ask: { kind: 'command', command: 'npm test', cwd: '/home/a', reason: null, network: null }, approve: {}, deny: {} };

describe('listing and reading', () => {
  test("agents lists each conversation after its session's panes, by its id; --json too", async () => {
    const { run } = await start();
    const r = await run(['agents']);
    expect(r.status).toBe(200);
    expect(r.body.split('\n').map((l) => l.split(/\s+/)[0])).toEqual(['ID', ID, LABID]);
    expect(r.body).toContain('Fix it');
    const rows = JSON.parse((await run(['agents', '--json'])).body) as { id: string; agent: string }[];
    expect(rows.map((x) => [x.id, x.agent])).toEqual([[ID, 'codex'], [LABID, 'codex']]);
  });

  test('agents --waiting: a conversation asking is among them', async () => {
    const { run, link } = await start();
    expect((await run(['agents', '--waiting'])).body).toBe('');
    link(GPU).resume('t1', []);
    link(GPU).apply('t1', { kind: 'turnStarted', turnId: 'u1' }, { kind: 'asked', waiting: asking });
    const r = await run(['agents', '--waiting']);
    expect(r.body.split('\n').map((l) => l.split(/\s+/)[0])).toEqual(['ID', ID]);
  });

  test('read: the conversation as Markdown, or --json; the pane options are refused', async () => {
    const { run, link } = await start();
    link(GPU).resume('t1', []);
    link(GPU).apply('t1', { kind: 'turnStarted', turnId: 'u1' },
      { kind: 'item', turnId: 'u1', item: makeItem('i1', { kind: 'user', text: 'Fix it' }, 'done') },
      { kind: 'item', turnId: 'u1', item: makeItem('i2', { kind: 'agent', text: 'Fixed **it**.' }, 'done') },
      { kind: 'turnEnded', turnId: 'u1', state: 'done', error: null });
    const md = await run(['read', ID]);
    expect(md.status).toBe(200);
    expect(md.body).toBe('**You**\n\n> Fix it\n\n**Codex**\n\n> Fixed **it**.');
    const json = JSON.parse((await run(['read', '--json', ID])).body) as { turns: unknown[] };
    expect(json.turns).toHaveLength(1);
    expect((await run(['read', '--lines', '5', ID])).status).toBe(400);
    expect((await run(['read', '--json', 'gpu:~/a'])).status).toBe(400);
  });

  test("one Tessera hasn't: not found; a pane's verbs refuse a conversation, and quit a session's", async () => {
    const { run } = await start();
    const gone = await run(['read', 'gpu:~/a@codex-9']);
    expect([gone.status, gone.body]).toEqual([404, "gpu:~/a@codex-9 isn't a conversation Tessera has."]);
    const keys = await run(['keys', ID, 'Enter']);
    expect(keys.status).toBe(400);
    expect(keys.body).toMatch(/is a conversation, not a pane/);
    expect((await run(['quit', ID])).status).toBe(400);
    expect((await run(['interrupt', 'gpu:~/a'])).body).toMatch(/isn't a conversation: their ids end in @codex-N/);
    expect(await run(['tab', '--in', ID])).toEqual({ status: 400, body: "tessera tab: that's a conversation; --in takes a session." });
  });

  test("a session whose folder ends in @codex-1 is named by its own id, not taken for another's conversation", async () => {
    const { run } = await start(['~/a@codex-1']);
    // Its row is offline: read as a pane's, not as ~/a's conversation.
    expect(await run(['read', ID])).toEqual({ status: 409, body: "gpu isn't connected." });
    expect(await run(['read', 'gpu:~/a@codex-2'])).toEqual({ status: 404, body: "gpu:~/a@codex-2 isn't a conversation Tessera has." });
  });
});

describe('acting on one', () => {
  test('send: the prompt goes to its thread (from stdin too); --no-enter is for panes', async () => {
    const { run, link } = await start();
    const l = link(GPU);
    expect((await run(['send', ID, 'Run the tests'])).status).toBe(200);
    // Its turn seen and over, as Codex would say.
    l.apply('t1', { kind: 'turnStarted', turnId: 'turn' }, { kind: 'turnEnded', turnId: 'turn', state: 'done', error: null });
    expect((await run(['send', ID, '-'], 'mac', 'from stdin'))).toMatchObject({ status: 200 });
    expect(l.calls.filter((c) => c.startsWith('send'))).toEqual(['send t1 Run the tests', 'send t1 from stdin']);
    expect((await run(['send', '--no-enter', ID, 'x'])).status).toBe(400);
    for (const [text, stdin] of [['', null], ['  \n', null], ['-', '']] as const) {
      expect(await run(['send', ID, text], 'mac', stdin)).toEqual({ status: 400, body: 'tessera send: nothing to send.' });
    }
    expect(l.calls.filter((c) => c.startsWith('send'))).toHaveLength(2);
  });

  test('send while a turn runs: it waits in the queue and goes when the turn ends; --now takes it into the turn', async () => {
    const { run, link, s: m } = await start();
    const l = link(GPU);
    l.resume('t1', []);
    l.apply('t1', { kind: 'turnStarted', turnId: 'u1' });
    expect((await run(['send', ID, 'Then this'])).status).toBe(200);
    expect(l.calls.filter((c) => c.startsWith('send'))).toEqual([]);
    // Codex answers a steer with the running turn's id.
    l.send = (threadId, text) => { l.calls.push(`send ${threadId} ${text}`); return Promise.resolve({ ok: true, value: 'u1' }); };
    expect((await run(['send', '--now', ID, 'Faster'])).status).toBe(200);
    expect(l.calls.filter((c) => c.startsWith('send'))).toEqual(['send t1 Faster']);
    l.apply('t1', { kind: 'turnEnded', turnId: 'u1', state: 'done', error: null });
    expect(l.calls.filter((c) => c.startsWith('send'))).toEqual(['send t1 Faster', 'send t1 Then this']);
    // A turn ended with more queued is still working to `agents`.
    expect(JSON.parse((await run(['agents', '--json'])).body)).toContainEqual(expect.objectContaining({ id: ID, state: 'working' }));
    expect(m.queueOf({ host: GPU, session: tab().session, number: 1 }).rows).toEqual([]);
    expect(await run(['send', '--now', '--no-enter', ID, 'x'])).toMatchObject({ status: 400 });
    expect(await run(['send', '--now', 'gpu:~/a', 'x'])).toEqual({ status: 400, body: "tessera send: --now is for a conversation's prompt." });
  });

  test('approve and deny answer what it asks; one no longer waiting says so; interrupt stops its turn', async () => {
    const { run, link } = await start();
    const l = link(GPU);
    l.resume('t1', []);
    l.apply('t1', { kind: 'turnStarted', turnId: 'u1' }, { kind: 'asked', waiting: asking });
    expect((await run(['approve', ID, 'k1'])).status).toBe(200);
    expect((await run(['deny', ID, 'k1'])).status).toBe(200);
    l.answers = false;
    expect(await run(['approve', ID, 'k1'])).toEqual({ status: 409, body: 'That question isn’t waiting any more.' });
    expect((await run(['interrupt', ID])).status).toBe(200);
    expect(l.calls.filter((c) => /^(answer|interrupt)/.test(c))).toEqual(['answer t1 k1 true', 'answer t1 k1 false', 'answer t1 k1 true', 'interrupt t1']);
  });

  test('go shows it in place of the terminal; seen marks it', async () => {
    const { s, run } = await start();
    expect((await run(['go', ID])).status).toBe(200);
    const row = s.snapshot().hosts[0]?.sessions.find((x) => x.ref.name === A);
    expect([s.snapshot().selection, row?.shownTab]).toEqual([{ host: GPU, name: A }, 1]);
    expect((await run(['seen', ID])).status).toBe(200);
  });

  test('wait: until its turn ends, with the state it ended in', async () => {
    const { run, link } = await start();
    const l = link(GPU);
    l.resume('t1', []);
    l.apply('t1', { kind: 'turnStarted', turnId: 'u1' });
    setTimeout(() => { l.apply('t1', { kind: 'turnEnded', turnId: 'u1', state: 'done', error: null }); }, 300);
    const r = await run(['wait', ID, '--timeout', '10']);
    expect(r.status).toBe(200);
    expect(r.body).toContain(ID);
    expect(r.body).toMatch(/done/);
  });

  test("wait: an old turn its history brings back isn't one that ended; a question is; so is the tab closing", async () => {
    const { s, run, link } = await start();
    const l = link(GPU);
    setTimeout(() => { l.resume('t1', [{ id: 'u0', state: 'done', items: [], error: null }]); }, 200);
    const timedOut = await run(['wait', ID, '--timeout', '2']);
    // In the words `agents` has for it: a turn from before the app looked is no news there either.
    const listed = (JSON.parse((await run(['agents', '--json'])).body) as { id: string; state: string }[]).find((x) => x.id === ID)?.state;
    expect([timedOut, listed]).toEqual([{ status: 504, body: `${ID} is still idle after 2s.` }, 'idle']);
    setTimeout(() => { l.apply('t1', { kind: 'turnStarted', turnId: 'u1' }, { kind: 'asked', waiting: asking }); }, 200);
    const asked = await run(['wait', ID, '--timeout', '10']);
    expect([asked.status, asked.body]).toEqual([200, expect.stringMatching(/^gpu:~\/a@codex-1 needs-you/) as unknown]);
    const tab = { host: GPU, session: A, number: 1 };
    setTimeout(() => { s.conversations.close(tab); }, 200);
    expect(await run(['wait', ID, '--timeout', '10'])).toEqual({ status: 409, body: `${ID} was closed.` });
  });

  test("new --agent needs its host connected, as a new session does", async () => {
    const { run } = await start();
    expect(await run(['new', '--agent', 'codex', 'gpu:~/b'])).toEqual({ status: 409, body: "gpu isn't connected." });
    expect(await run(['new', '--agent', 'agy', 'gpu:~/b'])).toEqual({ status: 409, body: "gpu isn't connected." });
    expect((await run(['new', '--agent', 'claude', 'gpu:~/b'])).status).toBe(400);
  });
});

describe('an agy conversation, by its id ending in @agy-N', () => {
  const AGY = 'gpu:~/a@agy-2';
  const agy = tab({ kind: 'agy', number: 2, threadId: 's2', title: 'Tidy up' });

  test('listed beside the session’s Codex one, read under its own name, and its verbs go to agy’s link', async () => {
    const { run, link } = await start([], [agy]);
    const rows = JSON.parse((await run(['agents', '--json'])).body) as { id: string; agent: string }[];
    expect(rows.map((x) => [x.id, x.agent])).toEqual([[ID, 'codex'], [AGY, 'agy'], [LABID, 'codex']]);
    const l = link(GPU, 'agy');
    // Opened in its folder, which agy loads a session with.
    expect(l.calls).toEqual(['open s2 /home/a']);
    l.resume('s2', []);
    l.apply('s2', { kind: 'turnStarted', turnId: 'u1' },
      { kind: 'item', turnId: 'u1', item: makeItem('i1', { kind: 'user', text: 'Tidy up' }, 'done') },
      { kind: 'item', turnId: 'u1', item: makeItem('i2', { kind: 'agent', text: 'Tidied.' }, 'done') },
      { kind: 'asked', waiting: asking });
    expect((await run(['read', AGY])).body).toContain('**Antigravity**\n\n> Tidied.');
    expect((await run(['approve', AGY, 'k1'])).status).toBe(200);
    expect((await run(['interrupt', '@agy-2'], 'mac')).status).toBe(404);
    expect((await run(['interrupt', AGY])).status).toBe(200);
    l.apply('s2', { kind: 'turnEnded', turnId: 'u1', state: 'interrupted', error: null });
    expect((await run(['send', AGY, 'More'])).status).toBe(200);
    expect(l.calls.slice(1)).toEqual(['answer s2 k1 true', 'interrupt s2', 'send s2 More']);
    expect(link(GPU).calls.filter((c) => !c.startsWith('open'))).toEqual([]);
    // The number is the session's, not the agent's: there is no @codex-2 or @agy-1.
    expect((await run(['read', 'gpu:~/a@codex-2'])).status).toBe(404);
    expect((await run(['read', 'gpu:~/a@agy-1'])).status).toBe(404);
  });

  test('one that is over (its agy went and can’t open it again): wait fails at once with why, and so does a prompt', async () => {
    const { run, link } = await start([], [agy]);
    const l = link(GPU, 'agy');
    l.resume('s2', []);
    l.apply('s2', { kind: 'turnStarted', turnId: 'u1' }, { kind: 'dropped' }, { kind: 'note', turnId: null, text: acpEnded, error: true });
    l.over.set('s2', acpEnded);
    l.send = () => Promise.resolve({ ok: false, message: acpEnded });
    const began = Date.now();
    expect(await run(['wait', AGY, '--timeout', '30'])).toEqual({ status: 409, body: acpEnded });
    expect(Date.now() - began).toBeLessThan(5000);
    expect(await run(['send', AGY, 'More'])).toEqual({ status: 409, body: acpEnded });
    // It is still listed, as failed, and read with what it says of itself.
    const rows = JSON.parse((await run(['agents', '--json'])).body) as { id: string; agent: string; state: string }[];
    expect(rows.find((x) => x.id === AGY)).toMatchObject({ agent: 'agy', state: 'failed' });
    expect((await run(['read', AGY])).body).toContain(acpEnded);
  });

  test('send while its turn runs: agy’s refusal is the answer, in its words', async () => {
    const { run, link } = await start([], [agy]);
    link(GPU, 'agy').send = () => Promise.resolve({ ok: false, message: acpBusy });
    expect(await run(['send', AGY, 'More'])).toEqual({ status: 409, body: acpBusy });
  });
});

describe("from a host's tessera, without full access", () => {
  test('its own conversations only; it may send, never approve or deny', async () => {
    const { run, link } = await start();
    const from = via(GPU);
    expect((await run(['agents'], from)).body.split('\n').map((l) => l.split(/\s+/)[0])).toEqual(['ID', ID]);
    expect((await run(['send', ID, 'more'], from)).status).toBe(200);
    expect(await run(['approve', ID, 'k1'], from)).toEqual({ status: 403, body: answerNeedsFull });
    expect(await run(['deny', ID, 'k1'], from)).toEqual({ status: 403, body: answerNeedsFull });
    expect((await run(['send', LABID, 'x'], from)).status).toBe(403);
    expect((await run(['read', LABID], from)).status).toBe(403);
    expect(link(GPU).calls.filter((c) => c.startsWith('answer'))).toEqual([]);
    expect(link(LAB).calls.filter((c) => c.startsWith('send'))).toEqual([]);
  });
});
