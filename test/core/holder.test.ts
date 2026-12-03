import { describe, expect, test } from 'vitest';
import type { AgentPane } from '../../src/core/agents';
import { agentsAfterPoll, sameAgents, sessionStatus } from '../../src/core/holder';

const pane = (title: string) =>
  `{"id": 0, "title": "${title}", "tab_id": 0, "tab_name": "t", "attention": {"status": "Idle", "seen": false, "changed_ms": 1795709457285}, "program_status": [{"state": "Done", "app": "antigravity", "updated_ms": 1}]}`;

describe('a session by name', () => {
  const live = [{ name: 'a', exited: false, created: '1m' }, { name: 'b', exited: true, created: '2h' }];
  test('running, ended but kept, or not there', () => {
    expect(['a', 'b', 'c'].map((n) => sessionStatus(live, n))).toEqual(['running', 'exited', 'closed']);
  });
});

describe('the agents after a poll', () => {
  const now = (m: Map<string, readonly AgentPane[]>, s: string) => m.get(s)?.map((p) => p.agent);
  const before = agentsAfterPoll(new Map(), ['a', 'b'], [{ session: 'a', json: `[${pane('agy')}]` }, { session: 'b', json: `[${pane('agy')}]` }]);

  test("the sessions polled have their panes' agents", () => {
    expect([now(before, 'a'), now(before, 'b')]).toEqual([['agy'], ['agy']]);
  });
  test('a session not running any more goes', () => {
    expect([...agentsAfterPoll(before, ['a'], []).keys()]).toEqual(['a']);
  });
  test("one whose answer can't be read keeps what it had; one with no agent goes", () => {
    const next = agentsAfterPoll(before, ['a', 'b'], [{ session: 'a', json: 'No session named a found' }, { session: 'b', json: '[]' }]);
    expect([now(next, 'a'), next.has('b')]).toEqual([['agy'], false]);
  });
  test('the same panes are no change; a pane changed is', () => {
    const again = agentsAfterPoll(before, ['a', 'b'], [{ session: 'a', json: `[${pane('agy')}]` }]);
    expect(sameAgents(again, before)).toBe(true);
    const other = agentsAfterPoll(before, ['a', 'b'], [{ session: 'a', json: `[${pane('agy').replace('"tab_name": "t"', '"tab_name": "u"')}]` }]);
    expect(sameAgents(other, before)).toBe(false);
    expect(sameAgents(agentsAfterPoll(before, ['a'], []), before)).toBe(false);
  });
});
