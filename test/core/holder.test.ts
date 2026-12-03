import { describe, expect, test } from 'vitest';
import type { AgentPane } from '../../src/core/agents';
import { agentsAfterPoll, holderFor, mergeAgents, mergeLists, sameAgents, sessionStatus, type HolderKind } from '../../src/core/holder';
import type { ListedSession } from '../../src/core/parsing';

const pane = (title: string) =>
  `{"id": 0, "title": "${title}", "tab_id": 0, "tab_name": "t", "attention": {"status": "Idle", "seen": false, "changed_ms": 1795709457285}, "program_status": [{"state": "Done", "app": "antigravity", "updated_ms": 1}]}`;

describe('a session by name', () => {
  const live: ListedSession[] = [{ name: 'a', holder: 'zellij', exited: false, created: '1m' }, { name: 'b', holder: 'zellij', exited: true, created: '2h' }];
  test('running, ended but kept, or not there', () => {
    expect(['a', 'b', 'c'].map((n) => sessionStatus(live, n))).toEqual(['running', 'exited', 'closed']);
  });
});

describe('the sessions of two holders', () => {
  const s = (holder: HolderKind, name: string, exited = false): ListedSession => ({ name, holder, exited, created: '1m' });
  const names = (l: readonly ListedSession[]) => l.map((x) => `${x.holder}:${x.name}${x.exited ? ' (ended)' : ''}`);

  test("one holder's list is the list, as it is", () => {
    const zellij = [s('zellij', 'b'), s('zellij', 'a', true)];
    expect(mergeLists([zellij])).toEqual(zellij);
    expect(mergeLists([zellij, []])).toEqual(zellij);
    expect(mergeLists([])).toEqual([]);
  });
  test("as one list, in the holders' order", () => {
    expect(names(mergeLists([[s('zellij', 'b'), s('zellij', 'a')], [s('hold', 'c')]]))).toEqual(['zellij:b', 'zellij:a', 'hold:c']);
  });
  test('a name both list is one session: the running one, where the name first stood', () => {
    expect(names(mergeLists([[s('zellij', 'x', true), s('zellij', 'y')], [s('hold', 'x')]]))).toEqual(['hold:x', 'zellij:y']);
    expect(names(mergeLists([[s('zellij', 'x')], [s('hold', 'x', true)]]))).toEqual(['zellij:x']);
  });
  test("both running, or both ended: the earlier holder's", () => {
    expect(names(mergeLists([[s('zellij', 'x')], [s('hold', 'x')]]))).toEqual(['zellij:x']);
    expect(names(mergeLists([[s('zellij', 'x', true)], [s('hold', 'x', true)]]))).toEqual(['zellij:x (ended)']);
  });

  const live = mergeLists([[s('zellij', 'a'), s('zellij', 'x', true)], [s('hold', 'b'), s('hold', 'x')]]);
  test('a session goes to the holder that lists it', () => {
    expect(['a', 'b', 'x'].map((n) => holderFor(live, n, 'zellij'))).toEqual(['zellij', 'hold', 'hold']);
  });
  test('one not listed goes where a new session starts', () => {
    expect([holderFor(live, 'new', 'zellij'), holderFor(live, 'new', 'hold'), holderFor([], 'a', 'zellij')]).toEqual(['zellij', 'hold', 'zellij']);
  });

  const panes = (session: string) => agentsAfterPoll(new Map(), [session], [{ session, json: `[${pane('agy')}]` }]).get(session) ?? [];
  const agents = (...sessions: string[]) => new Map(sessions.map((x) => [x, panes(x)]));
  test("one holder's agents are the agents, a session no longer listed among them", () => {
    const zellij = agents('a', 'gone');
    expect(mergeAgents(live, [{ holder: 'zellij', agents: zellij }])).toEqual(zellij);
  });
  test("each session's agents are its own holder's", () => {
    const hold = agents('b', 'x', 'gone');
    const merged = mergeAgents(live, [{ holder: 'zellij', agents: agents('a', 'x') }, { holder: 'hold', agents: hold }]);
    expect([...merged.keys()]).toEqual(['a', 'b', 'x', 'gone']);
    expect(merged.get('x')).toBe(hold.get('x'));
  });
  test("a session not listed that both speak of: the earlier holder's", () => {
    const first = agents('gone'), second = agents('gone');
    expect(mergeAgents(live, [{ holder: 'zellij', agents: first }, { holder: 'hold', agents: second }]).get('gone')).toBe(first.get('gone'));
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
