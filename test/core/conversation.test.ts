import { describe, expect, test } from 'vitest';
import {
  applyEvent,
  applyEvents,
  askLine,
  emptyConversation,
  keepText,
  lastLine,
  makeItem,
  maxItems,
  maxText,
  maxTotalText,
  mergeTurns,
  reloadTurns,
  tabState,
  type Conversation,
  type ConversationEvent,
  type Item,
  type Turn,
  type Waiting,
} from '../../src/core/conversation';

const waiting = (key: string, turnId: string): Waiting => ({
  key, turnId, itemId: 'c', ask: { kind: 'command', command: 'rm -rf build', cwd: '/p', reason: null, network: null }, approve: 1, deny: 0,
});
const textOf = (i: Item | undefined) => (i !== undefined && 'text' in i ? i.text : undefined);
const text = (c: Conversation, turn: number, item: number) => textOf(c.turns[turn]?.items[item]);
const statuses = (t: Turn | undefined) => t?.items.map((i) => `${i.kind}:${i.status}`);
const started = (turnId: string): ConversationEvent => ({ kind: 'turnStarted', turnId });
const turn = (id: string, state: Turn['state'], items: Item[]): Turn => ({ id, state, items, error: null });
const user = (id: string, t: string) => makeItem(id, { kind: 'user', text: t }, 'done');
const agent = (id: string, t: string, status: Item['status'] = 'done') => makeItem(id, { kind: 'agent', text: t }, status);
/** One of the app's notes; `agentNote` one of the agent's (Codex's "compacted"). */
const note = (id: string, t: string) => makeItem(id, { kind: 'note', text: t, error: true, app: true }, 'done');
const agentNote = (id: string, t: string) => makeItem(id, { kind: 'note', text: t, error: false }, 'done');

