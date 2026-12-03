import { describe, expect, test } from 'vitest';
import * as A from '../../src/core/agent-tabs';
import { applyEvents, emptyConversation, makeItem } from '../../src/core/conversation';

const tab = (session: string, number: number, host = 'H'): A.AgentTab => ({ host, session, kind: 'codex', number, threadId: `th-${String(number)}`, title: '', folder: '/p' });

describe('agent-tabs.json', () => {
  test('written and read back', () => {
    const a = A.withTab(A.withTab(A.noAgentTabs(), tab('~∕x', 1)), tab('~∕x', 2));
    expect(A.parseAgentTabs(A.agentTabsText(a))).toEqual(a);
  });

  test("what isn't a tab, or names one already read, is left out", () => {
    const text = JSON.stringify({ version: 1, tabs: [tab('s', 1), { ...tab('s', 2), kind: 'claude' }, { ...tab('s', 3), number: 0 }, { host: 'H' }, 'x', { ...tab('s', 1), threadId: 'other' }] });
    expect(A.parseAgentTabs(text)?.tabs.map((t) => [t.number, t.threadId])).toEqual([[1, 'th-1']]);
  });

  test("a file this app doesn't read (another version, another shape) is null: kept, not written over", () => {
    for (const text of ['nope', '[1]', '{}', JSON.stringify({ tabs: [tab('s', 1)] }), JSON.stringify({ version: 2, tabs: [tab('s', 1)] }), JSON.stringify({ version: 1, tabs: {} })]) {
      expect(A.parseAgentTabs(text)).toBeNull();
    }
  });

  test('a number in use is never given again, whatever the file says', () => {
    const a = A.parseAgentTabs(JSON.stringify({ version: 1, tabs: [tab('s', 4)], next: { 'H\ns': 2 } }));
    expect(a === null ? 0 : A.nextNumber(a, 'H', 's')).toBe(5);
  });
});

describe('numbers and ids', () => {
  test("a closed tab's number isn't used again in its session; other sessions count on their own", () => {
    let a = A.withTab(A.withTab(A.noAgentTabs(), tab('s', 1)), tab('s', 2));
    a = A.withoutTab(a, { host: 'H', session: 's', number: 2 });
    expect([A.nextNumber(a, 'H', 's'), A.nextNumber(a, 'H', 'other'), A.nextNumber(a, 'G', 's')]).toEqual([3, 1, 1]);
  });

  test('a deleted session takes its tabs and keeps its numbers; a removed host takes both', () => {
    const a = A.withTab(A.withTab(A.noAgentTabs(), tab('s', 1)), tab('t', 1, 'G'));
    const deleted = A.withoutSession(a, 'H', 's');
    expect([deleted.tabs.map((t) => t.host), A.nextNumber(deleted, 'H', 's')]).toEqual([['G'], 2]);
    const removed = A.withoutHost(a, 'G');
    expect([removed.tabs.map((t) => t.host), A.nextNumber(removed, 'G', 't')]).toEqual([['H'], 1]);
    const kept = A.forHosts(a, ['H']);
    expect([kept.tabs.map((t) => t.host), Object.keys(kept.next)]).toEqual([['H'], ['H\ns']]);
    expect(A.forHosts(a, ['H', 'G'])).toBe(a);
  });

  test('tabs of a session with no row in the sidebar have nowhere to show: they go', () => {
    const a = A.withTab(A.withTab(A.withTab(A.noAgentTabs(), tab('s', 1)), tab('s', 2)), tab('scratch', 1));
    expect(A.sessionsGone(a, 'H', new Set(['s']))).toEqual(['scratch']);
    expect(A.sessionsGone(a, 'H', new Set(['s', 'scratch']))).toEqual([]);
    expect(A.sessionsGone(a, 'G', new Set())).toEqual([]);
  });

  test("an id's tab, from its last @", () => {
    expect(A.tabSuffix('codex', 2)).toBe('@codex-2');
    expect(A.splitTabId('server:~/x@codex-2')).toEqual({ session: 'server:~/x', kind: 'codex', number: 2 });
    expect(A.splitTabId('~/me@work/x@agy-10')).toEqual({ session: '~/me@work/x', kind: 'agy', number: 10 });
    expect([A.splitTabId('~/me@work'), A.splitTabId('x@codex-0'), A.splitTabId('x@codex-2#3'), A.splitTabId('x#3')]).toEqual([null, null, null, null]);
  });

  test('a title from the first prompt', () => {
    expect([A.titleFrom('\n  Fix the build \nthen test'), A.titleFrom(''), A.titleFrom('x'.repeat(80)).length]).toEqual(['Fix the build', '', 60]);
    // Never half a character.
    expect(A.titleFrom(`${'x'.repeat(58)}😀😀`)).toBe(`${'x'.repeat(58)}…`);
  });
  test("a tab's line says it is a conversation, so it isn't read as the agent's own pane", () => {
    expect([A.tabLineTitle('codex'), A.tabLineTitle('agy')]).toEqual(['Codex conversation', 'Antigravity conversation']);
  });
});

