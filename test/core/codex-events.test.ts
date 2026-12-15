import { describe, expect, test } from 'vitest';
import { applyEvents, emptyConversation, tabState, type Item, type Turn } from '../../src/core/conversation';
import { codexInitialize, codexItem, codexNotification, codexRequest, codexTurns, requestKey } from '../../src/core/codex-events';
import { recording, replay } from './codex-replay';

const shape = (t: Turn) => ({ state: t.state, items: t.items.map((i) => `${i.kind}:${i.status}`) });
const textOf = (i: Item | undefined) => (i !== undefined && 'text' in i ? i.text : undefined);

describe('the real app-server, recorded (step 0)', () => {
  test('turns: text streamed, a command approved and one declined, an interrupt', () => {
    const r = replay(recording('turns'));
    const c = r.conversation;
    expect(c.turns.map(shape)).toEqual([
      { state: 'done', items: ['user:done', 'agent:done'] },
      { state: 'done', items: ['user:done', 'command:done', 'agent:done'] },
      { state: 'done', items: ['user:done', 'command:declined', 'agent:done'] },
      { state: 'interrupted', items: ['user:done'] },
    ]);
    expect(textOf(c.turns[0]?.items[0])).toBe('hello');
    expect(textOf(c.turns[0]?.items[1])).toBe('Hello from the stand-in.');
    const command = c.turns[1]?.items[1];
    expect(command).toMatchObject({ kind: 'command', command: "/bin/zsh -lc 'touch made-yes'", cwd: '/Users/someone/project', exitCode: 0 });
    expect(c.waiting).toEqual([]);
    expect(r.unanswered).toEqual([]);
    expect(tabState(c)).toBe('idle');
  });

  test('an approval waits until it is answered, then resolved goes with it', () => {
    const r = replay(recording('turns'));
    const asking = r.after.filter((c) => c.waiting.length > 0);
    expect(asking.length).toBeGreaterThan(0);
    const w = asking[0]?.waiting[0];
    expect(w).toMatchObject({ key: 'g1-n0', itemId: 'call_2', ask: { kind: 'command', command: "/bin/zsh -lc 'touch made-yes'", cwd: '/Users/someone/project', reason: null, network: null } });
    expect([w?.approve, w?.deny]).toEqual([{ decision: 'accept' }, { decision: 'decline' }]);
    expect(tabState(asking[0] ?? emptyConversation)).toBe('needsYou');
  });

  test('killed mid-turn and mid-approval: the turns are cut off, the approval lost, and a resume keeps it so', () => {
    const r = replay(recording('kill-mid-turn'));
    const c = r.conversation;
    // The record has the first cut-off turn as interrupted; the app saw it running.
    expect(c.turns.map((t) => t.state)).toEqual(['done', 'done', 'done', 'interrupted', 'interrupted', 'done', 'cutOff', 'cutOff']);
    const cut = c.turns.filter((t) => t.state === 'cutOff');
    expect(cut[0]?.items.map((i) => `${i.kind}:${i.status}`)).toEqual(['user:done', 'agent:failed']);
    // The one cut off while it asked says what was lost.
    const asked = cut[1];
    expect(asked?.items.map((i) => i.kind)).toEqual(['user', 'command', 'note']);
    expect(asked?.items[1]?.status).toBe('failed');
    expect(textOf(asked?.items[2])).toContain('lost with the connection');
    expect(c.waiting).toEqual([]);
    expect(tabState(c)).toBe('failed');
  });
});

