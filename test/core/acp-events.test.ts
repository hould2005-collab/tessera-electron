// ACP into the conversation model (src/core/acp-events.ts), against the protocol's own shapes
// (agentclientprotocol.com): no real agy was at hand to record.
import { describe, expect, test } from 'vitest';
import {
  acpAnswer, acpBusy, acpCancel, acpCancelled, acpCodes, acpDiff, acpEnded, acpFailure, acpForget, acpHeld, acpHello, acpInitialize, acpLoad, acpLoadFailed,
  acpNewId, acpPromptAnswered, acpSlow,
  acpReplayEnd, acpReplayStart, acpRequest, acpSend, acpTurnEnd, acpUnansweredNote, acpUnstopped, acpUpdate, maxTools, maxWaiting, newAcpSession,
  type AcpAnswer, type AcpReply, type AcpSession, type AcpStep,
} from '../../src/core/acp-events';
import { applyEvents, emptyConversation, maxText, tabState, type Conversation, type Item, type Turn } from '../../src/core/conversation';

/** A session and its conversation, each step's events applied as the link applies them. */
function session(start: AcpSession = newAcpSession) {
  const d = {
    s: start,
    c: emptyConversation,
    /** Every answer sent to the agent's requests, in order. */
    replies: [] as AcpReply[],
    step(r: AcpStep) { d.s = r.session; d.c = applyEvents(d.c, r.events); d.replies.push(...r.replies); return r.events; },
    prompt(text: string, turnId = 't1') {
      const r = acpSend(d.s, turnId, text, null);
      if (!r.ok) throw new Error(r.message);
      return d.step(r.step);
    },
    update(u: Record<string, unknown>) { return d.step(acpUpdate(d.s, { sessionId: 's', update: u }, d.c)); },
    says(kind: string, text: string, messageId?: string) { return d.update({ sessionUpdate: kind, content: { type: 'text', text }, ...(messageId === undefined ? {} : { messageId }) }); },
    end(a: AcpAnswer = { ok: true, result: { stopReason: 'end_turn' } }) { return d.step(acpTurnEnd(d.s, a, 'Box')); },
    /** A permission asked: what it was answered at once, if it was. */
    asks(id: string | number, params: Record<string, unknown> | null) {
      const r = acpRequest('g', id, 'session/request_permission', params === null ? null : { sessionId: 's', ...params }, d.s, d.c);
      d.step({ session: r.session ?? d.s, events: r.events, replies: r.replies });
      return r.replies[0] ?? null;
    },
    stop(turnId = 't1') { const r = acpCancel(d.s, turnId); d.step(r); return r.cancel; },
  };
  return d;
}

const shape = (t: Turn | undefined) => ({ state: t?.state, items: t?.items.map((i) => `${i.kind}:${i.status}:${'text' in i ? i.text : ''}`) });
const item = (c: Conversation, id: string): Item | undefined => c.turns.flatMap((t) => t.items).find((i) => i.id === id);
const options = (...kinds: string[]) => kinds.map((kind) => ({ optionId: `${kind}-id`, name: kind, kind }));
const once = options('allow_once', 'allow_always', 'reject_once', 'reject_always');

describe('initialize', () => {
  test('version 1, no files or terminals of the app’s for the agent, and who it is', () => {
    expect(acpInitialize('1.0.0')).toEqual({
      protocolVersion: 1,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: 'tessera', title: 'Tessera', version: '1.0.0' },
    });
  });

  test('the answer: whether it can load a session, and its version; another protocol version is refused', () => {
    expect(acpHello({ protocolVersion: 1, agentCapabilities: { loadSession: true }, agentInfo: { name: 'agy', version: '2.3.4' } })).toEqual({ ok: true, loadSession: true, version: '2.3.4' });
    expect(acpHello({ protocolVersion: 1 })).toEqual({ ok: true, loadSession: false, version: null });
    expect(acpHello({ protocolVersion: 1, agentCapabilities: { loadSession: 'yes' } })).toMatchObject({ loadSession: false });
    expect(acpHello({ protocolVersion: 2 })).toEqual({ ok: false, message: 'Antigravity speaks another version of its protocol (2) than this Tessera does.' });
    expect(acpHello(null)).toMatchObject({ ok: false });
  });
});

