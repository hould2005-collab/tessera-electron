// A tab's queue (src/core/prompt-queue.ts): when a prompt waits, when the first goes, what the
// tab's state is meanwhile, and the line over it.

import { describe, expect, test } from 'vitest';
import { applyEvents, emptyConversation, type Conversation, type ConversationEvent } from '../../src/core/conversation';
import { maxQueued, maybeTaken, previewLength, promptWaits, queueFull, queueNote, queuePreview, queueStep, queuedState, sendNowTitle } from '../../src/core/prompt-queue';

const conv = (...events: ConversationEvent[]): Conversation => applyEvents(emptyConversation, events);
const started = (turnId: string): ConversationEvent => ({ kind: 'turnStarted', turnId });
/** A turn's end; cut off is the connection going. */
const ended = (turnId: string, state: 'done' | 'interrupted' | 'failed' | 'cutOff'): ConversationEvent =>
  (state === 'cutOff' ? { kind: 'dropped' } : { kind: 'turnEnded', turnId, state, error: null });
const asks: ConversationEvent = {
  kind: 'asked', waiting: { key: 'k', turnId: 'u1', itemId: null, approve: 'accept', deny: 'decline', ask: { kind: 'command', command: 'ls', cwd: '/', reason: null, network: null } },
};

describe('whether a prompt waits', () => {
  test('while a turn runs, or one of the queue is on its way; else it goes, a held queue or not', () => {
    expect(promptWaits(conv(started('u1')), false)).toBe(true);
    expect(promptWaits(emptyConversation, true)).toBe(true);
    expect(promptWaits(emptyConversation, false)).toBe(false);
    expect(promptWaits(conv(started('u1'), ended('u1', 'interrupted')), false)).toBe(false);
  });
});

describe('the queue as turns end', () => {
  test('it waits on the running turn, and its first goes when that ends done', () => {
    expect(queueStep(conv(started('u1')), null, null, false)).toEqual({ send: false, watch: 'u1' });
    expect(queueStep(conv(started('u1'), ended('u1', 'done')), 'u1', null, false)).toEqual({ send: true, watch: null });
  });
  test('stopped, failed or cut off, it holds; so with the turn gone from the record', () => {
    for (const state of ['interrupted', 'failed', 'cutOff'] as const) {
      expect(queueStep(conv(started('u1'), ended('u1', state)), 'u1', null, false)).toEqual({ send: false, watch: null });
    }
    expect(queueStep(conv(started('u2'), ended('u2', 'done')), 'u1', null, false)).toEqual({ send: false, watch: null });
  });
  test('held, it stays so until a turn runs again; that turn’s end done sends', () => {
    const c = conv(started('u1'), ended('u1', 'interrupted'));
    expect(queueStep(c, null, null, false)).toEqual({ send: false, watch: null });
    const next = applyEvents(c, [started('u2')]);
    expect(queueStep(next, null, null, false)).toEqual({ send: false, watch: 'u2' });
    expect(queueStep(applyEvents(next, [ended('u2', 'done')]), 'u2', null, false)).toEqual({ send: true, watch: null });
  });
  test('a turn stopped so the first could go (Send Now) sends when its stop is over', () => {
    const c = conv(started('u1'), ended('u1', 'interrupted'));
    expect(queueStep(c, 'u1', 'u1', false)).toEqual({ send: true, watch: null });
    // Another turn's stop doesn't.
    expect(queueStep(c, 'u1', 'u0', false)).toEqual({ send: false, watch: null });
    // One the agent finished meanwhile sends as any.
    expect(queueStep(conv(started('u1'), ended('u1', 'done')), 'u1', 'u1', false)).toEqual({ send: true, watch: null });
  });
  test('nothing goes while a prompt is on its way: its turn is still to come, and the end it waits on is kept', () => {
    const c = conv(started('u1'), ended('u1', 'done'));
    expect(queueStep(c, 'u1', null, true)).toEqual({ send: false, watch: 'u1' });
    expect(queueStep(c, 'u1', null, false)).toEqual({ send: true, watch: null });
  });
  test('a turn whose end leaves a question waiting sends nothing', () => {
    const c = { ...conv(started('u1'), asks, ended('u1', 'done')), waiting: conv(started('u1'), asks).waiting };
    expect(queueStep(c, 'u1', null, false)).toEqual({ send: false, watch: null });
  });
  test('a new turn running meanwhile is the one waited on', () => {
    expect(queueStep(conv(started('u1'), ended('u1', 'done'), started('u2')), 'u1', null, false)).toEqual({ send: false, watch: 'u2' });
  });
});

