import { describe, expect, test } from 'vitest';
import type { AgentPane, AgentState } from '../../src/core/agents';
import { Attention, attentionKey, defaultAsk, nextJump, onScreen, waitingOrder, type HostAgents, type OnScreen } from '../../src/core/attention';
import { nameForDisplayPath } from '../../src/core/session-name';

const session = nameForDisplayPath('~/code/x');
const agent = (paneID: number, state: AgentState, more: Partial<AgentPane> = {}): AgentPane => ({
  session, paneID, tabID: paneID, tabPosition: paneID, tabName: 'Tab', agent: 'claude', state, message: '', kind: null,
  seen: false, focused: false, cwd: null, changedAt: null, attentionNews: true, topic: null, label: '', ...more,
});
const host = (agents: AgentPane[], id = 'H1', name = 'server'): HostAgents => ({ id, name, agents: new Map([[session, agents]]) });
const nobody: OnScreen = () => false;
const looking = (paneID: number): OnScreen => (_h, a) => a.paneID === paneID;

/** Runs polls in order, each against the one before, and returns what each answered. */
function polls(at: Attention, steps: { agents: AgentPane[]; seen?: OnScreen }[]) {
  let before: ReadonlyMap<string, readonly AgentPane[]> = new Map();
  return steps.map(({ agents, seen = nobody }, i) => {
    const h = host(agents);
    const out = at.update(h, before, [h], seen, 1000 * i);
    before = h.agents;
    return out;
  });
}

