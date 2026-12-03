// The plan in view (src/core/plan-line.ts): which plan, and the line it makes.

import { expect, test } from 'vitest';
import { applyEvents, emptyConversation, makeItem, type ConversationEvent, type ItemStatus, type PlanStep } from '../../src/core/conversation';
import { planLine } from '../../src/core/plan-line';

const started = (turnId: string): ConversationEvent => ({ kind: 'turnStarted', turnId });
const ended = (turnId: string, state: 'done' | 'interrupted' | 'failed'): ConversationEvent => ({ kind: 'turnEnded', turnId, state, error: null });
const plan = (turnId: string, id: string, steps: PlanStep[], text = '', status: ItemStatus = 'done'): ConversationEvent =>
  ({ kind: 'item', turnId, item: makeItem(id, { kind: 'plan', text, steps }, status) });
const said = (turnId: string, id: string, text: string): ConversationEvent =>
  ({ kind: 'item', turnId, item: makeItem(id, { kind: 'agent', text }, 'done') });
const steps = (...s: [string, PlanStep['status']][]): PlanStep[] => s.map(([step, status]) => ({ step, status }));
const line = (...events: ConversationEvent[]) => planLine(applyEvents(emptyConversation, events))?.summary ?? null;
const five = steps(['Find the cause', 'completed'], ['Fix it', 'inProgress'], ['Test', 'pending'], ['a', 'pending'], ['b', 'pending']);

test('while the turn runs: the step in progress, by its number, else the first still to do; all done says so', () => {
  expect(line(started('u1'), plan('u1', 'p', five))).toBe('Plan · 2 of 5 · Fix it');
  expect(line(started('u1'), plan('u1', 'p', steps(['Find the cause', 'completed'], ['Fix it', 'pending'])))).toBe('Plan · 2 of 2 · Fix it');
  expect(line(started('u1'), plan('u1', 'p', steps(['One', 'pending'])))).toBe('Plan · 1 of 1 · One');
  expect(line(started('u1'), plan('u1', 'p', steps(['One', 'completed'], ['Two', 'completed'])))).toBe('Plan · 2 of 2 done');
  // A step's first line only; one with no words is its number alone.
  expect(line(started('u1'), plan('u1', 'p', steps(['\n  Run the tests\nall of them', 'inProgress'])))).toBe('Plan · 1 of 1 · Run the tests');
  expect(line(started('u1'), plan('u1', 'p', steps([' ', 'inProgress'])))).toBe('Plan · 1 of 1');
});

test('once the turn has ended, stopped or not: how many were done, nothing said to be in progress', () => {
  for (const state of ['done', 'interrupted', 'failed'] as const) {
    const c = applyEvents(emptyConversation, [started('u1'), plan('u1', 'p', five), ended('u1', state)]);
    expect([planLine(c)?.summary, planLine(c)?.live]).toEqual(['Plan · 1 of 5 done', false]);
  }
  expect(line(started('u1'), plan('u1', 'p', five), { kind: 'dropped' })).toBe('Plan · 1 of 5 done');
});

test('a plan with no steps shows its first line, without Markdown’s marks; one with no words, nothing', () => {
  expect(line(started('u1'), plan('u1', 'p', [], '\n## Proposed plan\n1. Read it\n'))).toBe('Plan · Proposed plan');
  for (const [text, first] of [['- [ ] Read it', '[ ] Read it'], ['**Goal**\nmore', 'Goal'], ['1. Read it', 'Read it'], ['##\nTitle', 'Title']]) {
    expect(line(started('u1'), plan('u1', 'p', [], text))).toBe(`Plan · ${first ?? ''}`);
  }
  expect(line(started('u1'), plan('u1', 'p', [], ' \n'))).toBeNull();
});

test('a plan whose words are still coming: its first line once that line is whole', () => {
  expect(line(started('u1'), plan('u1', 'p', [], '## Propo', 'running'))).toBe('Plan');
  expect(line(started('u1'), plan('u1', 'p', [], '## Proposed plan\n1. Re', 'running'))).toBe('Plan · Proposed plan');
});

test('which plan: the newest with steps, though updated in place before another; else the newest with words', () => {
  const first = [started('u1'), plan('u1', 'plan-u1', steps(['Old', 'inProgress']))];
  expect(line(...first, said('u1', 'a', 'ok'))).toBe('Plan · 1 of 1 · Old');
  // Plan mode's words come after the steps; the steps are then updated where they were.
  const words = plan('u1', 'p2', [], 'Proposed plan\nRead it');
  expect(line(...first, words)).toBe('Plan · 1 of 1 · Old');
  expect(line(...first, words, plan('u1', 'plan-u1', steps(['Old', 'completed'], ['New', 'inProgress'])))).toBe('Plan · 2 of 2 · New');
  // Steps gone empty: the plan with words.
  expect(line(...first, words, plan('u1', 'plan-u1', []))).toBe('Plan · Proposed plan');
  // The last turn's only.
  expect(line(...first, started('u2'), said('u2', 'a2', 'hi'))).toBeNull();
  expect(planLine(emptyConversation)).toBeNull();
  const c = applyEvents(emptyConversation, [started('u1'), plan('u1', 'p', steps(['A', 'pending']), 'Why')]);
  expect(planLine(c)).toEqual({ summary: 'Plan · 1 of 1 · A', steps: steps(['A', 'pending']), text: 'Why', live: true });
});

test('a long plan is looked at no further than its start for its first line', () => {
  expect(line(started('u1'), plan('u1', 'p', [], `${' '.repeat(3000)}late`))).toBe('Plan');
});