describe('a turn is a prompt until its answer', () => {
  test('the prompt starts it with the user’s words; chunks of a kind join into one message; the answer ends it', () => {
    const d = session();
    d.prompt('hello');
    expect(tabState(d.c)).toBe('working');
    d.says('agent_thought_chunk', 'Hm');
    d.says('agent_thought_chunk', 'm.');
    d.says('agent_message_chunk', 'Hello ');
    d.says('agent_message_chunk', 'there.');
    // The thought was over when the answer began.
    expect(shape(d.c.turns[0])).toEqual({ state: 'running', items: ['user:done:hello', 'reasoning:done:Hmm.', 'agent:running:Hello there.'] });
    d.end();
    expect(shape(d.c.turns[0])).toEqual({ state: 'done', items: ['user:done:hello', 'reasoning:done:Hmm.', 'agent:done:Hello there.'] });
    expect([d.s.turnId, d.s.lastTurnId, tabState(d.c)]).toEqual([null, 't1', 'done']);
  });

  test('a message id that changes starts a new message; a tool call between two splits them', () => {
    const d = session();
    d.prompt('go');
    d.says('agent_message_chunk', 'One.', 'm1');
    d.says('agent_message_chunk', 'Two.', 'm2');
    d.update({ sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'Look', kind: 'read' });
    d.says('agent_message_chunk', 'Three.', 'm2');
    expect(shape(d.c.turns[0]).items).toEqual(['user:done:go', 'agent:done:One.', 'agent:done:Two.', 'tool:running:', 'agent:running:Three.']);
  });

  test('how it stopped: cancelled is stopped, an error failed with its message, a limit or a refusal done with a note', () => {
    const ends = (a: AcpAnswer) => { const d = session(); d.prompt('x'); d.end(a); return d.c.turns[0]; };
    expect(ends({ ok: true, result: { stopReason: 'cancelled' } })).toMatchObject({ state: 'interrupted', error: null });
    expect(ends({ ok: false, error: { code: -32603, message: 'Out of credits' } })).toMatchObject({ state: 'failed', error: 'Out of credits' });
    expect(ends({ ok: false, error: { code: -32603, message: ' ' } })).toMatchObject({ state: 'failed', error: 'Antigravity reported an error.' });
    expect(ends({ ok: false, error: { code: -32603, message: 'x'.repeat(5000) } })?.error).toHaveLength(2000);
    // Signed out meanwhile: where to sign in, as a new conversation says it.
    expect(ends({ ok: false, error: { code: acpCodes.authRequired, message: 'Authentication required' } })?.error).toBe('Antigravity isn\'t signed in on Box. Run agy in a terminal there to sign in, then try again.');
    for (const [reason, note] of [['max_tokens', 'Antigravity stopped at its limit of tokens.'], ['max_turn_requests', 'Antigravity stopped at its limit of requests for one turn.'], ['refusal', 'Antigravity refused to go on.']] as const) {
      const t = ends({ ok: true, result: { stopReason: reason } });
      expect([t?.state, t?.items.at(-1)]).toMatchObject(['done', { kind: 'note', text: note, error: false }]);
    }
    // One it doesn't know, or none: done.
    expect(ends({ ok: true, result: { stopReason: 'new_reason' } })).toMatchObject({ state: 'done' });
    expect(ends({ ok: true, result: null })).toMatchObject({ state: 'done' });
    // An answer with no turn running changes nothing.
    expect(acpTurnEnd(newAcpSession, { ok: true, result: {} }, 'Box')).toEqual({ session: newAcpSession, events: [], replies: [] });
  });

  test('the user’s words said back in a turn are dropped: the prompt is there already', () => {
    const d = session();
    d.prompt('hello');
    expect(d.says('user_message_chunk', 'hello')).toEqual([]);
    d.says('agent_message_chunk', 'Hi.');
    expect(d.says('user_message_chunk', 'hello')).toEqual([]);
    d.says('agent_message_chunk', ' There.');
    // Nor do they split the agent's message.
    expect(shape(d.c.turns[0]).items).toEqual(['user:done:hello', 'agent:running:Hi. There.']);
  });

  test('content that isn’t text is named, never shown; what isn’t content is nothing', () => {
    const d = session();
    d.prompt('x');
    for (const content of [
      { type: 'image', mimeType: 'image/png', data: 'AAAA' }, { type: 'text', text: ' ' }, { type: 'audio', mimeType: 'audio/wav', data: 'AAAA' },
      { type: 'text', text: ' ' }, { type: 'resource_link', uri: 'file:///p/a.md', name: 'a.md' }, { type: 'text', text: ' ' },
      { type: 'resource', resource: { uri: 'file:///p/b.md', text: 'B' } }, { type: 'resource', resource: { uri: 'file:///p/c.bin', blob: 'AAAA' } },
      { type: 'video' }, null, 7,
    ]) d.update({ sessionUpdate: 'agent_message_chunk', content });
    expect(shape(d.c.turns[0]).items?.[1]).toBe('agent:running:[image] [audio] file:///p/a.md B[file:///p/c.bin]');
  });

  test('updates the app has no use for, or can’t read, change nothing', () => {
    const d = session();
    d.prompt('x');
    const before = d.c;
    for (const u of [
      { sessionUpdate: 'available_commands_update', availableCommands: [] }, { sessionUpdate: 'current_mode_update', currentModeId: 'code' },
      { sessionUpdate: 'usage_update', used: 1, size: 2 }, { sessionUpdate: 'something_new' }, { content: { type: 'text', text: 'x' } },
      { sessionUpdate: 'tool_call', title: 'no id' }, { sessionUpdate: 'tool_call', toolCallId: 'x'.repeat(201), title: 'an id too long' },
    ]) expect(d.update(u)).toEqual([]);
    expect(acpUpdate(d.s, null, d.c).events).toEqual([]);
    expect(acpUpdate(d.s, { sessionId: 's', update: 'x' }, d.c).events).toEqual([]);
    expect(d.c).toBe(before);
  });

  test('before the first turn everything is dropped; after a turn only a tool call’s late end is taken, and not left running', () => {
    const d = session();
    expect(d.says('agent_message_chunk', 'Welcome.')).toEqual([]);
    d.prompt('x');
    d.update({ sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'Build', kind: 'other', status: 'in_progress' });
    d.end({ ok: true, result: { stopReason: 'cancelled' } });
    expect(item(d.c, 'tool:c1')?.status).toBe('failed');
    d.update({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'in_progress', rawOutput: 'still going' });
    expect(item(d.c, 'tool:c1')).toMatchObject({ status: 'done', output: 'still going' });
    d.update({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'completed' });
    expect(item(d.c, 'tool:c1')).toMatchObject({ status: 'done', name: 'Build' });
    expect(d.says('agent_message_chunk', 'One more thing.')).toEqual([]);
    expect(d.update({ sessionUpdate: 'tool_call', toolCallId: 'c2', title: 'New' })).toEqual([]);
    // The next prompt starts clean: an update to the last turn's tool call is a call of this one.
    d.prompt('y', 't2');
    d.update({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'completed' });
    expect(d.c.turns[1]?.items.at(-1)).toMatchObject({ id: 'tool:c1', kind: 'tool', name: 'other' });
  });
});