describe('attention', () => {
  test('a finish of real work is news, posted once, and counts until looked at', () => {
    const at = new Attention();
    const [, , done] = polls(at, [{ agents: [agent(1, 'idle')] }, { agents: [agent(1, 'working')] }, { agents: [agent(1, 'done', { label: 'Fix rows', message: 'All green' })] }]);
    expect(done?.post).toEqual([{
      key: attentionKey('H1', agent(1, 'done')), host: 'H1', session, paneID: 1, title: 'Claude finished', body: 'All green',
      subtitle: '~/code/x · Fix rows — server', sound: false,
    }]);
    const a = agent(1, 'done');
    expect(at.shownState('H1', a)).toBe('done');
    expect(at.isWaiting('H1', a)).toBe(true);
    expect(at.badge([host([a])])).toBe(1);
    // zellij turns it idle by itself: still shown finished.
    polls(at, [{ agents: [a] }, { agents: [agent(1, 'idle')] }]);
    expect(at.shownState('H1', agent(1, 'idle'))).toBe('done');
    // Looked at: zellij is asked to mark it seen, once.
    expect(at.markSeen('H1', a)).toEqual({ post: [], withdraw: [attentionKey('H1', a)], markSeen: [{ host: 'H1', session, paneID: 1 }] });
    expect(at.shownState('H1', a)).toBe('idle');
    expect(at.markSeen('H1', a)).toEqual({ post: [], withdraw: [], markSeen: [] });
  });

  test('needs you: a notice with a sound and a default text; answered, it is no longer waiting', () => {
    const at = new Attention();
    const [, ask] = polls(at, [{ agents: [agent(1, 'working')] }, { agents: [agent(1, 'needsYou', { kind: 'permission' })] }]);
    expect(ask?.post.map((n) => [n.title, n.body, n.sound])).toEqual([['Claude needs you', 'Waiting for your approval.', true]]);
    expect(at.isWaiting('H1', agent(1, 'needsYou'))).toBe(true);
    // Answered elsewhere: back to work, nothing posted.
    const [, , back] = polls(at, [{ agents: [agent(1, 'working')] }, { agents: [agent(1, 'needsYou')] }, { agents: [agent(1, 'working')] }]);
    expect(back?.post).toEqual([]);
    expect(at.isWaiting('H1', agent(1, 'working'))).toBe(false);
    expect([defaultAsk('question'), defaultAsk('auth'), defaultAsk(null), defaultAsk('other')])
      .toEqual(['Waiting for your answer.', 'Waiting for you to sign in.', 'Waiting for your input.', 'Waiting for your input.']);
  });

  test('a failure is news from any state', () => {
    const at = new Attention();
    const [, failed] = polls(at, [{ agents: [agent(1, 'idle')] }, { agents: [agent(1, 'failed', { message: 'exit 1' })] }]);
    expect(failed?.post.map((n) => [n.title, n.body])).toEqual([['Claude failed', 'exit 1']]);
    expect(at.shownState('H1', agent(1, 'failed'))).toBe('failed');
  });

  test("idle to done, or done to idle, isn't news", () => {
    const at = new Attention();
    const out = polls(at, [{ agents: [agent(1, 'idle')] }, { agents: [agent(1, 'done')] }, { agents: [agent(1, 'idle')] }]);
    expect(out.flatMap((o) => o.post)).toEqual([]);
    expect(at.shownState('H1', agent(1, 'done'))).toBe('idle');
    // needsYou to idle (answered by quitting) isn't either; needsYou to done is.
    const at2 = new Attention();
    expect(polls(at2, [{ agents: [agent(1, 'needsYou')] }, { agents: [agent(1, 'idle')] }]).flatMap((o) => o.post)).toEqual([]);
    expect(polls(at2, [{ agents: [agent(1, 'needsYou')] }, { agents: [agent(1, 'done')] }])[1]?.post.map((n) => n.title)).toEqual(['Claude finished']);
  });

  test('nothing is news while it happens on screen, and what is on screen is cleared', () => {
    const at = new Attention();
    const out = polls(at, [
      { agents: [agent(1, 'working'), agent(2, 'working')] },
      { agents: [agent(1, 'done'), agent(2, 'done')], seen: looking(1) },
    ]);
    expect(out[1]?.post.map((n) => n.paneID)).toEqual([2]);
    // The one on screen: zellij is asked to mark it seen, and it was never unseen.
    expect(out[1]?.markSeen).toEqual([{ host: 'H1', session, paneID: 1 }]);
    expect(out[1]?.withdraw).toEqual([]);
    expect(at.shownState('H1', agent(1, 'done'))).toBe('idle');
    // Going to the other one later clears it then.
    const h = host([agent(1, 'done'), agent(2, 'done')]);
    const swept = at.sweep([h], looking(2));
    expect(swept.withdraw).toEqual([attentionKey('H1', agent(2, 'done'))]);
    expect(swept.markSeen).toEqual([{ host: 'H1', session, paneID: 2 }]);
    // Asked once per state: another sweep asks nothing.
    expect(at.sweep([h], looking(2))).toEqual({ post: [], withdraw: [], markSeen: [] });
    expect(at.badge([h])).toBe(0);
  });

  test("a needs-you that being looked at answers (a hold pane's bell or notice) is marked seen; an agent's ask isn't", () => {
    const at = new Attention();
    const bell = agent(1, 'needsYou', { seenAnswers: true });
    const out = polls(at, [{ agents: [agent(1, 'working'), agent(2, 'working')] }, { agents: [bell, agent(2, 'needsYou')] }]);
    expect(out[1]?.post.map((n) => [n.paneID, n.title, n.body])).toEqual([[1, 'Claude needs you', 'Waiting for your input.'], [2, 'Claude needs you', 'Waiting for your input.']]);
    const h = host([bell, agent(2, 'needsYou')]);
    expect(at.sweep([h], looking(1))).toEqual({ post: [], withdraw: [attentionKey('H1', bell)], markSeen: [{ host: 'H1', session, paneID: 1 }] });
    // Asked once; a click still withdraws it.
    expect(at.markSeen('H1', bell)).toEqual({ post: [], withdraw: [attentionKey('H1', bell)], markSeen: [] });
    expect(at.markSeen('H1', agent(2, 'needsYou')).markSeen).toEqual([]);
    // Seen already: nothing to ask.
    expect(new Attention().markSeen('H1', { ...bell, seen: true }).markSeen).toEqual([]);
  });

  test('a bell over a finish, dismissed: the finish under it, seen with it, is no news again', () => {
    const at = new Attention();
    const done = agent(1, 'done', { message: 'All green' });
    const out = polls(at, [
      { agents: [agent(1, 'working')] }, { agents: [done] }, { agents: [agent(1, 'needsYou', { seenAnswers: true })] },
      { agents: [{ ...done, seen: true, attentionNews: false }] },
    ]);
    expect(out.map((o) => o.post.map((n) => n.title))).toEqual([[], ['Claude finished'], ['Claude needs you'], []]);
    expect(at.shownState('H1', done)).toBe('idle');
    // zellij's needs-you (no seenAnswers) going to done is still a finish.
    const z = polls(new Attention(), [{ agents: [agent(1, 'needsYou')] }, { agents: [{ ...done, attentionNews: false }] }]);
    expect(z[1]?.post.map((n) => n.title)).toEqual(['Claude finished']);
  });

  test('a needs-you on screen withdraws its notice each time it is looked at', () => {
    const at = new Attention();
    polls(at, [{ agents: [agent(1, 'working')] }, { agents: [agent(1, 'needsYou')] }]);
    const h = host([agent(1, 'needsYou')]);
    expect(at.sweep([h], looking(1)).withdraw).toEqual([attentionKey('H1', agent(1, 'needsYou'))]);
    expect(at.isWaiting('H1', agent(1, 'needsYou'))).toBe(true);
  });

  test('at launch: no news, but a finish zellij still calls unseen shows', () => {
    const at = new Attention();
    const [first] = polls(at, [{ agents: [agent(1, 'done'), agent(2, 'done', { seen: true }), agent(3, 'done', { attentionNews: false }), agent(4, 'failed')] }]);
    expect(first?.post).toEqual([]);
    expect([1, 2, 3, 4].map((id) => at.shownState('H1', agent(id, id === 4 ? 'failed' : 'done')))).toEqual(['done', 'idle', 'idle', 'failed']);
    // On screen at launch: not unseen, and zellij is asked to mark it.
    const at2 = new Attention();
    const [shown] = polls(at2, [{ agents: [agent(1, 'done')], seen: looking(1) }]);
    expect(shown?.markSeen).toEqual([{ host: 'H1', session, paneID: 1 }]);
    expect(at2.shownState('H1', agent(1, 'done'))).toBe('idle');
  });

  test('looked at in another terminal', () => {
    const at = new Attention();
    polls(at, [{ agents: [agent(1, 'working')] }, { agents: [agent(1, 'done')] }]);
    expect(at.shownState('H1', agent(1, 'done'))).toBe('done');
    polls(at, [{ agents: [agent(1, 'done')] }, { agents: [agent(1, 'done', { seen: true })] }]);
    expect(at.shownState('H1', agent(1, 'done', { seen: true }))).toBe('idle');
  });

  test('since: zellij\'s time, else when the app first saw the state', () => {
    const at = new Attention();
    polls(at, [{ agents: [agent(1, 'working')] }, { agents: [agent(1, 'working')] }, { agents: [agent(1, 'done')] }]);
    expect(at.since('H1', agent(1, 'done'))).toBe(2000);
    expect(at.since('H1', agent(1, 'done', { changedAt: 5 }))).toBe(5);
    expect(at.since('H1', agent(9, 'done'))).toBeNull();
  });

  test("panes that are gone are forgotten, and only that host's", () => {
    const at = new Attention();
    const other = host([agent(1, 'working')], 'H2', 'other');
    at.update(other, new Map(), [other], nobody, 0);
    at.update(host([agent(1, 'done')], 'H2'), other.agents, [], nobody, 1);
    polls(at, [{ agents: [agent(1, 'working')] }, { agents: [agent(1, 'done')] }, { agents: [] }]);
    expect(at.shownState('H1', agent(1, 'done'))).toBe('idle');
    expect(at.shownState('H2', agent(1, 'done'))).toBe('done');
    // Back again: it appeared, so it is no news (zellij still calls it unseen, so it shows).
    expect(polls(at, [{ agents: [agent(1, 'done')] }])[0]?.post).toEqual([]);
  });

  test('a state change asks zellij to mark seen again', () => {
    const at = new Attention();
    polls(at, [{ agents: [agent(1, 'working')] }, { agents: [agent(1, 'done')] }]);
    expect(at.markSeen('H1', agent(1, 'done')).markSeen).toHaveLength(1);
    polls(at, [{ agents: [agent(1, 'done')] }, { agents: [agent(1, 'working')] }, { agents: [agent(1, 'done')] }]);
    expect(at.markSeen('H1', agent(1, 'done')).markSeen).toHaveLength(1);
  });

  test('⌥⌘J marks every finish and failure seen, not what needs you', () => {
    const at = new Attention();
    polls(at, [{ agents: [agent(1, 'working'), agent(2, 'working'), agent(3, 'working')] }, { agents: [agent(1, 'done'), agent(2, 'failed'), agent(3, 'needsYou')] }]);
    const h = host([agent(1, 'done'), agent(2, 'failed'), agent(3, 'needsYou')]);
    expect(at.badge([h])).toBe(3);
    expect(at.markAllSeen([h]).markSeen.map((m) => m.paneID)).toEqual([1, 2]);
    expect(at.badge([h])).toBe(1);
  });

  test('a session at a folder outside home, and a host with two agents in one place', () => {
    const at = new Attention();
    const plain = { ...agent(1, 'working'), session: 'scratch' };
    const h1 = { id: 'H1', name: 'Mac', agents: new Map([['scratch', [plain]]]) };
    const h2 = { id: 'H1', name: 'Mac', agents: new Map([['scratch', [{ ...plain, state: 'done' as const }]]]) };
    at.update(h1, new Map(), [h1], nobody, 0);
    expect(at.update(h2, h1.agents, [h2], nobody, 1).post[0]?.subtitle).toBe('scratch — Mac');
  });
});