describe('applyEvent', () => {
  test('deltas join onto an item, one not started yet is made, and the completed item replaces them', () => {
    let c = applyEvents(emptyConversation, [
      started('t'),
      { kind: 'delta', turnId: 't', itemId: 'm', to: 'text', text: 'Hel', make: { kind: 'agent', text: '' } },
      { kind: 'delta', turnId: 't', itemId: 'm', to: 'text', text: 'lo' },
      // A delta for an item that isn't there, with nothing to make: dropped.
      { kind: 'delta', turnId: 't', itemId: 'x', to: 'output', text: 'lost' },
    ]);
    expect(c.turns[0]?.items.map((i) => [i.id, i.status])).toEqual([['m', 'running']]);
    expect(text(c, 0, 0)).toBe('Hello');
    c = applyEvent(c, { kind: 'item', turnId: 't', item: agent('m', 'Hello.') });
    expect([text(c, 0, 0), c.turns[0]?.items[0]?.status]).toEqual(['Hello.', 'done']);
  });

  test("a command's output streams onto its output", () => {
    const c = applyEvents(emptyConversation, [
      started('t'),
      { kind: 'item', turnId: 't', item: makeItem('c', { kind: 'command', command: 'ls', cwd: '/', output: '', exitCode: null }) },
      { kind: 'delta', turnId: 't', itemId: 'c', to: 'output', text: 'a\n' },
      { kind: 'delta', turnId: 't', itemId: 'c', to: 'output', text: 'b\n' },
    ]);
    expect(c.turns[0]?.items[0]).toMatchObject({ kind: 'command', output: 'a\nb\n' });
  });

  test("only a turn's start (or a note) makes a turn: what comes for one the app doesn't have is dropped", () => {
    const c = applyEvents(emptyConversation, [
      { kind: 'item', turnId: 'x', item: agent('m', 'stray') },
      { kind: 'delta', turnId: 'x', itemId: 'm', to: 'text', text: 'more', make: { kind: 'agent', text: '' } },
      { kind: 'turnEnded', turnId: 'x', state: 'done', error: null },
    ]);
    expect(c).toEqual(emptyConversation);
  });

  test('a turn that ends other than done ends what was running in it as failed, and what waited on it', () => {
    const c = applyEvents(emptyConversation, [
      started('t'),
      { kind: 'item', turnId: 't', item: makeItem('c', { kind: 'command', command: 'make', cwd: '/', output: '', exitCode: null }) },
      { kind: 'asked', waiting: waiting('g1-n1', 't') },
      { kind: 'turnEnded', turnId: 't', state: 'interrupted', error: null },
    ]);
    expect([c.turns[0]?.state, c.turns[0]?.items[0]?.status, c.waiting]).toEqual(['interrupted', 'failed', []]);
  });

  test('a turn that ends done settles what never said it finished', () => {
    const c = applyEvents(emptyConversation, [started('t'), { kind: 'item', turnId: 't', item: agent('m', 'All done', 'running') }, { kind: 'turnEnded', turnId: 't', state: 'done', error: null }]);
    expect(statuses(c.turns[0])).toEqual(['agent:done']);
  });

  test('asked and resolved; the same key asked again is one question', () => {
    let c = applyEvents(emptyConversation, [started('t'), { kind: 'asked', waiting: waiting('g1-n1', 't') }, { kind: 'asked', waiting: waiting('g1-n1', 't') }]);
    expect(c.waiting).toHaveLength(1);
    expect(tabState(c)).toBe('needsYou');
    expect(lastLine(c)).toBe('Run rm -rf build?');
    c = applyEvent(c, { kind: 'resolved', key: 'g1-n1' });
    expect([c.waiting, tabState(c)]).toEqual([[], 'working']);
  });

  test('dropped: the running turn is cut off, and what it asked is lost, saying so', () => {
    const c = applyEvents(emptyConversation, [
      started('a'),
      { kind: 'turnEnded', turnId: 'a', state: 'done', error: null },
      started('b'),
      { kind: 'item', turnId: 'b', item: agent('m', 'Half', 'running') },
      { kind: 'asked', waiting: waiting('g1-n0', 'b') },
      { kind: 'dropped' },
    ]);
    expect(c.turns.map((t) => t.state)).toEqual(['done', 'cutOff']);
    expect(statuses(c.turns[1])).toEqual(['agent:failed', 'note:done']);
    expect(c.waiting).toEqual([]);
    expect([tabState(c), lastLine(c)]).toEqual(['failed', 'Cut off: the connection went']);
  });

  test("dropped: what waited on a turn that isn't running, or one the app no longer has, is said lost too", () => {
    const c = applyEvents(emptyConversation, [
      started('a'),
      { kind: 'turnEnded', turnId: 'a', state: 'done', error: null },
      { kind: 'asked', waiting: waiting('g1-n0', 'a') },
      { kind: 'asked', waiting: waiting('g1-n1', 'gone') },
      { kind: 'dropped' },
    ]);
    expect(c.turns.map((t) => t.state)).toEqual(['done']);
    expect(c.turns[0]?.items.map((i) => textOf(i)?.startsWith('What it asked for was lost'))).toEqual([true, true]);
    expect(c.waiting).toEqual([]);
  });

  test('a note goes in the turn it names, else the last; with no turn it makes one that is over', () => {
    let c = applyEvent(emptyConversation, { kind: 'note', turnId: null, text: 'Codex 0.140 on this host', error: false });
    expect([c.turns[0]?.id, c.turns[0]?.state, tabState(c)]).toEqual(['notes', 'done', 'done']);
    c = applyEvents(c, [started('t'), { kind: 'note', turnId: null, text: 'Retrying', error: false }]);
    expect(c.turns[1]?.items.map((i) => i.kind)).toEqual(['note']);
  });

  test('rolled back: the turn and those after it go, with what waited on them; one the app has no more changes nothing', () => {
    const c: Conversation = {
      ...emptyConversation,
      turns: [turn('a', 'done', [user('u1', 'hi')]), turn('b', 'done', [user('u2', 'go')]), turn('notes', 'done', [note('app-0', 'Lost')])],
      waiting: [waiting('k1', 'a'), waiting('k2', 'notes')],
    };
    const back = applyEvent(c, { kind: 'rolledBack', turnId: 'b' });
    expect([back.turns.map((t) => t.id), back.waiting.map((w) => w.key)]).toEqual([['a'], ['k1']]);
    expect(applyEvent(c, { kind: 'rolledBack', turnId: 'gone' })).toBe(c);
  });
});