describe('the tab’s state with a queue', () => {
  test('working while a prompt is on its way, so a turn with more queued isn’t finished news', () => {
    const done = conv(started('u1'), ended('u1', 'done'));
    expect([queuedState(done, false), queuedState(done, true)]).toEqual(['done', 'working']);
    expect(queuedState(conv(started('u1'), ended('u1', 'failed')), true)).toBe('working');
    expect(queuedState(emptyConversation, true)).toBe('working');
    // A question is still the person's.
    expect(queuedState(conv(started('u1'), asks), true)).toBe('needsYou');
  });
});

describe('the line over the queue', () => {
  const at = (c: Conversation, q: Partial<{ held: boolean; afterStop: boolean; problem: string | null }> = {}) =>
    queueNote(c, 'agy', { held: true, afterStop: false, problem: null, ...q });
  test('nothing while it goes when the turn ends', () => {
    expect(at(conv(started('u1')), { held: false })).toBeNull();
  });
  test('held: why, from the last turn, or the agent’s answer to the last that went', () => {
    expect(at(conv(started('u1'), ended('u1', 'interrupted')))).toBe('Held, as the last turn was stopped.');
    expect(at(conv(started('u1'), ended('u1', 'failed')))).toBe('Held, as the last turn failed.');
    expect(at(conv(started('u1'), ended('u1', 'cutOff')))).toBe('Held, as the last turn was cut off.');
    expect(at(conv(started('u1'), ended('u1', 'done')))).toBe('Held.');
    expect(at(conv(started('u1'), ended('u1', 'interrupted')), { problem: 'Antigravity hasn’t stopped the last prompt yet.' }))
      .toBe('Held: Antigravity hasn’t stopped the last prompt yet.');
  });
  test('a prompt the running turn didn’t take: why, and that it waits for the turn', () => {
    expect(at(conv(started('u1')), { held: false, problem: 'Codex didn’t take the prompt: not steerable' }))
      .toBe('Waits for this turn. Codex didn’t take the prompt: not steerable');
    expect(maybeTaken('Codex didn’t answer the prompt: timed out')).toBe('Codex didn’t answer the prompt: timed out It may have gone anyway; Send Now sends it again.');
  });
  test('after Send Now stopped the turn', () => {
    expect(at(conv(started('u1')), { held: false, afterStop: true })).toBe('Sends once Antigravity has stopped.');
  });
});

test('what Send Now says: Codex takes it into its turn, Antigravity is stopped first', () => {
  expect([sendNowTitle('codex', true), sendNowTitle('agy', true), sendNowTitle('agy', false)])
    .toEqual(['Add it to what Codex is doing', 'Stop Antigravity, then send it', 'Send it now']);
});

test('a row shows no more than its share of a long prompt, never half a character', () => {
  expect(queuePreview('short')).toBe('short');
  const long = 'a'.repeat(previewLength + 10);
  expect(queuePreview(long)).toBe(`${'a'.repeat(previewLength - 1)}…`);
  const pair = `${'a'.repeat(previewLength - 2)}😀tail`;
  expect(queuePreview(pair)).toBe(`${'a'.repeat(previewLength - 2)}…`);
  expect(queueFull).toBe(`The queue is full: ${String(maxQueued)} prompts are waiting.`);
});