test('a tab joins attention as a pane below zero: needing you while it asks', () => {
  const c = applyEvents(emptyConversation, [
    { kind: 'turnStarted', turnId: 't' },
    { kind: 'item', turnId: 't', item: makeItem('m', { kind: 'agent', text: 'Checking' }, 'done') },
    { kind: 'asked', waiting: { key: 'g-n0', turnId: 't', itemId: null, ask: { kind: 'command', command: 'npm test', cwd: '/p', reason: null, network: null }, approve: {}, deny: {} } },
  ]);
  const p = A.tabPane({ ...tab('s', 3), title: 'Fix it' }, c);
  expect(p).toMatchObject({ session: 's', paneID: -3, agent: 'codex', state: 'needsYou', message: 'Run npm test?', kind: 'permission', label: 'Fix it', attentionNews: false });
  expect([A.isTabPane(p.paneID), A.tabNumberOf(p.paneID), A.isTabPane(0)]).toEqual([true, 3, false]);
});

test("a new tab's folder: the session's, absolute on its host; home for one not named after a folder", () => {
  expect([A.tabFolder('~∕code∕x', '/home/me'), A.tabFolder('∕srv∕y', '/home/me'), A.tabFolder('dev', '/home/me'), A.tabFolder('~', '/home/me')])
    .toEqual(['/home/me/code/x', '/srv/y', '/home/me', '/home/me']);
  expect(A.tabFolder('~∕x', '')).toBeNull();
});

test("the sidebar's summary changes with the title, state and last line, but not with words while it works", () => {
  const t = tab('s', 1);
  const working = applyEvents(emptyConversation, [{ kind: 'turnStarted', turnId: 'u' }, { kind: 'item', turnId: 'u', item: makeItem('m', { kind: 'agent', text: 'Hel' }, 'running') }]);
  const more = applyEvents(working, [{ kind: 'delta', turnId: 'u', itemId: 'm', to: 'text', text: 'lo' }]);
  expect(A.tabSummary(t, more)).toBe(A.tabSummary(t, working));
  const done = applyEvents(more, [{ kind: 'turnEnded', turnId: 'u', state: 'done', error: null }]);
  expect(A.tabSummary(t, done)).not.toBe(A.tabSummary(t, more));
  expect(A.tabSummary({ ...t, title: 'Fix it' }, done)).not.toBe(A.tabSummary(t, done));
  // Stuck, or no longer: its row changes (Start Again).
  expect(A.tabSummary(t, done, false, 'held')).not.toBe(A.tabSummary(t, done));
  expect(A.tabSummary(t, done, false, 'held')).not.toBe(A.tabSummary(t, done, false, 'slow'));
});

test("a host's agents with its tabs among them; on screen only while shown in its selected session", () => {
  const pane = { ...A.tabPane(tab('s', 1), emptyConversation), paneID: 7 };
  const t1 = A.tabPane(tab('s', 1), emptyConversation), t2 = A.tabPane(tab('n', 2), emptyConversation);
  const agents = new Map([['s', [pane]]]);
  expect(A.withTabPanes(agents, [])).toBe(agents);
  expect([...A.withTabPanes(agents, [t1, t2])].map(([k, v]) => [k, v.map((a) => a.paneID)])).toEqual([['s', [7, -1]], ['n', [-2]]]);
  expect(agents.get('s')).toHaveLength(1);
  const on = { active: true, windowShown: true, selected: true, shownTab: 1 };
  expect([A.tabOnScreen(on, t1), A.tabOnScreen({ ...on, shownTab: null }, t1), A.tabOnScreen({ ...on, shownTab: 2 }, t1),
    A.tabOnScreen({ ...on, selected: false }, t1), A.tabOnScreen({ ...on, active: false }, t1)]).toEqual([true, false, false, false, false]);
});