describe("mergeTurns: the agent's record and what the app saw", () => {
  const seen: Turn[] = [
    turn('a', 'done', [user('u1', 'hi'), makeItem('c1', { kind: 'command', command: 'ls', cwd: '/', output: 'x', exitCode: 0 }, 'done')]),
    turn('b', 'running', [user('u2', 'go'), agent('m2', 'Hal', 'running')]),
    turn('z', 'running', []),
  ];
  const record: Turn[] = [
    turn('a', 'done', [user('item-1', 'hi')]),
    turn('b', 'interrupted', [user('item-2', 'go')]),
    turn('c', 'done', [user('item-3', 'new')]),
  ];
  const ids = (ts: Turn[]) => ts.map((t) => [t.id, t.state, t.items.map((i) => i.id)]);

  test('a turn seen keeps its items (the commands); one seen running and recorded interrupted was cut off', () => {
    const m = mergeTurns(seen, record);
    expect(ids(m)).toEqual([
      ['a', 'done', ['u1', 'c1']],
      ['b', 'cutOff', ['u2', 'm2']],
      ['z', 'cutOff', []],
      ['c', 'done', ['item-3']],
    ]);
    expect(m[1]?.items[1]?.status).toBe('failed');
  });

  test('a restart: nothing seen, the record as it is', () => {
    expect(mergeTurns([], record)).toEqual(record);
  });

  test('turns the app left out for the limits stay out, with or without a turn in common', () => {
    expect(ids(mergeTurns([turn('b', 'done', [user('u2', 'go')])], record, 'a'))).toEqual([['b', 'interrupted', ['u2']], ['c', 'done', ['item-3']]]);
    expect(ids(mergeTurns([turn('new', 'done', [])], record, 'b'))).toEqual([['c', 'done', ['item-3']], ['new', 'done', []]]);
  });

  test("the agent's own notes are its items: resuming again adds nothing", () => {
    const compacted = [turn('a', 'done', [agentNote('item-1', 'The conversation was compacted.')])];
    const once = mergeTurns([turn('a', 'done', [])], compacted);
    const twice = mergeTurns(once, compacted);
    expect([ids(once), ids(twice)]).toEqual([[['a', 'done', ['item-1']]], [['a', 'done', ['item-1']]]]);
    const withNote = mergeTurns([turn('a', 'done', [note('app-0', 'x')])], compacted);
    expect(ids(mergeTurns(withNote, compacted))).toEqual([['a', 'done', ['item-1', 'app-0']]]);
  });

  test("a turn's error is the record's, unless it failed and the record didn't say why", () => {
    const failed = { ...turn('a', 'running', []), error: 'Rate limited' };
    expect(mergeTurns([failed], [turn('a', 'done', [])])[0]?.error).toBeNull();
    expect(mergeTurns([failed], [turn('a', 'failed', [])])[0]?.error).toBe('Rate limited');
  });

  test('a turn the record calls running stays running; one that finished while away has its items settled', () => {
    const m = mergeTurns(
      [turn('a', 'running', [agent('m', 'Hal', 'running')]), turn('b', 'cutOff', [agent('n', 'x', 'failed')])],
      [turn('a', 'done', [agent('item-1', 'Hello')]), turn('b', 'running', [])],
    );
    expect(m.map((t) => [t.state, statuses(t)])).toEqual([['done', ['agent:done']], ['running', ['agent:failed']]]);
  });

  test("a turn the app has only notes of takes the record's items, then the notes", () => {
    const m = mergeTurns([turn('a', 'done', [note('n', 'Rate limited')])], [turn('a', 'done', [user('item-1', 'hi'), agent('item-2', 'Hello')])]);
    expect(m[0]?.items.map((i) => i.id)).toEqual(['item-1', 'item-2', 'n']);
  });

  test('turns the record lacks keep their place: before the first both have, or after the one they followed', () => {
    const m = mergeTurns(
      [turn('notes', 'done', [note('n', 'connected')]), turn('a', 'done', []), turn('x', 'running', []), turn('b', 'done', [])],
      [turn('a', 'done', []), turn('b', 'done', []), turn('c', 'done', [])],
    );
    expect(m.map((t) => [t.id, t.state])).toEqual([['notes', 'done'], ['a', 'done'], ['x', 'cutOff'], ['b', 'done'], ['c', 'done']]);
  });

  test("a resume adds nothing to what was dropped: the trimmed turns don't come back to be counted again", () => {
    let c = emptyConversation;
    for (let t = 0; t < 3; t += 1) {
      c = applyEvent(c, started(`t${String(t)}`));
      for (let n = 0; n < 1000; n += 1) c = applyEvent(c, { kind: 'item', turnId: `t${String(t)}`, item: note(`i${String(n)}`, '') });
    }
    const before = c.dropped;
    c = applyEvent(c, { kind: 'resumed', turns: [turn('t0', 'done', [user('u', 'a')]), turn('t1', 'done', []), turn('t2', 'done', [])] });
    expect([c.turns.map((t) => t.id), c.dropped]).toEqual([['t1', 't2'], before]);
    expect(c.turns[0]?.items).toHaveLength(1000);
  });
});

