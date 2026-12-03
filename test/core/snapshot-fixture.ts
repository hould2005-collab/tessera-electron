// Snapshots for the palette's and the menus' cases: two hosts, a few sessions and agents.
import type { AgentRow, HostRow, SessionRow, Snapshot } from '../../src/core/api';
import { nameForDisplayPath } from '../../src/core/session-name';
import type { SessionItem, SessionStatus } from '../../src/core/store-rules';

export const MAC = 'A0B1C2D3-E4F5-4677-8899-AABBCCDDEEFF';
export const GPU = '6F1C2D3E-0A1B-4C5D-8E9F-001122334455';

export function agent(o: Partial<AgentRow> & { paneID: number; agent: string }): AgentRow {
  return {
    tabID: 0, title: o.agent === 'codex' ? 'Codex' : 'Claude Code', label: '', topic: null, tabName: 'Tab #1', shown: false,
    state: 'idle', message: '', since: null, waiting: false, ...o,
  };
}

export function session(host: string, path: string, status: SessionStatus = 'running', o: Partial<SessionRow> = {}): SessionRow {
  const name = path.startsWith('~') || path.startsWith('/') ? nameForDisplayPath(path) : path;
  const item: SessionItem = { name, displayPath: name === path ? null : path, status, lastOpened: null };
  return {
    ref: { host, name }, item, agents: [], agentTabs: [], shownTab: null, refused: false, ending: null, sharing: false, shareTried: false, attached: false,
    favourite: false, attach: null, ...o,
  };
}

export function host(id: string, name: string, sessions: SessionRow[], o: Partial<HostRow> = {}): HostRow {
  return {
    id, name, kind: id === MAC ? 'local' : 'ssh', state: { kind: 'ready' }, hasHome: true, system: 'Linux x86_64', editor: 'nvim', fullAccess: false,
    installing: null, zellijProblem: null, canInstallZellij: true, zellijOutdated: false,
    tools: { claude: { kind: 'onPath' }, codex: { kind: 'onPath' }, agy: { kind: 'missing' } }, launches: { codex: true, agy: false }, sessions, ...o,
  };
}

export function snapshot(o: Partial<Snapshot> = {}): Snapshot {
  return {
    hosts: [], selection: null, waiting: [], badge: 0, alert: null, confirmInstall: null, transfers: [], installLog: '~/Library/Logs/ZellijManager/install.log',
    settings: { sidebarHidden: false, sidebarWidth: 260, fontDelta: 0, previewMode: 'automatic', appearance: 'system' },
    tabAgent: 'claude', lastAgent: 'claude', favourites: [], recent: [],
    viewer: { tabs: [], current: null, shown: false, filling: false, width: 560 }, overlay: null, confirm: null, hints: false, ...o,
  };
}

/**
 * This Mac: ~/life-ops (Claude working, Codex waiting), ~/zm-viewer-test (closed), ~/code/api;
 * gpu: ~/code/api (exited), ~/train (Claude done).
 */
export function world(o: Partial<Snapshot> = {}): Snapshot {
  const lifeOps = session(MAC, '~/life-ops', 'running', { agents: [
    agent({ paneID: 1, agent: 'claude', label: 'Fix sidebar rows', topic: 'Fix sidebar rows', state: 'working' }),
    agent({ paneID: 2, agent: 'codex', title: 'Codex', label: 'Review', state: 'needsYou', waiting: true }),
  ] });
  const train = session(GPU, '~/train', 'running', { agents: [agent({ paneID: 7, agent: 'claude', label: 'Sweep', state: 'done', waiting: true })] });
  return snapshot({
    hosts: [
      host(MAC, 'This Mac', [lifeOps, session(MAC, '~/zm-viewer-test', 'closed'), session(MAC, '~/code/api')]),
      host(GPU, 'gpu', [session(GPU, '~/code/api', 'exited'), train]),
    ],
    ...o,
  });
}

/** The value, which a case knows is there. */
export function some<T>(x: T | null | undefined): T {
  if (x === null || x === undefined) throw new Error('missing');
  return x;
}

export const ref = (h: string, path: string): { host: string; name: string } => ({ host: h, name: nameForDisplayPath(path) });
