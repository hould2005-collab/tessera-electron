// The agents in a hold session (M7 step 7): what each pane's program said of itself, as hold
// keeps it (`PaneFacts`), read as zellij 0.46.1's attention reads the same: so an agent is the
// same row, with the same notices, in a session of either kind.
//
// zellij's own sources this has no word of (output not yet seen, a pane gone quiet, a command's
// end from OSC 133) are left for later (BACKLOG.md).

import { agentIn, agentInCommand, agentInTitle, labeled, topicInTitle, type AgentPane, type AgentState } from './agents';
import type { HoldPane, PaneFacts, PaneReport } from './hold-frames';
import { panesOf, type Focus, type Layout } from './pane-layout';
import { displayPathForName } from './session-name';
import { lowercased, splitWhere } from './text';

/** A pane's attention: what `parsePanes` reads from zellij's, for an `AgentPane`. */
export interface PaneAttention {
  state: AgentState;
  message: string;
  kind: string | null;
  seen: boolean;
  changedAt: number | null;
  attentionNews: boolean;
  /** Being looked at answers it: a notice or the bell (`AgentPane.seenAnswers`). */
  seenAnswers: boolean;
}

/** zellij's order: the higher wins. */
const rank: Readonly<Record<AgentState, number>> = { idle: 0, working: 1, done: 2, failed: 3, needsYou: 4 };

const fromReport: Readonly<Record<string, AgentState>> = { idle: 'idle', working: 'working', done: 'done', blocked: 'needsYou', error: 'failed' };

interface Candidate {
  state: AgentState;
  message: string;
  kind: string | null;
  at: number;
  /** Gone once the pane is seen after it came: a finish, a notice, the bell. */
  past: boolean;
  seenAnswers: boolean;
}

/**
 * The report that says the work's state, as zellij picks it: the one with no id, raised by a
 * part under it that is blocked or failed (the first by id, as zellij's are kept in order).
 */
export function decidingReport(reports: readonly PaneReport[]): { state: AgentState; report: PaneReport } | null {
  const root = reports.find((r) => r.id === '');
  let best = root === undefined ? null : { state: fromReport[root.state] ?? 'idle', report: root };
  for (const r of [...reports].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    if (r.id === '') continue;
    const s = r.state === 'blocked' ? 'needsYou' : r.state === 'error' ? 'failed' : null;
    if (s !== null && (best === null || rank[s] > rank[best.state])) best = { state: s, report: r };
  }
  return best;
}

/** The report last changed: the first of the latest. */
function latestReport(reports: readonly PaneReport[]): PaneReport | null {
  let latest: PaneReport | null = null;
  for (const r of reports) if (latest === null || latest.at < r.at) latest = r;
  return latest;
}

/** zellij's text for a report with no `msg`. "" for a needs-you with nothing to say: the app says what it waits for. */
function reportText(state: AgentState, r: PaneReport): string {
  const head = state === 'needsYou' ? r.kind === '' ? 'needs you' : r.kind : state === 'failed' ? 'failed' : state;
  if (r.title !== '') return state === 'working' ? r.title : `${head}: ${r.title}`;
  return state === 'needsYou' ? '' : head;
}

/**
 * A pane's attention from its facts, as zellij resolves it: each source a candidate, those of
 * the past (a finish, a notice, the bell, an exit) hidden once the pane was seen after them,
 * and the most urgent of the rest, the first of equals. With none, the latest report's state.
 */
export function paneAttention(f: PaneFacts, pane: Pick<HoldPane, 'ended' | 'status'>): PaneAttention {
  const cs: Candidate[] = [];
  const latest = latestReport(f.reports);
  const d = decidingReport(f.reports);
  if (d !== null && d.state !== 'idle') {
    const r = d.report;
    cs.push({
      state: d.state, message: r.msg !== '' ? r.msg : latest !== null && latest.msg !== '' ? latest.msg : reportText(d.state, r),
      kind: r.kind === '' ? null : r.kind, at: r.at, past: d.state === 'done' || d.state === 'failed', seenAnswers: false,
    });
  }
  if (f.notice !== null) {
    cs.push({ state: 'needsYou', message: f.notice.body !== '' ? f.notice.body : f.notice.title, kind: null, at: f.notice.at, past: true, seenAnswers: true });
  }
  if (f.bell > 0) cs.push({ state: 'needsYou', message: '', kind: null, at: f.bell, past: true, seenAnswers: true });
  if (pane.ended && pane.status !== 0 && f.ended > 0) {
    cs.push({ state: 'failed', message: pane.status === null ? 'exited' : `exited ${String(pane.status)}`, kind: null, at: f.ended, past: true, seenAnswers: false });
  }
  const seen = (at: number) => f.seen >= at;
  let best: Candidate | null = null;
  for (const c of cs) {
    if (c.past && seen(c.at)) continue;
    if (best === null || rank[c.state] > rank[best.state]) best = c;
  }
  if (best !== null) {
    return {
      state: best.state, message: best.message, kind: best.kind, seen: seen(best.at), changedAt: best.at,
      attentionNews: best.state !== 'working', seenAnswers: best.seenAnswers,
    };
  }
  return {
    state: latest === null ? 'idle' : fromReport[latest.state] ?? 'idle',
    message: latest?.msg ?? '', kind: latest === null || latest.kind === '' ? null : latest.kind,
    seen: latest === null || seen(latest.at), changedAt: null, attentionNews: false, seenAnswers: false,
  };
}

/**
 * The agent a pane runs: as it names itself in its reports, else by its command, its title,
 * or the program in front.
 */
export function holdAgentOf(f: PaneFacts, pane: Pick<HoldPane, 'command'>): string | null {
  const named = [...f.reports].sort((a, b) => b.at - a.at).find((r) => r.app !== '');
  if (named !== undefined) return agentIn(named.app) ?? lowercased(named.app);
  return agentInCommand(pane.command.join(' ')) ?? agentInTitle(f.title) ?? (f.front === '' ? null : agentInCommand(f.front));
}

const lastPathComponent = (path: string): string | null => (path === '' ? null : splitWhere(path, (c) => c === '/').at(-1) ?? null);

/**
 * The agents in a session's panes, in the app's layout of it: those whose program is one, each
 * in its tab. A pane the layout doesn't have yet, or one with no facts (its server is older
 * than M7 step 7), has none.
 */
export function holdAgents(session: string, panes: ReadonlyMap<number, HoldPane>, layout: Layout, focus: Focus | null): AgentPane[] {
  const found: AgentPane[] = [];
  layout.tabs.forEach((tab, i) => {
    for (const id of panesOf(tab.root)) {
      const p = panes.get(id);
      const f = p?.attention;
      if (p === undefined || f === null || f === undefined) continue;
      const agent = holdAgentOf(f, p);
      if (agent === null) continue;
      const a = paneAttention(f, p);
      const folders = [lastPathComponent(p.folder), lastPathComponent(displayPathForName(session) ?? '')].filter((x) => x !== null);
      const topic = topicInTitle(f.title, agent, tab.name, folders);
      found.push({
        session, paneID: id, tabID: tab.id, tabPosition: i, tabName: tab.name, agent,
        state: a.state, message: a.message, kind: a.kind, seen: a.seen, ...(a.seenAnswers ? { seenAnswers: true } : {}),
        focused: focus?.pane === id, cwd: p.folder === '' ? null : p.folder,
        changedAt: a.changedAt, attentionNews: a.attentionNews, topic, label: topic ?? tab.name,
      });
    }
  });
  found.sort((a, b) => a.tabPosition - b.tabPosition || a.paneID - b.paneID);
  return labeled(found);
}
