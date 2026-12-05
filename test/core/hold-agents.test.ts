// The agents in a hold session (src/core/hold-agents.ts): a pane's facts, as hold keeps them,
// read as zellij 0.46.1's attention reads the same.
import { describe, expect, test } from 'vitest';
import { decidingReport, holdAgentOf, holdAgents, paneAttention } from '../../src/core/hold-agents';
import type { HoldPane, PaneFacts, PaneReport } from '../../src/core/hold-frames';
import type { Layout } from '../../src/core/pane-layout';
import { nameForDisplayPath } from '../../src/core/session-name';

const facts = (more: Partial<PaneFacts> = {}): PaneFacts => ({ title: '', reports: [], notice: null, bell: 0, front: '', seen: 0, ended: 0, ...more });
const report = (state: string, at: number, more: Partial<PaneReport> = {}): PaneReport => ({ id: '', state, app: '', kind: '', msg: '', title: '', at, ...more });
const running = { ended: false, status: null };
const att = (f: PaneFacts, pane: Pick<HoldPane, 'ended' | 'status'> = running) => paneAttention(f, pane);

describe('paneAttention', () => {
  test('nothing said: idle, no news', () => {
    expect(att(facts())).toEqual({ state: 'idle', message: '', kind: null, seen: true, changedAt: null, attentionNews: false, seenAnswers: false });
  });

  test('a report: its state, its message, when it came', () => {
    expect(att(facts({ reports: [report('working', 10, { app: 'codex', msg: 'Reading files' })] })))
      .toEqual({ state: 'working', message: 'Reading files', kind: null, seen: false, changedAt: 10, attentionNews: false, seenAnswers: false });
    expect(att(facts({ reports: [report('blocked', 10, { kind: 'permission', msg: 'Run npm test?' })] })))
      .toMatchObject({ state: 'needsYou', message: 'Run npm test?', kind: 'permission', attentionNews: true, seenAnswers: false });
    expect(att(facts({ reports: [report('done', 10)] }))).toMatchObject({ state: 'done', message: 'done', attentionNews: true });
    expect(att(facts({ reports: [report('error', 10, { title: 'Build' })] }))).toMatchObject({ state: 'failed', message: 'failed: Build' });
    // A needs-you with nothing to say: the app says what it waits for (`defaultAsk`).
    expect(att(facts({ reports: [report('blocked', 10, { kind: 'question' })] }))).toMatchObject({ state: 'needsYou', message: '', kind: 'question' });
  });

  test('a part of the work blocked or failed raises the whole; a part working does not', () => {
    const root = report('working', 10, { app: 'codex' });
    const part = report('blocked', 20, { id: 'build/test', kind: 'auth', msg: 'Sign in' });
    expect(decidingReport([root, part])).toEqual({ state: 'needsYou', report: part });
    expect(decidingReport([root, report('working', 30, { id: 'x' })])).toEqual({ state: 'working', report: root });
    // With no report of the whole, a part working decides nothing: the latest report says the state.
    expect(decidingReport([report('working', 30, { id: 'x' })])).toBeNull();
    expect(att(facts({ reports: [report('working', 30, { id: 'x', msg: 'Linting' })] }))).toMatchObject({ state: 'working', message: 'Linting', attentionNews: false, changedAt: null });
    // Failed outranks needs-you's lesser: the first of the most urgent, by id.
    expect(decidingReport([report('error', 1, { id: 'b' }), report('blocked', 2, { id: 'a' })])?.report.id).toBe('a');
  });

  test('a finish is news until seen after it; then the state stays, as no news', () => {
    const done = facts({ reports: [report('done', 10, { msg: 'All tests pass' })] });
    expect(att(done)).toMatchObject({ state: 'done', message: 'All tests pass', seen: false, attentionNews: true, changedAt: 10 });
    expect(att({ ...done, seen: 10 })).toMatchObject({ state: 'done', message: 'All tests pass', seen: true, attentionNews: false, changedAt: null });
    // Working and blocked are now, not past: being seen doesn't hide them.
    expect(att(facts({ reports: [report('blocked', 10)], seen: 20 }))).toMatchObject({ state: 'needsYou', seen: true, attentionNews: true });
  });

  test('a notice and the bell: needs you until seen, which answers them', () => {
    const n = facts({ notice: { title: 'Codex', body: 'Approve the edit?', at: 10 } });
    expect(att(n)).toEqual({ state: 'needsYou', message: 'Approve the edit?', kind: null, seen: false, changedAt: 10, attentionNews: true, seenAnswers: true });
    expect(att(facts({ notice: { title: 'Codex', body: '', at: 10 } }))).toMatchObject({ message: 'Codex' });
    expect(att({ ...n, seen: 10 })).toMatchObject({ state: 'idle', attentionNews: false });
    expect(att(facts({ bell: 10 }))).toMatchObject({ state: 'needsYou', message: '', seenAnswers: true });
    expect(att(facts({ bell: 10, seen: 11 }))).toMatchObject({ state: 'idle' });
  });

  test('an exit other than 0 failed, until seen', () => {
    const ended = facts({ ended: 50 });
    expect(att(ended, { ended: true, status: 2 })).toMatchObject({ state: 'failed', message: 'exited 2', changedAt: 50, attentionNews: true });
    expect(att(ended, { ended: true, status: null })).toMatchObject({ state: 'failed', message: 'exited' });
    expect(att(ended, { ended: true, status: 0 })).toMatchObject({ state: 'idle' });
    expect(att({ ...ended, seen: 50 }, { ended: true, status: 2 })).toMatchObject({ state: 'idle' });
  });

  test('the most urgent wins, as zellij orders them; the first of equals', () => {
    const working = report('working', 10, { msg: 'Thinking' });
    expect(att(facts({ reports: [working], bell: 20 }))).toMatchObject({ state: 'needsYou', changedAt: 20, seenAnswers: true });
    expect(att(facts({ reports: [report('done', 10)], bell: 20 }))).toMatchObject({ state: 'needsYou' });
    expect(att(facts({ reports: [report('done', 10)] }), { ended: true, status: 1 })).toMatchObject({ state: 'done' });
    expect(att(facts({ reports: [report('done', 10)], ended: 20 }), { ended: true, status: 1 })).toMatchObject({ state: 'failed', message: 'exited 1' });
    // The report comes first: a blocked agent's ask isn't answered by being seen.
    expect(att(facts({ reports: [report('blocked', 30, { msg: 'Allow?' })], bell: 20 }))).toMatchObject({ message: 'Allow?', seenAnswers: false, changedAt: 30 });
    // A bell seen goes; the report under it shows again.
    expect(att(facts({ reports: [working], bell: 20, seen: 25 }))).toMatchObject({ state: 'working', message: 'Thinking' });
  });
});