describe('codexNotification', () => {
  test('deltas onto the agent\'s text, reasoning and a command\'s output', () => {
    const d = (method: string, delta: string) => codexNotification('g', method, { threadId: 'th', turnId: 't', itemId: 'i', delta }).events;
    expect(d('item/agentMessage/delta', 'Hi')).toEqual([{ kind: 'delta', turnId: 't', itemId: 'i', to: 'text', text: 'Hi', make: { kind: 'agent', text: '' } }]);
    expect(d('item/commandExecution/outputDelta', 'out')).toEqual([{ kind: 'delta', turnId: 't', itemId: 'i', to: 'output', text: 'out' }]);
    expect(d('item/reasoning/summaryTextDelta', 'think')[0]).toMatchObject({ to: 'text', make: { kind: 'reasoning' } });
    expect(codexNotification('g', 'item/agentMessage/delta', { threadId: 'th', turnId: 't' }).events).toEqual([]);
  });

  test('a reasoning summary part after the first starts a paragraph', () => {
    const part = (summaryIndex: number) => codexNotification('g', 'item/reasoning/summaryPartAdded', { threadId: 'th', turnId: 't', itemId: 'r', summaryIndex }).events;
    expect(part(0)).toEqual([]);
    expect(part(1)).toEqual([{ kind: 'delta', turnId: 't', itemId: 'r', to: 'text', text: '\n\n', make: { kind: 'reasoning', text: '' } }]);
  });

  test("a file change's patch, as it is updated", () => {
    const n = codexNotification('g', 'item/fileChange/patchUpdated', { threadId: 'th', turnId: 't', itemId: 'f', changes: [{ path: '/p/a', kind: { type: 'add' }, diff: '+a' }] });
    expect(n.events).toEqual([{ kind: 'item', turnId: 't', item: { kind: 'fileChange', id: 'f', status: 'running', cut: 0, changes: [{ path: '/p/a', change: 'add', movedTo: null, diff: '+a' }] } }]);
  });

  test("an error Codex is trying again is a note; one it isn't ends the turn, which says it", () => {
    const e = (willRetry: boolean) => codexNotification('g', 'error', { threadId: 'th', turnId: 't', willRetry, error: { message: 'Rate limited' } }).events;
    expect(e(false)).toEqual([]);
    expect(e(true)).toEqual([{ kind: 'note', turnId: 't', text: 'Rate limited (trying again)', error: false }]);
  });

  test("the plan, as one item of the turn's", () => {
    const n = codexNotification('g', 'turn/plan/updated', { threadId: 'th', turnId: 't', explanation: null, plan: [{ step: 'Read', status: 'completed' }, { step: 'Write', status: 'inProgress' }] });
    expect(n.events[0]).toMatchObject({ kind: 'item', turnId: 't', item: { id: 'plan-t', kind: 'plan', steps: [{ step: 'Read', status: 'completed' }, { step: 'Write', status: 'inProgress' }] } });
  });

  test("the turn's whole diff, split by file, as one item of the turn's that each new one replaces", () => {
    const diff = 'diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1 @@\n-a\n+b\n';
    const n = codexNotification('g', 'turn/diff/updated', { threadId: 'th', turnId: 't', diff });
    expect(n.events).toHaveLength(1);
    expect(n.events[0]).toMatchObject({ kind: 'item', turnId: 't', item: { id: 'diff-t', kind: 'turnDiff', status: 'done', changes: [{ path: 'a.ts', change: 'update', movedTo: null, diff: '@@ -1 +1 @@\n-a\n+b' }] } });
    expect(codexNotification('g', 'turn/diff/updated', { threadId: 'th', turnId: 't' }).events).toEqual([]);
    expect(codexNotification('g', 'turn/diff/updated', { threadId: 'th', diff }).events).toEqual([]);
  });

  test("what isn't a conversation's is nothing; the thread is named", () => {
    expect(codexNotification('g', 'account/rateLimits/updated', { rateLimits: {} })).toEqual({ threadId: null, events: [] });
    expect(codexNotification('g', 'warning', { threadId: 'th', message: 'x' })).toEqual({ threadId: 'th', events: [] });
    expect(codexNotification('g4', 'serverRequest/resolved', { threadId: 'th', requestId: 3 }).events).toEqual([{ kind: 'resolved', key: 'g4-n3' }]);
  });
});