describe('on screen', () => {
  const a = agent(1, 'done', { tabID: 4, focused: true });
  test('the app in front, a window shown, the session selected, the tab shown', () => {
    const all = { active: true, windowShown: true, selected: true, tabs: new Set([4]) };
    expect(onScreen(all, a)).toBe(true);
    for (const k of ['active', 'windowShown', 'selected'] as const) expect(onScreen({ ...all, [k]: false }, a)).toBe(false);
    expect(onScreen({ ...all, tabs: new Set([3]) }, a)).toBe(false);
    // An older zellij doesn't say: the focused pane will do.
    expect(onScreen({ ...all, tabs: undefined }, a)).toBe(true);
    expect(onScreen({ ...all, tabs: undefined }, { ...a, focused: false })).toBe(false);
  });
});

describe('the waiting agents', () => {
  test('most urgent first, in sidebar order within that', () => {
    const rows: [string, AgentState][] = [['a', 'done'], ['b', 'needsYou'], ['c', 'working'], ['d', 'failed'], ['e', 'needsYou'], ['f', 'idle']];
    const waiting = (r: [string, AgentState]) => r[1] !== 'working' && r[1] !== 'idle';
    expect(waitingOrder(rows, (r) => r[1], waiting).map((r) => r[0])).toEqual(['b', 'e', 'd', 'a']);
  });
  test('⌘J goes to the first, then on round', () => {
    expect(nextJump([], null)).toBe(-1);
    expect(nextJump(['a', 'b'], null)).toBe(0);
    expect(nextJump(['a', 'b'], 'a')).toBe(1);
    expect(nextJump(['a', 'b'], 'b')).toBe(0);
    expect(nextJump(['a', 'b'], 'gone')).toBe(0);
  });
});