describe('holdAgentOf', () => {
  const none = { command: ['/bin/zsh'] };
  test('as it names itself, else by its command, its title, or the program in front', () => {
    expect(holdAgentOf(facts({ reports: [report('working', 1, { app: 'codex' })] }), none)).toBe('codex');
    expect(holdAgentOf(facts({ reports: [report('working', 1, { app: 'Claude-Code' })] }), none)).toBe('claude');
    expect(holdAgentOf(facts({ reports: [report('working', 1, { app: 'mytool' })] }), none)).toBe('mytool');
    // The latest report that names one.
    expect(holdAgentOf(facts({ reports: [report('working', 2, { app: 'codex' }), report('done', 1, { app: 'gemini', id: 'x' })] }), none)).toBe('codex');
    expect(holdAgentOf(facts(), { command: ['/usr/local/bin/codex', '--full-auto'] })).toBe('codex');
    expect(holdAgentOf(facts({ title: '✳ Claude Code' }), none)).toBe('claude');
    expect(holdAgentOf(facts({ title: 'me@mac:~/code/claude-notes' }), none)).toBeNull();
    expect(holdAgentOf(facts({ front: 'agy' }), none)).toBe('agy');
    expect(holdAgentOf(facts({ front: 'vim', title: 'vim' }), none)).toBeNull();
  });
});

describe('holdAgents', () => {
  const session = nameForDisplayPath('~/code/proj');
  const pane = (id: number, f: PaneFacts | null, more: Partial<HoldPane> = {}): HoldPane => ({
    id, command: ['/bin/zsh'], folder: '/Users/me/code/proj', cols: 80, rows: 24, ended: false, status: null, tag: '', place: null, attention: f, ...more,
  });
  const layout: Layout = {
    tabs: [
      { id: 7, name: '', root: { axis: 'row', parts: [{ share: 1, node: { pane: 3 } }, { share: 1, node: { pane: 1 } }] }, zoomed: null },
      { id: 2, name: 'review', root: { pane: 2 }, zoomed: null },
    ],
    focus: null,
  };

  test('the panes whose program is an agent, in their tabs, in order', () => {
    const panes = new Map([
      [1, pane(1, facts({ reports: [report('working', 5, { app: 'codex' })], title: 'proj' }))],
      // Claude Code's title names its task, not itself: the program in front does.
      [2, pane(2, facts({ title: '✳ Fix the sidebar', front: 'claude', bell: 9 }))],
      [3, pane(3, facts({ title: 'me@mac:~/code/proj' }))],
      // Not in the layout yet; and one from a server older than step 7.
      [4, pane(4, facts({ reports: [report('working', 5, { app: 'codex' })] }))],
      [5, pane(5, null, { command: ['codex'] })],
    ]);
    const agents = holdAgents(session, panes, layout, { tab: 2, pane: 2 });
    expect(agents.map((a) => [a.paneID, a.tabID, a.tabPosition, a.tabName, a.agent, a.state, a.focused, a.topic, a.label, a.seenAnswers])).toEqual([
      // Codex shows its folder's name until it has a task: no topic; a tab not named says nothing.
      [1, 7, 0, '', 'codex', 'working', false, null, '', undefined],
      [2, 2, 1, 'review', 'claude', 'needsYou', true, 'Fix the sidebar', 'Fix the sidebar', true],
    ]);
    expect(agents[0]).toMatchObject({ session, cwd: '/Users/me/code/proj', changedAt: 5, kind: null, seen: false });
  });

  test("agents that would read the same are numbered, as zellij's are", () => {
    const one: Layout = { tabs: [{ id: 1, name: 'codex', root: { axis: 'row', parts: [{ share: 1, node: { pane: 1 } }, { share: 1, node: { pane: 2 } }] }, zoomed: null }], focus: null };
    const codex = facts({ reports: [report('idle', 1, { app: 'codex' })] });
    expect(holdAgents(session, new Map([[1, pane(1, codex)], [2, pane(2, codex)]]), one, null).map((a) => a.label)).toEqual(['1', '2']);
  });
});
