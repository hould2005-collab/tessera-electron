// What the conversation's page is sent as a conversation changes (src/core/conversation-patch.ts):
// patched, it is the conversation main has, with only what changed sent, and what didn't kept.

import { expect, test } from 'vitest';
import { applyEvents, emptyConversation, makeItem, maxItems, maxText, type Conversation, type ConversationEvent } from '../../src/core/conversation';
import { applyPatch, conversationPatch, type ConversationPatch } from '../../src/core/conversation-patch';

const said = (text: string, itemId = 'a1', turnId = 'u1'): ConversationEvent => ({ kind: 'delta', turnId, itemId, to: 'text', text, make: { kind: 'agent', text: '' } });

/** `before` patched to `after`, checked equal, with the patch. */
function roundTrip(before: Conversation, after: Conversation): { patch: ConversationPatch; got: Conversation } {
  const patch = conversationPatch(before, after);
  // Through IPC: plain data.
  const got = applyPatch(before, structuredClone(patch));
  expect(got).toEqual(after);
  if (got === null) throw new Error('not applied');
  return { patch, got };
}

const base = applyEvents(emptyConversation, [
  { kind: 'turnStarted', turnId: 'u0' },
  { kind: 'item', turnId: 'u0', item: makeItem('p0', { kind: 'user', text: 'first' }, 'done') },
  { kind: 'turnEnded', turnId: 'u0', state: 'done', error: null },
  { kind: 'turnStarted', turnId: 'u1' },
  said('Hel'),
]);

test('a word streamed: only what was added, in the one turn that changed', () => {
  const after = applyEvents(base, [said('lo there')]);
  const { patch, got } = roundTrip(base, after);
  expect(patch.turns).toEqual(['u0', { id: 'u1', state: 'running', error: null, ids: ['a1'], items: [{ kind: 'append', id: 'a1', to: 'text', text: 'lo there', status: 'running' }] }]);
  // What didn't change is the page's own object still: not drawn again.
  expect(got.turns[0]).toBe(base.turns[0]);
});

test("a command's output streamed, then the command done; a new item whole", () => {
  const started = applyEvents(base, [{ kind: 'item', turnId: 'u1', item: makeItem('c1', { kind: 'command', command: 'ls', cwd: '/p', output: '', exitCode: null }) }]);
  const out = applyEvents(started, [{ kind: 'delta', turnId: 'u1', itemId: 'c1', to: 'output', text: 'a\nb\n' }]);
  expect(roundTrip(started, out).patch.turns[1]).toMatchObject({ items: [{ kind: 'append', id: 'c1', to: 'output', text: 'a\nb\n' }] });
  const done = applyEvents(out, [{ kind: 'item', turnId: 'u1', item: makeItem('c1', { kind: 'command', command: 'ls', cwd: '/p', output: 'a\nb\n', exitCode: 0 }, 'done') }]);
  // Its exit came: whole.
  expect(roundTrip(out, done).patch.turns[1]).toMatchObject({ items: [{ kind: 'whole', item: { id: 'c1', exitCode: 0 } }] });
  expect(roundTrip(base, done).patch.turns[1]).toMatchObject({ ids: ['a1', 'c1'] });
});

test('a text past the limit loses its start: sent whole, not as an addition', () => {
  // 'Hel' and these: at the limit, all kept.
  const big = applyEvents(base, [said('x'.repeat(maxText - 3))]);
  expect(big.turns[1]?.items[0]?.cut).toBe(0);
  const more = applyEvents(big, [said('yz')]);
  expect(more.turns[1]?.items[0]?.cut).toBeGreaterThan(0);
  expect(roundTrip(big, more).patch.turns[1]).toMatchObject({ items: [{ kind: 'whole' }] });
});

test('questions, turns ended, notes, the oldest items left out, and a drop: each comes through', () => {
  const asked = applyEvents(base, [{ kind: 'asked', waiting: { key: 'k', turnId: 'u1', itemId: null, ask: { kind: 'tool', title: 'Use it', detail: '' }, approve: 1, deny: 0 } }]);
  roundTrip(base, asked);
  const dropped = applyEvents(asked, [{ kind: 'dropped' }]);
  expect(roundTrip(asked, dropped).got).toMatchObject({ waiting: [], made: 1, turns: [{}, { state: 'cutOff' }] });
  let many = base;
  for (let i = 0; i < maxItems + 5; i++) many = applyEvents(many, [{ kind: 'item', turnId: 'u1', item: makeItem(`m${String(i)}`, { kind: 'agent', text: 'x' }, 'done') }]);
  expect(many.dropped).toBeGreaterThan(0);
  roundTrip(base, many);
  roundTrip(emptyConversation, many);
  roundTrip(many, emptyConversation);
});

test("a patch for what the page hasn't got isn't applied: it asks for the whole", () => {
  const after = applyEvents(base, [said('lo')]);
  const patch = conversationPatch(base, after);
  expect(applyPatch(emptyConversation, patch)).toBeNull();
  // A turn the page has, but not the item added to.
  const other = applyEvents(emptyConversation, [{ kind: 'turnStarted', turnId: 'u0' }, { kind: 'turnStarted', turnId: 'u1' }]);
  expect(applyPatch(other, patch)).toBeNull();
});

test("an item's looks changed, gained or lost: sent whole, so the page's run is the conversation's", () => {
  const tool = (looks?: { kind: 'read' | 'search'; name: string }[], output = '') => applyEvents(base, [
    { kind: 'item', turnId: 'u1', item: makeItem('t1', { kind: 'tool', name: 'Read a', detail: '', output, ...(looks === undefined ? {} : { looks }) }) },
  ]);
  const cmd = (looks?: { kind: 'read'; name: string }[]) => applyEvents(base, [
    { kind: 'item', turnId: 'u1', item: makeItem('c1', { kind: 'command', command: 'cat a', cwd: '/p', output: '', exitCode: null, ...(looks === undefined ? {} : { looks }) }) },
  ]);
  const whole = (p: ConversationPatch) => JSON.stringify(p).includes('"kind":"whole"');
  for (const [a, b] of [
    [tool([{ kind: 'read', name: '/a' }]), tool(undefined, 'more')],
    [tool(undefined), tool([{ kind: 'read', name: '/a' }], 'x')],
    [tool([{ kind: 'read', name: '/a' }]), tool([{ kind: 'search', name: '/a' }], 'x')],
    [cmd(undefined), cmd([{ kind: 'read', name: '/a' }])],
  ] as const) expect(whole(roundTrip(a, b).patch)).toBe(true);
  // The same looks: only what was added.
  const same = roundTrip(tool([{ kind: 'read', name: '/a' }]), tool([{ kind: 'read', name: '/a' }], 'more'));
  expect(whole(same.patch)).toBe(false);
});
