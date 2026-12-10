import { describe, expect, test } from 'vitest';
import type { AgentPane } from '../../src/core/agents';
import { agentsAfterPoll, firstPane, holderFor, mergeAgents, MergedSessions, mergeLists, NewestAnswer, sameAgents, sessionStatus, startProblem, type HolderKind } from '../../src/core/holder';
import type { ListedSession } from '../../src/core/parsing';

const pane = (title: string) =>
  `{"id": 0, "title": "${title}", "tab_id": 0, "tab_name": "t", "attention": {"status": "Idle", "seen": false, "changed_ms": 1795709457285}, "program_status": [{"state": "Done", "app": "antigravity", "updated_ms": 1}]}`;

describe('a session by name', () => {
  const live: ListedSession[] = [{ name: 'a', holder: 'zellij', exited: false, created: '1m' }, { name: 'b', holder: 'zellij', exited: true, created: '2h' }];
  test('running, ended but kept, or not there', () => {
    expect(['a', 'b', 'c'].map((n) => sessionStatus(live, n))).toEqual(['running', 'exited', 'closed']);
  });
});

test("a pane to name as an example: each holder's first", () => {
  expect([firstPane('zellij'), firstPane('hold')]).toEqual([0, 1]);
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

  test('a name both list stays with the holder that had it, while that holder lists it', () => {
    const had = [s('hold', 'x')];
    // 0.2 opened the folder: zellij now runs one too, and is the earlier holder.
    expect(names(mergeLists([[s('zellij', 'x')], [s('hold', 'x')]], had))).toEqual(['hold:x']);
    // Even ended beside a running one: it changes hands only when its holder lets go.
    expect(names(mergeLists([[s('zellij', 'x')], [s('hold', 'x', true)]], had))).toEqual(['hold:x (ended)']);
    expect(names(mergeLists([[s('zellij', 'x', true)], [s('hold', 'x')]], [s('zellij', 'x')]))).toEqual(['zellij:x (ended)']);
    expect(names(mergeLists([[s('zellij', 'x')], []], had))).toEqual(['zellij:x']);
  });
  test('list after list, it never changes holder while both list it', () => {
    const lists = [
      [[s('zellij', 'x', true)], [s('hold', 'x')]], [[s('zellij', 'x')], [s('hold', 'x')]], [[s('zellij', 'x')], [s('hold', 'x', true)]],
      [[s('zellij', 'x', true)], [s('hold', 'x', true)]], [[s('zellij', 'x')], [s('hold', 'x')]],
    ];
    let live: ListedSession[] = [];
    const whose = lists.map((l) => { live = mergeLists(l, live); return live[0]?.holder; });
    expect(whose).toEqual(['hold', 'hold', 'hold', 'hold', 'hold']);
    // Its holder lets go, the other takes it, and keeps it when the first lists one again.
    live = mergeLists([[s('zellij', 'x')], []], live);
    live = mergeLists([[s('zellij', 'x', true)], [s('hold', 'x')]], live);
    expect(names(live)).toEqual(['zellij:x (ended)']);
  });
  test('it keeps its place in the list, and the others theirs', () => {
    const had = [s('zellij', 'a'), s('hold', 'x'), s('hold', 'c')];
    expect(names(mergeLists([[s('zellij', 'a'), s('zellij', 'x'), s('zellij', 'y')], [s('hold', 'c'), s('hold', 'x')]], had))).toEqual(['zellij:a', 'hold:x', 'zellij:y', 'hold:c']);
  });
  test('a list of before that names neither holder of it changes nothing', () => {
    expect(names(mergeLists([[s('zellij', 'x', true)], [s('hold', 'x')]], [s('zellij', 'other')]))).toEqual(['hold:x']);
  });

  test("twice in one holder's own list: the running one, whatever the list before says", () => {
    // zellij printing an ended and a live line for one name, as before there were two holders.
    expect(names(mergeLists([[s('zellij', 'x', true), s('zellij', 'y'), s('zellij', 'x')]]))).toEqual(['zellij:x', 'zellij:y']);
    expect(names(mergeLists([[s('zellij', 'x'), s('zellij', 'x', true)]]))).toEqual(['zellij:x']);
    expect(names(mergeLists([[s('zellij', 'x', true), s('zellij', 'x', true)]]))).toEqual(['zellij:x (ended)']);
    for (const before of [[s('zellij', 'x', true)], [s('zellij', 'x')], [s('hold', 'x')]]) {
      expect(names(mergeLists([[s('zellij', 'x', true), s('zellij', 'x')], []], before))).toEqual(['zellij:x']);
    }
    // And then between the holders as ever: hold had it, and still lists it.
    expect(names(mergeLists([[s('zellij', 'x', true), s('zellij', 'x')], [s('hold', 'x', true)]], [s('hold', 'x')]))).toEqual(['hold:x (ended)']);
  });

  describe('the lists arriving one holder at a time', () => {
    const lists = (zellij: ListedSession[], hold: ListedSession[]) => [{ holder: 'zellij' as const, live: zellij }, { holder: 'hold' as const, live: hold }];
    test("on connect zellij lists first: a name hold runs isn't zellij's for good", () => {
      const m = new MergedSessions();
      m.begin();
      // hold hasn't listed: its list is empty because it is unknown.
      expect(names(m.update('zellij', lists([s('zellij', 'x', true)], [])))).toEqual(['zellij:x (ended)']);
      expect(m.complete).toBe(false);
      // Now it has: the running one's, not the one that happened to list first.
      expect(names(m.update('hold', lists([s('zellij', 'x', true)], [s('hold', 'x')])))).toEqual(['hold:x']);
      expect(m.complete).toBe(true);
      // From here it stays hold's while hold lists it, whatever zellij's does.
      expect(names(m.update('zellij', lists([s('zellij', 'x')], [s('hold', 'x')])))).toEqual(['hold:x']);
      expect(names(m.update('hold', lists([s('zellij', 'x')], [s('hold', 'x', true)])))).toEqual(['hold:x (ended)']);
    });
    test('zellij polling many times before hold answers gives it nothing to keep', () => {
      const m = new MergedSessions();
      m.begin();
      for (let i = 0; i < 3; i++) m.update('zellij', lists([s('zellij', 'x')], []));
      expect(names(m.update('zellij', lists([s('zellij', 'x', true)], [])))).toEqual(['zellij:x (ended)']);
      expect(names(m.update('hold', lists([s('zellij', 'x', true)], [s('hold', 'x')])))).toEqual(['hold:x']);
    });
    test('both running and neither had it: the earlier holder, then it keeps it', () => {
      const m = new MergedSessions();
      m.begin();
      m.update('zellij', lists([s('zellij', 'x')], []));
      expect(names(m.update('hold', lists([s('zellij', 'x')], [s('hold', 'x')])))).toEqual(['zellij:x']);
      expect(names(m.update('zellij', lists([s('zellij', 'x', true)], [s('hold', 'x')])))).toEqual(['zellij:x (ended)']);
    });
    test('the app started again with both running a name: the preferred holder has it, each time, in whatever order they list', () => {
      // Nothing is kept of who had it: hold did, before the app quit.
      const both = lists([s('zellij', 'x'), s('zellij', 'z')], [s('hold', 'x'), s('hold', 'h')]);
      for (const order of [['zellij', 'hold'], ['hold', 'zellij'], ['zellij', 'zellij', 'hold']] as const) {
        const m = new MergedSessions();
        m.begin();
        for (const holder of order) m.update(holder, both, 'hold');
        expect([m.complete, names(m.live)]).toEqual([true, ['hold:x', 'zellij:z', 'hold:h']]);
        // Settled: it stays hold's when hold's ends and zellij's runs on.
        expect(names(m.update('hold', lists([s('zellij', 'x')], [s('hold', 'x', true)]), 'hold'))).toEqual(['hold:x (ended)']);
      }
      // Before hold has listed there is only zellij's to show; then it is hold's.
      const m = new MergedSessions();
      expect(names(m.update('zellij', lists([s('zellij', 'x')], []), 'hold'))).toEqual(['zellij:x']);
      expect(names(m.update('hold', lists([s('zellij', 'x')], [s('hold', 'x')]), 'hold'))).toEqual(['hold:x']);
    });
    test('the preference is for two that run: one that had it keeps it, and a running one beats an ended one', () => {
      expect(names(mergeLists([[s('zellij', 'x')], [s('hold', 'x')]], [s('zellij', 'x')], 'hold'))).toEqual(['zellij:x']);
      expect(names(mergeLists([[s('zellij', 'x')], [s('hold', 'x', true)]], [], 'hold'))).toEqual(['zellij:x']);
      expect(names(mergeLists([[s('zellij', 'x', true)], [s('hold', 'x', true)]], [], 'hold'))).toEqual(['zellij:x (ended)']);
      expect(names(mergeLists([[s('zellij', 'x')], [s('hold', 'x')]], [], 'zellij'))).toEqual(['zellij:x']);
      expect(names(mergeLists([[s('zellij', 'x')], [s('hold', 'x')]], []))).toEqual(['zellij:x']);
    });
    test('the connection made again: what was settled holds while the lists come in again, and no half list replaces it', () => {
      const m = new MergedSessions();
      m.begin();
      m.update('zellij', lists([s('zellij', 'x', true)], []));
      m.update('hold', lists([s('zellij', 'x', true)], [s('hold', 'x')]));
      m.begin();
      expect(m.complete).toBe(false);
      // zellij lists first again, now running; hold's list is the one from before the drop.
      expect(names(m.update('zellij', lists([s('zellij', 'x')], [s('hold', 'x')])))).toEqual(['hold:x']);
      expect(names(m.update('hold', lists([s('zellij', 'x')], [s('hold', 'x')])))).toEqual(['hold:x']);
      expect(m.complete).toBe(true);
    });
    test('the host closed, its lists cleared: nobody has anything', () => {
      const m = new MergedSessions();
      m.update('zellij', lists([s('zellij', 'x', true)], []));
      m.update('hold', lists([s('zellij', 'x', true)], [s('hold', 'x')]));
      m.reset();
      m.update('zellij', lists([s('zellij', 'x')], []));
      expect(names(m.update('hold', lists([s('zellij', 'x')], [s('hold', 'x')])))).toEqual(['zellij:x']);
    });
    test('hold with none to be had says so (an empty list), and the names are zellij\'s', () => {
      const m = new MergedSessions();
      m.update('zellij', lists([s('zellij', 'x', true)], []));
      m.update('hold', lists([s('zellij', 'x', true)], [s('hold', 'x')]));
      expect(names(m.update('hold', lists([s('zellij', 'x', true)], [])))).toEqual(['zellij:x (ended)']);
      // And stays zellij's when hold lists one again.
      expect(names(m.update('hold', lists([s('zellij', 'x', true)], [s('hold', 'x')])))).toEqual(['zellij:x (ended)']);
    });
    test('one holder alone is complete at its first list', () => {
      const m = new MergedSessions();
      expect(names(m.update('zellij', [{ holder: 'zellij', live: [s('zellij', 'x', true), s('zellij', 'x')] }]))).toEqual(['zellij:x']);
      expect(m.complete).toBe(true);
    });
  });

  test('starting a session refuses a name any holder lists', () => {
    const listed = [s('zellij', 'a'), s('hold', 'b'), s('hold', 'c', true)];
    expect(startProblem(listed, 'new', '~/new', 'box')).toBeNull();
    expect(startProblem(listed, 'a', '~/a', 'box')).toBe('~/a already has a session on box.');
    expect(startProblem(listed, 'b', '~/b', 'box')).toBe('~/b already has a session on box.');
    expect(startProblem(listed, 'c', '~/c', 'box')).toBe('~/c already has a session on box, which has ended: delete it first.');
    expect(startProblem([], 'a', '~/a', 'box')).toBeNull();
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

describe('lists that come back out of order', () => {
  test('an answer older than the last one taken is not taken', () => {
    const n = new NewestAnswer();
    const first = n.ask(), second = n.ask(), third = n.ask();
    expect(n.take(second)).toBe(true);
    expect(n.take(first)).toBe(false);
    expect(n.take(third)).toBe(true);
    expect(n.take(n.ask())).toBe(true);
  });
});