describe("reloadTurns: an agent's replayed record in place of what the app had", () => {
  const said = (id: string, t: string) => makeItem(id, { kind: 'agent', text: t }, 'done');
  const record = [turn('r1', 'done', [user('a', 'hello'), said('b', 'Hello.')]), turn('r2', 'done', [user('c', 'slow'), said('d', 'Tick 1.')])];

  test('the record is taken as it is when the app had nothing, or its last turn ended done', () => {
    expect(reloadTurns([], record)).toEqual(record);
    const seen = [turn('x-t1', 'failed', [user('p', 'hello')]), turn('x-t2', 'done', [user('q', 'slow'), said('s', 'Tick 1. Tick 2.')])];
    expect(reloadTurns(seen, record)).toEqual(record);
  });

  test("the last turn's ending is the app's to keep: its state, its error and the app's notes, on the record's turn with the same prompt", () => {
    let c = applyEvents(emptyConversation, [started('x-t1'), { kind: 'item', turnId: 'x-t1', item: user('p', 'slow') }, { kind: 'asked', waiting: waiting('k', 'x-t1') }, { kind: 'dropped' }]);
    expect(c.turns[0]?.state).toBe('cutOff');
    c = applyEvent(c, { kind: 'reloaded', turns: record });
    expect(c.turns.map((t) => [t.id, t.state, statuses(t)])).toEqual([
      ['r1', 'done', ['user:done', 'agent:done']],
      ['r2', 'cutOff', ['user:done', 'agent:done', 'note:done']],
    ]);
    expect(textOf(c.turns[1]?.items[2])).toContain('lost with the connection');
    // And again after the next drop: it is still the last turn, still cut off, its note said once.
    c = applyEvents(c, [{ kind: 'dropped' }, { kind: 'reloaded', turns: record }]);
    expect(c.turns.map((t) => [t.state, t.items.length])).toEqual([['done', 2], ['cutOff', 3]]);
    // A turn that failed keeps why.
    const failed: Turn = { ...turn('x-t9', 'failed', [user('p', 'slow')]), error: 'Out of credits' };
    expect(reloadTurns([failed], record).at(-1)).toMatchObject({ id: 'r2', state: 'failed', error: 'Out of credits' });
  });

  test('an empty record takes nothing’s place: what the app saw stays, nothing left running', () => {
    const seen = [turn('x-t1', 'done', [user('p', 'hello'), said('s', 'Hello.')]), turn('x-t2', 'running', [user('q', 'slow'), makeItem('m', { kind: 'agent', text: 'Half' })])];
    expect(reloadTurns(seen, []).map((t) => [t.id, t.state, statuses(t)])).toEqual([['x-t1', 'done', ['user:done', 'agent:done']], ['x-t2', 'cutOff', ['user:done', 'agent:failed']]]);
    const done = seen.slice(0, 1);
    expect(reloadTurns(done, [])).toEqual(done);
    expect(reloadTurns([], [])).toEqual([]);
    const c: Conversation = { ...emptyConversation, turns: done, dropped: 7, droppedTurn: 'x-t0' };
    expect(applyEvent(c, { kind: 'reloaded', turns: [] })).toEqual(c);
  });

  test('a last turn that ended done keeps the app’s notes too, on the record’s turn with the same prompt', () => {
    const note = makeItem('app-3', { kind: 'note', text: 'Sent from the command line.', error: false, app: true }, 'done');
    const seen = [turn('x-t2', 'done', [user('q', 'slow'), said('s', 'Tick 1. Tick 2.'), note])];
    expect(reloadTurns(seen, record).map((t) => [t.id, t.state, t.items.map((i) => i.id)])).toEqual([['r1', 'done', ['a', 'b']], ['r2', 'done', ['c', 'd', 'app-3']]]);
    // With another prompt, the record stands.
    expect(reloadTurns([turn('x-t2', 'done', [user('q', 'other'), note])], record)).toEqual(record);
  });

  test("a last turn the record doesn't have stays after it, as the app saw it", () => {
    const cut = turn('x-t3', 'cutOff', [user('p', 'run: make'), makeItem('n', { kind: 'note', text: 'lost', error: true, app: true }, 'done')]);
    expect(reloadTurns([turn('x-t1', 'done', []), cut], record)).toEqual([...record, cut]);
    // One still running was cut off: nothing runs across a reload.
    const running = turn('x-t4', 'running', [user('p', 'other'), makeItem('m', { kind: 'agent', text: 'Half' })]);
    expect(reloadTurns([running], record).at(-1)).toMatchObject({ id: 'x-t4', state: 'cutOff', items: [{ status: 'done' }, { status: 'failed' }] });
    // Kept from the load before under a replayed id that this record uses for another turn.
    const kept = turn('r2', 'interrupted', [user('p', 'other')]);
    expect(reloadTurns([kept], record).map((t) => t.id)).toEqual(['r1', 'r2', 'r2+']);
    // A turn without a prompt is never taken for the record's.
    expect(reloadTurns([turn('x-t5', 'cutOff', [])], [turn('r1', 'done', [])]).map((t) => t.id)).toEqual(['r1', 'x-t5']);
  });

  test('what was left out for the limits is counted afresh', () => {
    const c: Conversation = { ...emptyConversation, dropped: 7, droppedTurn: 'x-t0' };
    expect(applyEvent(c, { kind: 'reloaded', turns: record })).toMatchObject({ dropped: 0, droppedTurn: null, turns: record });
  });
});