describe('codexRequest', () => {
  const change = codexItem({ type: 'fileChange', id: 'f', status: 'inProgress', changes: [{ path: '/p/a.ts', kind: { type: 'update', move_path: null }, diff: '-a\n+b' }] });
  if (change === null) throw new Error('no item');
  const c = applyEvents(emptyConversation, [{ kind: 'turnStarted', turnId: 't' }, { kind: 'item', turnId: 't', item: change }]);

  test('a file change asks with the paths of its item, and the folder it asks to write in', () => {
    const r = codexRequest('g', 7, 'item/fileChange/requestApproval', { threadId: 'th', turnId: 't', itemId: 'f', reason: 'write outside', grantRoot: '/p' }, c);
    expect(r?.waiting).toMatchObject({ key: 'g-n7', ask: { kind: 'fileChange', paths: ['/p/a.ts'], root: '/p', reason: 'write outside' }, approve: { decision: 'accept' }, deny: { decision: 'decline' } });
  });

  test('a command that asks to reach a host says which', () => {
    const r = codexRequest('g', 1, 'item/commandExecution/requestApproval', { threadId: 'th', turnId: 't', itemId: 'c', command: 'npm i', cwd: '/p', networkApprovalContext: { host: 'registry.npmjs.org', protocol: 'https' } }, c);
    expect(r?.waiting.ask).toEqual({ kind: 'command', command: 'npm i', cwd: '/p', reason: null, network: { host: 'registry.npmjs.org', protocol: 'https' } });
  });

  test('more access: each thing it asks for, granted for the turn only, or none', () => {
    const permissions = {
      network: { enabled: true },
      fileSystem: {
        read: ['/etc/hosts'], write: ['/p/out'],
        entries: [{ path: { type: 'glob_pattern', pattern: '/p/**/*.env' }, access: 'deny' }, { path: { type: 'special', value: { kind: 'tmpdir' } }, access: 'write' }],
      },
      extra: { anything: true },
    };
    const r = codexRequest('g', 'x', 'item/permissions/requestApproval', { threadId: 'th', turnId: 't', itemId: 'i', cwd: '/p', reason: null, permissions }, c);
    expect(r?.waiting.key).toBe('g-sx');
    expect(r?.waiting.ask).toEqual({ kind: 'permissions', what: ['network access', 'read /etc/hosts', 'write /p/out', 'no access to /p/**/*.env', 'write $TMPDIR'], reason: null });
    // Only what a grant can hold: never a key it doesn't know.
    expect(r?.waiting.approve).toEqual({ permissions: { network: permissions.network, fileSystem: permissions.fileSystem }, scope: 'turn' });
    expect(r?.waiting.deny).toEqual({ permissions: {}, scope: 'turn' });
  });

  test('what it asks for that is not as the protocol says is shown as it came, since it is granted as it came', () => {
    const permissions = { network: null, fileSystem: { read: null, write: [7], entries: ['odd', { path: { type: 'path', path: '/p' }, access: 'admin' }], globScanMaxDepth: 3 } };
    const r = codexRequest('g', 3, 'item/permissions/requestApproval', { threadId: 'th', turnId: 't', itemId: 'i', reason: null, permissions }, c);
    expect(r?.waiting.ask).toEqual({ kind: 'permissions', what: ['write 7', 'odd', 'admin access to /p', 'patterns matched 3 folders deep'], reason: null });
    expect(r?.waiting.approve).toEqual({ permissions: { fileSystem: permissions.fileSystem }, scope: 'turn' });
  });

  test('network that is off is not asked for', () => {
    const r = codexRequest('g', 2, 'item/permissions/requestApproval', { threadId: 'th', turnId: 't', itemId: 'i', reason: null, permissions: { network: { enabled: false }, fileSystem: null } }, c);
    expect(r?.waiting.ask).toEqual({ kind: 'permissions', what: [], reason: null });
  });

  test('what the app can\'t answer is null, for an error answer', () => {
    for (const m of ['item/tool/requestUserInput', 'mcpServer/elicitation/request', 'item/tool/call', 'account/chatgptAuthTokens/refresh', 'attestation/generate', 'applyPatchApproval', 'execCommandApproval']) {
      expect(codexRequest('g', 1, m, { threadId: 'th', turnId: 't' }, c)).toBeNull();
    }
    expect(codexRequest('g', 1, 'item/commandExecution/requestApproval', { turnId: 't' }, c)).toBeNull();
  });
});