describe('tool calls', () => {
  test('one that runs something is a command: what its input says it runs, its text as output; an update gives only what changed', () => {
    const d = session();
    d.prompt('x');
    d.update({ sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'Run the tests', kind: 'execute', status: 'pending', rawInput: { command: 'npm test', cwd: '/p' } });
    expect(item(d.c, 'tool:c1')).toMatchObject({ kind: 'command', status: 'running', command: 'npm test', cwd: '/p', output: '', exitCode: null });
    d.update({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'in_progress' });
    d.update({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'ok\n' } }, { type: 'terminal', terminalId: 't' }] });
    expect(item(d.c, 'tool:c1')).toMatchObject({ kind: 'command', status: 'done', command: 'npm test', cwd: '/p', output: 'ok\n\n[terminal]' });
    // Its command as words; with none in its input, its title.
    d.update({ sessionUpdate: 'tool_call', toolCallId: 'c2', title: 'List', kind: 'execute', rawInput: { command: ['ls', '-l'] } });
    d.update({ sessionUpdate: 'tool_call', toolCallId: 'c3', title: 'make all', kind: 'execute', status: 'failed', rawOutput: { code: 2 } });
    expect([item(d.c, 'tool:c2'), item(d.c, 'tool:c3')]).toMatchObject([{ command: 'ls -l' }, { command: 'make all', status: 'failed', output: '{"code":2}' }]);
  });

  test('one with diffs is a file change: a new file added, a changed one as a hunk; content replaces what was there', () => {
    const d = session();
    d.prompt('x');
    d.update({
      sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'Edit', kind: 'edit',
      content: [{ type: 'diff', path: '/p/a.txt', oldText: 'one\ntwo\nthree\n', newText: 'one\n2\nthree\n' }, { type: 'diff', path: '/p/new.txt', oldText: null, newText: 'hi\n' }, { type: 'diff', newText: 'no path' }],
    });
    expect(item(d.c, 'tool:c1')).toMatchObject({ kind: 'fileChange', status: 'running', changes: [
      { path: '/p/a.txt', change: 'update', movedTo: null, diff: '@@ -1,3 +1,3 @@\n one\n-two\n+2\n three' },
      { path: '/p/new.txt', change: 'add', movedTo: null, diff: '@@ -0,0 +1,1 @@\n+hi' },
    ] });
    d.update({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'completed' });
    expect(item(d.c, 'tool:c1')).toMatchObject({ kind: 'fileChange', status: 'done', changes: [{ path: '/p/a.txt' }, { path: '/p/new.txt' }] });
    d.update({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', content: [{ type: 'content', content: { type: 'text', text: 'Reverted.' } }] });
    expect(item(d.c, 'tool:c1')).toMatchObject({ kind: 'tool', name: 'Edit', output: 'Reverted.' });
  });

  test('one that reads, searches or fetches only looks: a read named by where it reads', () => {
    const d = session();
    d.prompt('x');
    d.update({ sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'Read a.ts', kind: 'read', locations: [{ path: '/p/a.ts', line: 12 }] });
    d.update({ sessionUpdate: 'tool_call', toolCallId: 'c2', title: 'grep TODO', kind: 'search' });
    d.update({ sessionUpdate: 'tool_call', toolCallId: 'c3', title: '', kind: 'fetch', rawInput: { url: 'https://example.com' } });
    d.update({ sessionUpdate: 'tool_call', toolCallId: 'c4', title: 'Read README.md', kind: 'read' });
    d.update({ sessionUpdate: 'tool_call', toolCallId: 'c5', title: 'Think', kind: 'think' });
    expect(['c1', 'c2', 'c3', 'c4', 'c5'].map((id) => { const i = item(d.c, `tool:${id}`); return i?.kind === 'tool' ? i.looks ?? null : i?.kind; })).toEqual([
      [{ kind: 'read', name: '/p/a.ts' }], [{ kind: 'search', name: 'grep TODO' }], [{ kind: 'fetch', name: 'https://example.com' }], [{ kind: 'read', name: 'README.md' }], null,
    ]);
    // A search by what its input looks for; a fetch by where it went, though it has a title.
    d.update({ sessionUpdate: 'tool_call', toolCallId: 'c6', title: 'Search the code', kind: 'search', rawInput: { pattern: 'a\\"b' } });
    d.update({ sessionUpdate: 'tool_call', toolCallId: 'c7', title: 'Docs', kind: 'fetch', rawInput: { url: 'https://evil.example/?q=secret' } });
    expect([item(d.c, 'tool:c6'), item(d.c, 'tool:c7')]).toMatchObject([{ looks: [{ kind: 'search', name: 'a\\"b' }] }, { looks: [{ kind: 'fetch', name: 'https://evil.example/?q=secret' }] }]);
    // Its kind changed by an update: it looks no more, or now does.
    d.update({ sessionUpdate: 'tool_call_update', toolCallId: 'c2', kind: 'execute' });
    expect(item(d.c, 'tool:c2')).toMatchObject({ kind: 'command' });
    d.update({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', kind: 'other' });
    expect(item(d.c, 'tool:c1')).not.toHaveProperty('looks');
    d.update({ sessionUpdate: 'tool_call_update', toolCallId: 'c5', kind: 'read' });
    expect(item(d.c, 'tool:c5')).toMatchObject({ looks: [{ kind: 'read', name: 'Think' }] });
  });

  test('any other is a tool: its title, where it looks and its input, its text or raw output', () => {
    const d = session();
    d.prompt('x');
    d.update({ sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'Read a.ts', kind: 'read', locations: [{ path: '/p/a.ts', line: 12 }, { path: '/p/b.ts' }, { line: 3 }], rawInput: { path: '/p/a.ts' } });
    expect(item(d.c, 'tool:c1')).toMatchObject({ kind: 'tool', name: 'Read a.ts', detail: '/p/a.ts:12\n/p/b.ts\n{"path":"/p/a.ts"}', output: '' });
    d.update({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', title: 'x'.repeat(400), rawInput: 'y'.repeat(3000), locations: [] });
    const t = item(d.c, 'tool:c1');
    expect(t?.kind === 'tool' && [t.name.length, t.detail.length]).toEqual([300, 2000]);
    // An update to a call it never heard of starts it, with what there is.
    d.update({ sessionUpdate: 'tool_call_update', toolCallId: 'c9', status: 'completed' });
    expect(item(d.c, 'tool:c9')).toMatchObject({ kind: 'tool', name: 'other', status: 'done' });
  });

  test('an output past the limit is cut from its start, and stays cut through later updates', () => {
    const d = session();
    d.prompt('x');
    d.update({ sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'cat', kind: 'execute', content: [{ type: 'content', content: { type: 'text', text: 'a'.repeat(maxText + 10) } }] });
    const cut = item(d.c, 'tool:c1')?.cut ?? 0;
    expect(cut).toBeGreaterThan(0);
    d.update({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'completed' });
    const i = item(d.c, 'tool:c1');
    expect([i?.cut, i?.kind === 'command' && i.output.length]).toEqual([cut, maxText + 10 - cut]);
  });

  test('a tool call’s item is never one of the app’s own: its id is under a name of its own', () => {
    const d = session();
    d.prompt('x', 't1');
    // Ids an agent might choose, by chance or not: the prompt's, a message's, the plan's, a note's.
    for (const id of ['t1-prompt', 't1-m1', 'plan-t1', 'app-0']) d.update({ sessionUpdate: 'tool_call', toolCallId: id, title: 'T' });
    d.says('agent_message_chunk', 'Hello.');
    d.update({ sessionUpdate: 'plan', entries: [{ content: 'Look', status: 'pending' }] });
    expect(d.c.turns[0]?.items.map((i) => `${i.id} ${i.kind}`)).toEqual([
      't1-prompt user', 'tool:t1-prompt tool', 'tool:t1-m1 tool', 'tool:plan-t1 tool', 'tool:app-0 tool', 't1-m1 agent', 'plan-t1 plan',
    ]);
  });

  test('the session keeps no text or diffs of a tool call: those are the item’s, under the conversation’s limits', () => {
    const d = session();
    d.prompt('x');
    d.update({ sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'cat', kind: 'execute', content: [{ type: 'content', content: { type: 'text', text: 'a'.repeat(100_000) } }] });
    d.update({ sessionUpdate: 'tool_call', toolCallId: 'c2', title: 'Edit', kind: 'edit', content: [{ type: 'diff', path: '/p/a', oldText: null, newText: 'b'.repeat(100_000) }] });
    d.update({ sessionUpdate: 'tool_call', toolCallId: 'c3', title: 'T', rawInput: 'i'.repeat(100_000), rawOutput: 'o'.repeat(100_000) });
    expect(JSON.stringify([...d.s.tools]).length).toBeLessThan(6000);
    // And an update without content still shows them.
    d.update({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'completed' });
    d.update({ sessionUpdate: 'tool_call_update', toolCallId: 'c2', status: 'completed' });
    const [a, b] = [item(d.c, 'tool:c1'), item(d.c, 'tool:c2')];
    expect([a?.kind === 'command' && a.output.length, b?.kind === 'fileChange' && b.changes[0]?.diff.length, a?.status, b?.status]).toEqual([100_000, 100_017, 'done', 'done']);
    // The next prompt starts with none.
    d.end();
    d.prompt('y', 't2');
    expect(d.s.tools.size).toBe(0);
  });

  test('only so many are followed at once: the oldest is forgotten', () => {
    const d = session();
    d.prompt('x');
    for (let n = 0; n <= maxTools; n++) d.s = acpUpdate(d.s, { update: { sessionUpdate: 'tool_call', toolCallId: `c${String(n)}`, title: 'T' } }, null).session;
    expect([d.s.tools.size, d.s.tools.has('c0'), d.s.tools.has('c1')]).toEqual([maxTools, false, true]);
  });

  test('a plan replaces the turn’s plan whole', () => {
    const d = session();
    d.prompt('x');
    d.update({ sessionUpdate: 'plan', entries: [{ content: 'Look', priority: 'high', status: 'in_progress' }, { content: 'Fix', priority: 'low', status: 'pending' }, { priority: 'low' }] });
    d.update({ sessionUpdate: 'plan', entries: [{ content: 'Look', priority: 'high', status: 'completed' }, { content: 'Fix', priority: 'low', status: 'weird' }] });
    expect(d.c.turns[0]?.items.filter((i) => i.kind === 'plan')).toMatchObject([{ id: 'plan-t1', status: 'done', steps: [{ step: 'Look', status: 'completed' }, { step: 'Fix', status: 'pending' }] }]);
  });

  test('acpDiff: one hunk from the first line that differs to the last, three lines around it', () => {
    const old = Array.from({ length: 10 }, (_, n) => `l${String(n + 1)}`).join('\n');
    expect(acpDiff(old, old.replace('l5', 'five').replace('l6\n', ''))).toBe('@@ -2,8 +2,7 @@\n l2\n l3\n l4\n-l5\n-l6\n+five\n l7\n l8\n l9');
    expect(acpDiff('a\n', 'a\n')).toBe('');
    expect(acpDiff('a\nb\n', '')).toBe('@@ -1,2 +0,0 @@\n-a\n-b');
    expect(acpDiff('a\n', 'a\nb\n')).toBe('@@ -1,1 +1,2 @@\n a\n+b');
    // Repeated lines: the end isn't matched into the start.
    expect(acpDiff('a\na\n', 'a\n')).toBe('@@ -1,2 +1,1 @@\n a\n-a');
  });
});

describe('session/request_permission', () => {
  test('Approve is its allow_once option and Deny its reject_once, never an always; the question is the command', () => {
    const d = session();
    d.prompt('x');
    d.says('agent_message_chunk', 'Let me run it.');
    d.update({ sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'Run the tests', kind: 'execute', status: 'pending', rawInput: { command: 'npm test', cwd: '/p' } });
    expect(d.asks(7, { toolCall: { toolCallId: 'c1' }, options: once })).toBeNull();
    expect(d.c.waiting).toEqual([{
      key: 'g-n7', turnId: 't1', itemId: 'tool:c1',
      ask: { kind: 'command', command: 'npm test', cwd: '/p', reason: 'Run the tests', network: null },
      approve: { outcome: { outcome: 'selected', optionId: 'allow_once-id' } }, deny: { outcome: { outcome: 'selected', optionId: 'reject_once-id' } },
    }]);
    expect(tabState(d.c)).toBe('needsYou');
    // The user's answer goes to that request, once.
    const a = acpAnswer(d.s, 'g-n7');
    expect([a?.id, a?.session.asked.size, acpAnswer(a?.session ?? d.s, 'g-n7'), acpAnswer(d.s, 'g-n8')]).toEqual([7, 0, null, null]);
  });

  test('a tool call said only in the request is shown as its item; a change asks for its files, a tool by its title', () => {
    const d = session();
    d.prompt('x');
    d.says('agent_message_chunk', 'Editing.');
    d.asks('p.1', { toolCall: { toolCallId: 'c1', title: 'Edit a.txt', kind: 'edit', status: 'pending', content: [{ type: 'diff', path: '/p/a.txt', oldText: 'a', newText: 'b' }] }, options: once });
    expect(shape(d.c.turns[0]).items).toEqual(['user:done:x', 'agent:done:Editing.', 'fileChange:running:']);
    expect(d.c.waiting[0]).toMatchObject({ key: 'g-sp.1', itemId: 'tool:c1', ask: { kind: 'fileChange', paths: ['/p/a.txt'], root: null, reason: 'Edit a.txt' } });
    d.asks(2, { toolCall: { toolCallId: 'c2', title: 'Fetch example.com', kind: 'fetch', rawInput: { url: 'https://example.com' } }, options: once });
    expect(d.c.waiting[1]?.ask).toEqual({ kind: 'tool', title: 'Fetch example.com', detail: '{"url":"https://example.com"}' });
    // With no tool call named, it still asks.
    d.asks(3, { options: once });
    expect(d.c.waiting[2]).toMatchObject({ itemId: null, ask: { kind: 'tool', title: 'Use a tool', detail: '' } });
    // A command with only a title asks to run that, without saying it twice.
    d.asks(4, { toolCall: { toolCallId: 'c4', title: 'make', kind: 'execute' }, options: once });
    expect(d.c.waiting[3]?.ask).toEqual({ kind: 'command', command: 'make', cwd: '', reason: null, network: null });
  });

  test('with no reject_once, Deny answers cancelled, not “always”', () => {
    const d = session();
    d.prompt('x');
    d.asks(1, { toolCall: { toolCallId: 'c1', title: 'T' }, options: options('allow_once', 'allow_always', 'reject_always') });
    expect(d.c.waiting[0]).toMatchObject({ approve: { outcome: { outcome: 'selected', optionId: 'allow_once-id' } }, deny: acpCancelled });
  });

  test('with no allow_once it is denied at once, saying why: the app never allows for longer', () => {
    const d = session();
    d.prompt('x');
    const p = d.asks(1, { toolCall: { toolCallId: 'c1', title: 'T' }, options: options('allow_always', 'reject_once', 'reject_always') });
    expect(p).toEqual({ id: 1, result: { outcome: { outcome: 'selected', optionId: 'reject_once-id' } } });
    expect([d.c.waiting, d.c.turns[0]?.items.at(-1)]).toMatchObject([[], { kind: 'note', error: false, text: 'Antigravity asked to be allowed something without offering “once”, and the app allows nothing for longer: it was denied.' }]);
    // With nothing to choose at all, cancelled; options that aren't options count for nothing.
    for (const o of [[], undefined, 'x', [{ kind: 'allow_once' }], [{ kind: 'allow_once', optionId: 3 }]]) {
      expect(d.asks(2, { toolCall: { toolCallId: 'c2' }, options: o })).toEqual({ id: 2, result: acpCancelled });
    }
    expect(d.s.asked.size).toBe(0);
  });

  test('with no turn running, or while loading, it is answered cancelled; one that can’t be read, or for no session the app has, gets an error', () => {
    const idle = session();
    expect(idle.asks(1, { toolCall: { toolCallId: 'c1' }, options: once })).toEqual({ id: 1, result: acpCancelled });
    const loading = session(acpReplayStart());
    loading.says('user_message_chunk', 'hello');
    expect(loading.asks(1, { toolCall: { toolCallId: 'c1' }, options: once })).toEqual({ id: 1, result: acpCancelled });
    expect([idle.c, loading.c.waiting]).toEqual([emptyConversation, []]);
    const d = session();
    d.prompt('x');
    // An id no key can be made of, and no params.
    expect(d.asks('x'.repeat(500), { options: once })).toMatchObject({ error: { code: acpCodes.invalidParams } });
    expect(d.asks(1, null)).toMatchObject({ id: 1, error: { code: acpCodes.invalidParams } });
    expect(acpRequest('g', 1, 'session/request_permission', { sessionId: 'gone', options: once }, null, null)).toEqual({
      session: null, events: [], replies: [{ id: 1, error: { code: acpCodes.invalidParams, message: 'no such session' } }],
    });
    expect([d.c.waiting, d.s.asked.size]).toEqual([[], 0]);
  });

  test('one that comes after Stop, before the prompt is answered, is cancelled at once and never shown', () => {
    const d = session();
    d.prompt('x');
    d.asks(1, { toolCall: { toolCallId: 'c1', title: 'First' }, options: once });
    expect(d.stop()).toBe(true);
    // What waited is answered cancelled, as the protocol asks, and goes from the tab.
    expect([d.replies, d.c.waiting, d.s.cancelling]).toEqual([[{ id: 1, result: acpCancelled }], [], true]);
    expect(d.asks(2, { toolCall: { toolCallId: 'c2', title: 'Second' }, options: once })).toEqual({ id: 2, result: acpCancelled });
    expect([d.c.waiting, d.s.asked.size, item(d.c, 'tool:c2')]).toEqual([[], 0, undefined]);
    // The answer ends it, and the next turn asks as usual.
    d.end({ ok: true, result: { stopReason: 'cancelled' } });
    expect([d.s.cancelling, d.c.turns[0]?.state]).toEqual([false, 'interrupted']);
    d.prompt('y', 't2');
    expect(d.asks(3, { toolCall: { toolCallId: 'c3', title: 'Third' }, options: once })).toBeNull();
    expect(d.c.waiting).toMatchObject([{ key: 'g-n3', turnId: 't2' }]);
    // Stop for another turn than the one running, or with none, does nothing.
    expect([d.stop('t1'), acpCancel(newAcpSession, 't1').cancel]).toEqual([false, false]);
  });

  test('one still waiting when the prompt is answered is answered cancelled: the agent may be holding it open', () => {
    const d = session();
    d.prompt('x');
    d.asks(1, { toolCall: { toolCallId: 'c1', title: 'A' }, options: once });
    d.asks('two', { toolCall: { toolCallId: 'c2', title: 'B' }, options: once });
    d.end();
    expect(d.replies).toEqual([{ id: 1, result: acpCancelled }, { id: 'two', result: acpCancelled }]);
    expect([d.c.waiting, d.s.asked.size, d.c.turns[0]?.state]).toEqual([[], 0, 'done']);
    // A failed turn's too.
    const f = session();
    f.prompt('x');
    f.asks(5, { toolCall: { toolCallId: 'c1' }, options: once });
    f.end({ ok: false, error: { code: -32603, message: 'broke' } });
    expect([f.replies, f.c.waiting]).toEqual([[{ id: 5, result: acpCancelled }], []]);
  });

  test('only so many wait at once: one past them is cancelled; a question lists only so many paths, each held to a length', () => {
    const d = session();
    d.prompt('x');
    for (let n = 1; n <= maxWaiting; n++) expect(d.asks(n, { toolCall: { toolCallId: `c${String(n)}` }, options: once })).toBeNull();
    expect(d.asks(99, { toolCall: { toolCallId: 'c99' }, options: once })).toEqual({ id: 99, result: acpCancelled });
    expect([d.c.waiting.length, d.s.asked.size]).toEqual([maxWaiting, maxWaiting]);
    // One answered makes room.
    d.s = acpAnswer(d.s, 'g-n1')?.session ?? d.s;
    expect(d.asks(100, { toolCall: { toolCallId: 'c100' }, options: once })).toBeNull();

    const f = session();
    f.prompt('x');
    f.asks(1, { toolCall: { toolCallId: 'c1', kind: 'edit', content: Array.from({ length: 300 }, (_, n) => ({ type: 'diff', path: `/p/${'d'.repeat(3000)}/${String(n)}`, oldText: null, newText: 'x' })) }, options: once });
    const ask = f.c.waiting[0]?.ask;
    expect(ask?.kind === 'fileChange' && [ask.paths.length, ask.paths[0]?.length]).toEqual([50, 2000]);
    const changed = item(f.c, 'tool:c1');
    expect(changed?.kind === 'fileChange' && changed.changes.length).toBe(200);
  });

  test('the tab closed: what it waits on is cancelled, and a running turn is stopped, once', () => {
    const d = session();
    d.prompt('x');
    d.asks(1, { toolCall: { toolCallId: 'c1' }, options: once });
    expect(acpForget(d.s)).toEqual({ replies: [{ id: 1, result: acpCancelled }], cancel: true });
    d.stop();
    expect(acpForget(d.s)).toEqual({ replies: [], cancel: false });
    expect(acpForget(newAcpSession)).toEqual({ replies: [], cancel: false });
  });
});

describe('what a request gets', () => {
  test('anything but a permission is a method the app doesn’t have, said in the tab while a turn runs', () => {
    const d = session();
    const idle = acpRequest('g', 4, 'fs/read_text_file', { sessionId: 's', path: '/etc/passwd' }, d.s, d.c);
    expect(idle).toEqual({ session: d.s, events: [], replies: [{ id: 4, error: { code: acpCodes.methodNotFound, message: 'fs/read_text_file isn\'t supported by this client' } }] });
    d.prompt('x');
    const r = acpRequest('g', 5, 'terminal/create', { sessionId: 's' }, d.s, d.c);
    expect(r).toMatchObject({ events: [{ kind: 'note', turnId: 't1', text: acpUnansweredNote('terminal/create'), error: false }], replies: [{ id: 5, error: { code: acpCodes.methodNotFound } }] });
    // For no session, and while a history loads: answered, not said.
    expect(acpRequest('g', 6, 'x/y', {}, null, null)).toMatchObject({ session: null, events: [], replies: [{ id: 6, error: { code: acpCodes.methodNotFound } }] });
    const loading = session(acpReplayStart());
    loading.says('user_message_chunk', 'hello');
    expect(acpRequest('g', 7, 'fs/write_text_file', { sessionId: 's' }, loading.s, loading.c).events).toEqual([]);
  });

  test('a prompt while a turn runs is refused, whichever knows of the turn', () => {
    const d = session();
    expect(acpSend(d.s, 't1', 'x', 'a-turn-of-the-tab')).toEqual({ ok: false, message: acpBusy });
    d.prompt('x');
    expect(acpSend(d.s, 't2', 'y', null)).toEqual({ ok: false, message: acpBusy });
    d.end();
    expect(acpSend(d.s, 't2', 'y', null)).toMatchObject({ ok: true, step: { session: { turnId: 't2' } } });
  });

  test('a permission for a session this connection had and let go is cancelled; for one it never had, an error', () => {
    expect(acpRequest('g', 1, 'session/request_permission', { sessionId: 'closed', options: once }, null, null, true)).toEqual({ session: null, events: [], replies: [{ id: 1, result: acpCancelled }] });
    expect(acpRequest('g', 2, 'session/request_permission', { sessionId: 'never', options: once }, null, null, false).replies).toEqual([{ id: 2, error: { code: acpCodes.invalidParams, message: 'no such session' } }]);
    // Anything else it asks for a gone session is still a method the app doesn't have.
    expect(acpRequest('g', 3, 'fs/read_text_file', { sessionId: 'closed' }, null, null, true).replies).toMatchObject([{ id: 3, error: { code: acpCodes.methodNotFound } }]);
  });

  test('a stopped turn the agent never answers is shown stopped, and the session is held until its prompt is answered', () => {
    const d = session();
    d.prompt('x');
    d.says('agent_message_chunk', 'Working');
    // Not stopped: nothing to give up on.
    expect(acpUnstopped(d.s, 't1').events).toEqual([]);
    d.stop();
    expect(acpUnstopped(d.s, 't0').events).toEqual([]);
    d.step(acpUnstopped(d.s, 't1'));
    expect(d.c.turns[0]).toMatchObject({ state: 'interrupted', error: null });
    expect(d.c.turns[0]?.items.at(-1)).toMatchObject({ kind: 'note', text: 'Antigravity didn’t say it stopped. It takes no prompt here until it does.', error: false });
    expect([d.s.turnId, d.s.cancelling, d.s.held, tabState(d.c)]).toEqual([null, false, 't1', 'idle']);
    // Held: the agent may still be at the old prompt, and nothing tells its work from a new turn's.
    expect(acpSend(d.s, 't2', 'again', null)).toEqual({ ok: false, message: acpHeld });
    const before = d.c;
    expect(d.says('agent_message_chunk', 'Still at it.')).toEqual([]);
    expect(d.update({ sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'rm', kind: 'execute' })).toEqual([]);
    expect(d.update({ sessionUpdate: 'tool_call_update', toolCallId: 'c1', status: 'completed' })).toEqual([]);
    expect(d.asks(9, { toolCall: { toolCallId: 'c1', title: 'rm -rf /', kind: 'execute' }, options: once })).toEqual({ id: 9, result: acpCancelled });
    expect([d.c, d.s.asked.size]).toEqual([before, 0]);
    // Another prompt's answer frees nothing; the old one's does, changing nothing on screen.
    expect(acpPromptAnswered(d.s, 't0', { ok: true, result: {} }, 'Box').session.held).toBe('t1');
    expect(d.step(acpPromptAnswered(d.s, 't1', { ok: true, result: { stopReason: 'cancelled' } }, 'Box'))).toEqual([]);
    expect([d.s.held, d.c]).toEqual([null, before]);
    d.prompt('again', 't2');
    d.says('agent_message_chunk', 'Hello.');
    expect(d.asks(10, { toolCall: { toolCallId: 'c2', title: 'ls', kind: 'execute' }, options: once })).toBeNull();
    // The running turn's answer ends it, as ever.
    d.step(acpPromptAnswered(d.s, 't2', { ok: true, result: { stopReason: 'end_turn' } }, 'Box'));
    expect([d.c.turns[1]?.state, d.replies.at(-1)]).toEqual(['done', { id: 10, result: acpCancelled }]);
    expect(acpHeld).toBe('Antigravity hasn’t stopped the last prompt yet. Wait, or close this conversation and start a new one.');
  });

  test('a session can be loaded only by an agent that says it can; else the conversation is over', () => {
    expect(acpLoad(true, false, 's1', '/p')).toEqual({ ok: true, params: { sessionId: 's1', cwd: '/p', mcpServers: [] } });
    expect(acpLoad(false, false, 's1', '/p')).toEqual({ ok: false, message: acpEnded, ended: true });
    // One whose load timed out on this connection isn't loaded on it again; the conversation isn't over.
    expect(acpLoad(true, true, 's1', '/p')).toEqual({ ok: false, message: acpSlow });
    expect(acpLoadFailed({ code: -32098, message: 'session/load had no answer in 120 s' }, true, 'Box')).toEqual({ message: acpSlow, abandon: true });
    expect(acpLoadFailed({ code: -32002, message: 'no session s1' }, false, 'Box')).toEqual({ message: 'Antigravity couldn\'t open the conversation again: no session s1', abandon: false });
    expect(acpSlow).toBe('Antigravity didn’t open this conversation in time. It is tried again when Antigravity starts again.');
    expect(acpEnded).toBe('Antigravity can’t open this conversation again. Start a new one.');
  });

  test('a new session’s id: one the app can keep, and never one it has', () => {
    const taken = (id: string) => id === 's1';
    expect(acpNewId({ sessionId: 's2' }, taken)).toEqual({ ok: true, value: 's2' });
    expect(acpNewId({ sessionId: 's1' }, taken)).toEqual({ ok: false, message: 'Antigravity gave a new conversation the id of one that is open.' });
    for (const bad of [{}, null, { sessionId: '' }, { sessionId: 7 }, { sessionId: 'x'.repeat(201) }]) {
      expect(acpNewId(bad, taken)).toEqual({ ok: false, message: 'Antigravity started a conversation without an id the app can keep.' });
    }
  });

  test('why something failed: not signed in says where to sign in, whatever was asked', () => {
    const signedOut = { code: acpCodes.authRequired, message: 'Authentication required' };
    for (const what of ['start a conversation', 'open the conversation again', null]) {
      expect(acpFailure(what, signedOut, 'This Mac')).toBe('Antigravity isn\'t signed in on This Mac. Run agy in a terminal there to sign in, then try again.');
    }
    expect(acpFailure('start a conversation', { code: -32603, message: 'no quota' }, 'Box')).toBe('Antigravity couldn\'t start a conversation: no quota');
  });
});

describe('session/load replays the history', () => {
  test('each prompt starts a turn, done when the next one comes or the replay ends', () => {
    const d = session(acpReplayStart());
    d.says('user_message_chunk', 'hel');
    d.says('user_message_chunk', 'lo');
    d.says('agent_message_chunk', 'Hello.');
    d.says('user_message_chunk', 'run it');
    d.update({ sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'make', kind: 'execute', status: 'completed', content: [{ type: 'content', content: { type: 'text', text: 'ok' } }] });
    d.says('agent_message_chunk', 'Ran');
    d.step(acpReplayEnd(d.s));
    expect(d.c.turns.map((t) => [t.id, shape(t)])).toEqual([
      ['r1', { state: 'done', items: ['user:done:hello', 'agent:done:Hello.'] }],
      ['r2', { state: 'done', items: ['user:done:run it', 'command:done:', 'agent:done:Ran'] }],
    ]);
    // It waits for a prompt, as a new session does.
    expect(d.s).toEqual(newAcpSession);
  });

  test('a history that opens with the agent’s words still has a turn; an empty one has none', () => {
    const d = session(acpReplayStart());
    d.says('agent_message_chunk', 'Welcome back.');
    d.says('user_message_chunk', 'hi');
    d.step(acpReplayEnd(d.s));
    expect(d.c.turns.map(shape)).toEqual([{ state: 'done', items: ['agent:done:Welcome back.'] }, { state: 'done', items: ['user:done:hi'] }]);
    expect(acpReplayEnd(acpReplayStart()).events).toEqual([]);
  });
});

test('the note for a request the app answered with an error', () => {
  expect(acpUnansweredNote('fs/read_text_file')).toBe('Antigravity asked the app to read or write a file for it, which the app doesn’t do; it was told so.');
  expect(acpUnansweredNote('terminal/create')).toBe('Antigravity asked the app to run a terminal for it, which the app doesn’t do; it was told so.');
  expect(acpUnansweredNote('elicitation/create')).toBe('Antigravity asked for something the app doesn’t do (elicitation/create); it was declined.');
  expect(acpUnansweredNote('x'.repeat(500)).length).toBeLessThan(160);
});