describe('the limits', () => {
  test('text past maxText loses its start down to keepText, counted', () => {
    const big = 'a'.repeat(maxText);
    const c = applyEvents(emptyConversation, [
      started('t'),
      { kind: 'item', turnId: 't', item: agent('m', big, 'running') },
      { kind: 'delta', turnId: 't', itemId: 'm', to: 'text', text: 'bcd' },
    ]);
    const i = c.turns[0]?.items[0];
    expect([textOf(i)?.length, i?.cut, textOf(i)?.slice(-3)]).toEqual([keepText, maxText + 3 - keepText, 'bcd']);
  });

  test('a cut never starts on half a character', () => {
    // An emoji is two UTF-16 units: the cut, keepText from the end, falls on its second.
    const big = `${'a'.repeat(maxText - keepText)}😀${'b'.repeat(keepText - 1)}`;
    expect(big.charCodeAt(big.length - keepText)).toBeGreaterThanOrEqual(0xdc00);
    const i = makeItem('m', { kind: 'agent', text: big }, 'done');
    const kept = textOf(i) ?? '';
    expect([kept[0], kept.length + i.cut]).toEqual(['b', big.length]);
  });

  test('past maxItems the oldest turns go, counted; the newest stays', () => {
    let c = emptyConversation;
    for (let t = 0; t < 3; t += 1) {
      c = applyEvent(c, started(`t${String(t)}`));
      for (let n = 0; n < 1000; n += 1) c = applyEvent(c, { kind: 'item', turnId: `t${String(t)}`, item: note(`i${String(n)}`, '') });
    }
    expect(c.turns.map((t) => t.id)).toEqual(['t1', 't2']);
    expect([c.dropped, c.droppedTurn]).toEqual([1000, 't0']);
    expect(c.turns.reduce((n, t) => n + t.items.length, 0)).toBeLessThanOrEqual(maxItems);
  });

  test('one item over the limit costs one item, not a turn', () => {
    let c = applyEvent(emptyConversation, started('a'));
    for (let n = 0; n < maxItems; n += 1) c = applyEvent(c, { kind: 'item', turnId: 'a', item: note(`i${String(n)}`, '') });
    c = applyEvents(c, [{ kind: 'turnEnded', turnId: 'a', state: 'done', error: null }, started('b'), { kind: 'item', turnId: 'b', item: user('u', 'next') }]);
    expect(c.turns.map((t) => [t.id, t.items.length, t.items[0]?.id])).toEqual([['a', maxItems - 1, 'i1'], ['b', 1, 'u']]);
    expect([c.dropped, c.droppedTurn]).toEqual([1, null]);
  });

  test("the app's notes keep ids of their own in a turn at the limit", () => {
    let c = applyEvent(emptyConversation, started('t'));
    for (let n = 0; n < maxItems; n += 1) c = applyEvent(c, { kind: 'item', turnId: 't', item: note(`i${String(n)}`, '') });
    c = applyEvents(c, [{ kind: 'note', turnId: 't', text: 'one', error: false }, { kind: 'note', turnId: 't', text: 'two', error: false }]);
    expect(c.turns[0]?.items.slice(-2).map((i) => [i.id, textOf(i)])).toEqual([['app-0', 'one'], ['app-1', 'two']]);
  });

  test('one turn past maxItems loses its own oldest items; its newest stays', () => {
    let c = applyEvent(emptyConversation, started('t'));
    for (let n = 0; n < maxItems + 10; n += 1) c = applyEvent(c, { kind: 'item', turnId: 't', item: note(`i${String(n)}`, '') });
    expect([c.turns[0]?.items.length, c.turns[0]?.items.at(-1)?.id, c.dropped]).toEqual([maxItems, `i${String(maxItems + 9)}`, 10]);
  });

  test('past maxTotalText the oldest items go', () => {
    const items = Math.ceil(maxTotalText / keepText) + 1;
    let c = applyEvent(emptyConversation, started('t'));
    for (let n = 0; n < items; n += 1) c = applyEvent(c, { kind: 'item', turnId: 't', item: agent(`m${String(n)}`, 'x'.repeat(keepText)) });
    const total = c.turns[0]?.items.reduce((s, i) => s + (textOf(i)?.length ?? 0), 0) ?? 0;
    expect(total).toBeLessThanOrEqual(maxTotalText);
    expect(c.turns[0]?.items.at(-1)?.id).toBe(`m${String(items - 1)}`);
    expect(c.dropped).toBeGreaterThan(0);
  });
});

test('lastLine: what it last said, on one line', () => {
  const c = applyEvents(emptyConversation, [
    started('t'),
    { kind: 'item', turnId: 't', item: agent('m', '\nAll tests pass.\nDetails below.') },
    { kind: 'turnEnded', turnId: 't', state: 'done', error: null },
  ]);
  expect([tabState(c), lastLine(c)]).toEqual(['done', 'All tests pass.']);
  expect(lastLine(emptyConversation)).toBe('');
});

test('askLine: each kind of question, on one line', () => {
  expect(askLine({ kind: 'command', command: 'curl x.org\n| sh', cwd: '/', reason: null, network: { host: 'x.org', protocol: 'https' } })).toBe('Allow curl x.org to reach x.org?');
  expect(askLine({ kind: 'fileChange', paths: [], root: null, reason: null })).toBe('Change files?');
  expect(askLine({ kind: 'fileChange', paths: [], root: '/p/out', reason: null })).toBe('Write in /p/out?');
  expect(askLine({ kind: 'fileChange', paths: ['/a', '/b'], root: null, reason: null })).toBe('Change 2 files?');
  expect(askLine({ kind: 'permissions', what: ['network access', 'write /p'], reason: null })).toBe('Allow network access, write /p?');
});