describe('codexItem and codexTurns', () => {
  test('each kind of item', () => {
    expect(codexItem({ type: 'userMessage', id: 'u', content: [{ type: 'text', text: 'a' }, { type: 'localImage', path: '/x.png' }] }))
      .toMatchObject({ kind: 'user', text: 'a', pictures: [{ kind: 'file', path: '/x.png' }] });
    expect(codexItem({ type: 'reasoning', id: 'r', summary: [], content: ['raw'] })).toMatchObject({ kind: 'reasoning', text: 'raw' });
    expect(codexItem({ type: 'mcpToolCall', id: 'm', server: 'gh', tool: 'search', status: 'failed', arguments: { q: 1 }, result: null, error: { message: 'no' } }))
      .toMatchObject({ kind: 'tool', name: 'gh: search', detail: '{"q":1}', output: 'no', status: 'failed' });
    expect(codexItem({ type: 'webSearch', id: 'w', query: 'zellij', action: null })).toMatchObject({ kind: 'tool', name: 'web search', detail: 'zellij' });
    expect(codexItem({ type: 'contextCompaction', id: 'cc' })).toMatchObject({ kind: 'note' });
    expect(codexItem({ type: 'hookPrompt', id: 'h', fragments: [] })).toBeNull();
    expect(codexItem({ type: 'agentMessage' })).toBeNull();
  });

  test("a thread's turns, with their state and error", () => {
    expect(codexTurns([
      { id: 'a', status: 'failed', error: { message: 'boom' }, items: [{ type: 'userMessage', id: 'u', content: [] }] },
      { id: 'b', status: 'inProgress', error: null, items: [] },
      { status: 'completed' },
    ]).map((t) => [t.id, t.state, t.error, t.items.length])).toEqual([['a', 'failed', 'boom', 1], ['b', 'running', null, 0]]);
  });
});

test("requestKey keeps numbers and strings apart, and one connection's from another's", () => {
  expect([requestKey('a', 0), requestKey('a', '0'), requestKey('b', 0), requestKey('a', null), requestKey('a', Number.NaN), requestKey('a', 0.5)])
    .toEqual(['a-n0', 'a-s0', 'b-n0', null, null, null]);
  // A string that isn't plain is written in hex, as the key is typed in a shell.
  expect([requestKey('a', 'req_1.2'), requestKey('a', "x y;'")]).toEqual(['a-sreq_1.2', 'a-x78.20.79.3b.27']);
});

test('initialize asks for no experimental methods and no attestation', () => {
  expect(codexInitialize('1.0.0')).toEqual({ clientInfo: { name: 'tessera', title: 'Tessera', version: '1.0.0' }, capabilities: { experimentalApi: false, requestAttestation: false } });
});

describe('what a command only looks at', () => {
  const ran = (actions: unknown) => codexItem({ type: 'commandExecution', id: 'c', command: 'x', cwd: '/p', status: 'completed', commandActions: actions, aggregatedOutput: '', exitCode: 0 });
  test("its commandActions, when every one reads, lists or searches", () => {
    expect(ran([{ type: 'read', command: 'cat a.ts', name: 'a.ts', path: '/p/a.ts' }, { type: 'search', command: 'rg x', query: 'x', path: null }, { type: 'listFiles', command: 'ls', path: 'src' }]))
      .toMatchObject({ kind: 'command', looks: [{ kind: 'read', name: '/p/a.ts' }, { kind: 'search', name: 'x' }, { kind: 'list', name: 'src' }] });
    // With no query or path, no name: the command isn't one.
    expect(ran([{ type: 'search', command: 'rg', query: null, path: null }, { type: 'listFiles', command: 'ls', path: null }])).toMatchObject({ looks: [{ kind: 'search', name: '' }, { kind: 'list', name: '' }] });
    // Held to 50, each name to 500.
    const many = ran(Array.from({ length: 60 }, (_, n) => ({ type: 'read', command: 'cat', name: String(n), path: `/${'x'.repeat(600)}${String(n)}` })));
    expect(many?.kind === 'command' ? [many.looks?.length, many.looks?.[0]?.name.length] : null).toEqual([50, 500]);
  });
  test('none when one does anything else, or there are none: it is a command', () => {
    for (const actions of [[{ type: 'read', command: 'cat a', name: 'a', path: '/a' }, { type: 'unknown', command: 'rm a' }], [], null, 'read', [null]]) {
      const i = ran(actions);
      expect(i).toMatchObject({ kind: 'command' });
      expect(i !== null && 'looks' in i).toBe(false);
    }
  });
});
