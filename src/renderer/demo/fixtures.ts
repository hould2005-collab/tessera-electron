// 0.2's demo (Demo.swift): three hosts, a few sessions and agents, for looking at the window
// without connecting anywhere, and for the renderer's tests in plain Chromium.

import type { AgentRow, HostRow, ScreenPath, SessionRow, Snapshot, ViewerRow } from '../../core/api';
import { nameForDisplayPath } from '../../core/session-name';
import type { SessionStatus } from '../../core/store-rules';

export const SERVER = '3C1F7A52-9D0B-4E2A-8F61-2B7C9E0D4A13';
export const MAC = 'A0B1C2D3-E4F5-4677-8899-AABBCCDDEEFF';
export const GPU = '6F1C2D3E-0A1B-4C5D-8E9F-001122334455';

const minute = 60_000;

function agent(o: Partial<AgentRow> & Pick<AgentRow, 'paneID' | 'tabID' | 'agent' | 'title' | 'tabName'>, now: number): AgentRow {
  return { label: '', topic: null, shown: false, state: 'idle', message: '', since: now - 3 * minute, waiting: false, ...o };
}

function row(host: string, path: string, status: SessionStatus, agents: AgentRow[] = []): SessionRow {
  const name = path.startsWith('~') || path.startsWith('/') ? nameForDisplayPath(path) : path;
  return {
    ref: { host, name }, item: { name, displayPath: name === path ? null : path, status, lastOpened: null }, agents, agentTabs: [], shownTab: null,
    refused: false, ending: null, sharing: false, shareTried: false, attached: false, favourite: false, attach: null,
  };
}

function hostRow(id: string, name: string, kind: HostRow['kind'], sessions: SessionRow[], o: Partial<HostRow> = {}): HostRow {
  return {
    id, name, kind, state: { kind: 'ready' }, hasHome: true, system: 'Linux x86_64', editor: 'nvim', fullAccess: false, installing: null,
    zellijProblem: null, canInstallZellij: true, zellijOutdated: false,
    tools: { claude: { kind: 'onPath' }, codex: { kind: 'onPath' }, agy: { kind: 'onPath' } }, launches: { codex: true, agy: true }, sessions, ...o,
  };
}

export function demoSnapshot(now: number, select = '~/data/runs/2026-11'): Snapshot {
  const api = row(SERVER, '~/code/api', 'running', [
    agent({ paneID: 2, tabID: 1, agent: 'claude', title: 'Claude', tabName: 'tests', state: 'needsYou', message: 'Allow Bash: npm test -- --watch=false?', waiting: true, since: now - 2 * minute }, now),
    agent({ paneID: 4, tabID: 2, agent: 'codex', title: 'Codex', tabName: 'refactor', state: 'working', message: 'Editing src/routes.ts', topic: 'Split the routes', since: now - 14 * minute }, now),
  ]);
  const zm = row(SERVER, '~/code/zellij-manager', 'running', [
    agent({ paneID: 1, tabID: 0, agent: 'agy', title: 'agy', tabName: 'viewer', state: 'done', message: 'Turn complete', waiting: true, since: now - 40 * minute }, now),
  ]);
  const hosts = [
    hostRow(SERVER, 'server', 'ssh', [api, zm, row(SERVER, '~/notes', 'exited'), row(SERVER, 'dev', 'running'),
      row(SERVER, '~/data/runs/2026-11', 'closed'), row(SERVER, '/srv/www', 'closed')]),
    hostRow(MAC, 'This Mac', 'local', [row(MAC, '~', 'running'), row(MAC, '~/papers/thesis', 'closed')]),
    hostRow(GPU, 'gpu-box', 'ssh', [row(GPU, '~/train', 'closed')], { state: { kind: 'failed', message: 'Cannot reach gpu-box: Operation timed out' } }),
  ];
  return {
    hosts,
    selection: { host: SERVER, name: nameForDisplayPath(select) },
    waiting: [{ host: SERVER, session: api.ref.name, paneID: 2 }, { host: SERVER, session: zm.ref.name, paneID: 1 }],
    badge: 2, alert: null, confirmInstall: null, transfers: [], installLog: '~/Library/Logs/ZellijManager/install.log',
    settings: { sidebarHidden: false, sidebarWidth: 260, fontDelta: 0, previewMode: 'automatic', appearance: 'system' },
    tabAgent: 'claude', lastAgent: 'claude', favourites: [], recent: [],
    viewer: { tabs: [], current: null, shown: false, filling: false, width: 560 },
    overlay: null, confirm: null, hints: false,
  };
}

/** The folders New Session and ":new" list, by the parent typed. */
export const demoFolders: Readonly<Record<string, readonly string[]>> = {
  '~/': ['code', 'data', 'notes', 'papers', 'zm-viewer-test', '.config'],
  '~/code/': ['api', 'tessera', 'zellij-manager'],
  '~/data/': ['runs'],
};

/** What Open File finds on the selected terminal's screen, newest first. */
export const demoScreenPaths: readonly ScreenPath[] = [
  { path: '/home/me/code/api/src/routes.ts', display: 'src/routes.ts', line: 42, isDirectory: false },
  { path: '/home/me/code/api/README.md', display: 'README.md', line: null, isDirectory: false },
  { path: '/home/me/code/api/test', display: 'test', line: null, isDirectory: true },
];

export function emptySnapshot(): Snapshot {
  return { ...demoSnapshot(0), hosts: [], selection: null, waiting: [], badge: 0 };
}

/** Three files open in the viewer: two kept, and the preview tab on screen. */
export function demoViewer(): ViewerRow {
  const tab = (id: string, path: string, kind: ViewerRow['tabs'][number]['kind'], preview: boolean, line: number | null = null): ViewerRow['tabs'][number] =>
    ({ id, host: SERVER, path: `/home/me/${path}`, display: `~/${path}`, name: path.slice(path.lastIndexOf('/') + 1), line, kind, preview });
  return {
    tabs: [tab('t1', 'code/api/README.md', 'markdown', false), tab('t2', 'code/api/test', 'directory', false), tab('t3', 'code/api/src/routes.ts', 'code', true, 42)],
    current: 't3', shown: true, filling: false, width: 560,
  };
}
