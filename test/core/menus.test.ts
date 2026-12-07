import { describe, expect, test } from 'vitest';
import type { FileRef, HostRow, Snapshot } from '../../src/core/api';
import * as M from '../../src/core/menus';
import { GPU, MAC, agent, host, ref, session, snapshot, some, world } from './snapshot-fixture';

const items = (s: Snapshot): M.MenuItem[] => M.allItems(M.menuBar(s).flatMap((m) => m.items));
const byID = (s: Snapshot, id: string): M.MenuItem => {
  const it = items(s).find((x) => x.id === id);
  if (it === undefined) throw new Error(`no item ${id}`);
  return it;
};
const titles = (entries: M.MenuEntry[]): string[] => entries.map((e) => (e === 'separator' ? '—' : `${e.title}${e.enabled ? '' : ' (off)'}`));

describe('the menu bar', () => {
  const s = world({ selection: ref(MAC, '~/life-ops') });
  test('ids and keys are each used once', () => {
    const all = items(s);
    expect(new Set(all.map((x) => x.id)).size).toBe(all.length);
    const keys = all.flatMap((x) => (x.accelerator === undefined ? [] : [x.accelerator]));
    expect(new Set(keys).size).toBe(keys.length);
  });
  test('every item does something, or says why it can\'t', () => {
    for (const it of items(s)) {
      const does = it.intent !== undefined || it.main !== undefined || it.role !== undefined || it.submenu !== undefined;
      expect(does || !it.enabled, it.id).toBe(true);
    }
  });
  test('the order of the menus', () => {
    expect(M.menuBar(s).map((m) => m.title)).toEqual(['Tessera', 'File', 'Edit', 'View', 'Session', 'Terminal', 'Host', 'Window', 'Help']);
  });
  test('the terminal\'s moves: shown, caught by main, only for a running session', () => {
    const terminal = some(M.menuBar(s).find((m) => m.id === 'terminal'));
    expect(titles(terminal.items)).toEqual(['Next Tab', 'Previous Tab', 'Tab by Place', 'New Shell Tab', '—', 'Split Right', 'Split Down', 'Focus Pane']);
    expect(byID(s, 'terminal.nextTab')).toMatchObject({ accelerator: 'Shift+Cmd+]', shownOnly: true, enabled: true, intent: { kind: 'terminalMove', move: { kind: 'nextTab' } } });
    expect(byID(s, 'terminal.tab.4')).toMatchObject({ accelerator: 'Ctrl+4', intent: { kind: 'terminalMove', move: { kind: 'tabAt', place: 4 } } });
    expect(byID(s, 'terminal.focus.up')).toMatchObject({ accelerator: 'Ctrl+Cmd+Up', intent: { kind: 'terminalMove', move: { kind: 'focus', direction: 'up' } } });
    expect(M.allItems(terminal.items).every((it) => it.submenu !== undefined || it.shownOnly === true)).toBe(true);
    for (const r of [ref(MAC, '~/zm-viewer-test'), ref(GPU, '~/code/api'), null]) {
      expect(M.allItems(some(M.menuBar(world({ selection: r })).find((m) => m.id === 'terminal')).items).every((it) => !it.enabled)).toBe(true);
    }
    // Nor one that refused the web client: the terminal attached is someone else's.
    const refused = world({ selection: s.selection });
    const row = some(refused.hosts.flatMap((h) => h.sessions).find((x) => s.selection !== null && x.ref.name === s.selection.name && x.ref.host === s.selection.host));
    row.refused = true;
    expect(M.allItems(some(M.menuBar(refused).find((m) => m.id === 'terminal')).items).every((it) => !it.enabled)).toBe(true);
  });
  test('with no hosts, nothing to start or open', () => {
    const empty = snapshot();
    expect(byID(empty, 'file.newSession').enabled).toBe(false);
    expect(byID(empty, 'file.openFile').enabled).toBe(false);
    expect(byID(empty, 'file.addHost').enabled).toBe(true);
    expect(byID(empty, 'session.newTab').enabled).toBe(false);
  });
  test('⌘V and ⌘W are the app\'s own; ⌃⇥ is shown, not registered', () => {
    expect(byID(s, 'edit.paste')).toMatchObject({ accelerator: 'Cmd+V', main: 'paste' });
    expect(byID(s, 'file.closeWindow')).toMatchObject({ accelerator: 'Cmd+W', main: 'closeWindow' });
    expect(byID(s, 'session.last')).toMatchObject({ accelerator: 'Ctrl+Tab', shownOnly: true });
  });
  test('the session keys: ⌥⌘[ ⌥⌘] and ⌘↑ ⌘↓ caught by main, ⌘[ ⌘] the menu\'s', () => {
    expect(byID(s, 'session.back')).toMatchObject({ accelerator: 'Alt+Cmd+[', shownOnly: true, intent: { kind: 'back' } });
    expect(byID(s, 'session.forward')).toMatchObject({ accelerator: 'Alt+Cmd+]', shownOnly: true, intent: { kind: 'forward' } });
    expect(byID(s, 'session.next')).toMatchObject({ accelerator: 'Cmd+Down', shownOnly: true, intent: { kind: 'neighbour', delta: 1 } });
    expect(byID(s, 'session.previous')).toMatchObject({ accelerator: 'Cmd+Up', shownOnly: true, intent: { kind: 'neighbour', delta: -1 } });
    expect(byID(s, 'session.nextAgent')).toMatchObject({ accelerator: 'Cmd+]', enabled: true, intent: { kind: 'agentStep', delta: 1 } });
    expect(byID(s, 'session.previousAgent')).toMatchObject({ accelerator: 'Cmd+[', enabled: true, intent: { kind: 'agentStep', delta: -1 } });
    expect(byID(s, 'session.nextAgent').shownOnly).toBeUndefined();
    // A session with nothing under it, or none chosen.
    for (const r of [ref(MAC, '~/zm-viewer-test'), null]) expect(byID(world({ selection: r }), 'session.nextAgent').enabled).toBe(false);
  });
  test('the sidebar and the viewer say what they will do', () => {
    expect(byID(s, 'view.sidebar').title).toBe('Hide Sidebar');
    expect(byID(world({ settings: { ...s.settings, sidebarHidden: true } }), 'view.sidebar')).toMatchObject({ title: 'Show Sidebar', intent: { kind: 'sidebar', hidden: false } });
    expect(byID(s, 'view.viewer').enabled).toBe(false);
    expect(byID(s, 'view.fill').enabled).toBe(false);
    const open = world({ viewer: { tabs: [{ id: 't', host: MAC, path: '/a', display: '/a', name: 'a', line: null, kind: 'code', preview: true }], current: 't', shown: true, filling: true, width: 560 } });
    expect(byID(open, 'view.viewer').title).toBe('Hide Viewer');
    expect(byID(open, 'view.fill')).toMatchObject({ title: 'Stop Filling the Window', accelerator: 'Shift+Cmd+\\', enabled: true });
  });
  test("the next and previous file in the viewer's folder: caught by main, while a file is shown", () => {
    const tab = { id: 't', host: MAC, path: '/x/a', display: '/x/a', name: 'a', line: null, kind: 'code' as const, preview: true };
    const open = world({ viewer: { tabs: [tab], current: 't', shown: true, filling: false, width: 560 } });
    expect(byID(open, 'view.nextFile')).toMatchObject({ title: 'Next File in Folder', accelerator: 'Alt+Cmd+Right', shownOnly: true, enabled: true, intent: { kind: 'viewerStep', delta: 1 } });
    expect(byID(open, 'view.previousFile')).toMatchObject({ title: 'Previous File in Folder', accelerator: 'Alt+Cmd+Left', shownOnly: true, enabled: true, intent: { kind: 'viewerStep', delta: -1 } });
    // Nothing open, the viewer hidden, a folder on screen.
    const folder = world({ viewer: { ...open.viewer, tabs: [{ ...tab, kind: 'directory' }] } });
    for (const w of [s, world({ viewer: { ...open.viewer, shown: false } }), folder]) {
      expect(byID(w, 'view.nextFile').enabled).toBe(false);
      expect(byID(w, 'view.previousFile').enabled).toBe(false);
    }
  });
  test('font sizes stop at their ends', () => {
    expect(byID(world({ settings: { ...s.settings, fontDelta: 27 } }), 'view.fontBigger').enabled).toBe(false);
    expect(byID(world({ settings: { ...s.settings, fontDelta: -6 } }), 'view.fontSmaller').enabled).toBe(false);
    expect(byID(s, 'view.fontReset').enabled).toBe(false);
  });
  test('hover previews: one checked', () => {
    expect(byID(s, 'view.previews').submenu?.map((e) => e !== 'separator' && e.checked)).toEqual([true, false, false]);
  });
  test('⌘T names the agent it starts', () => {
    // As 0.2: the short title (Agents.title).
    expect(byID(s, 'session.newTab').title).toBe('New Claude Tab');
    expect(byID(world({ tabAgent: null, lastAgent: 'codex' }), 'session.newTab').title).toBe('New Codex Tab');
  });
  test('quit and delete follow the selected session', () => {
    expect([byID(s, 'session.quit').enabled, byID(s, 'session.delete').enabled]).toEqual([true, true]);
    const exited = world({ selection: ref(GPU, '~/code/api') });
    expect([byID(exited, 'session.quit').enabled, byID(exited, 'session.delete').enabled]).toEqual([false, true]);
    const closed = world({ selection: ref(MAC, '~/zm-viewer-test') });
    expect([byID(closed, 'session.quit').enabled, byID(closed, 'session.delete').enabled]).toEqual([false, false]);
    expect(byID(snapshot(), 'session.favourite').enabled).toBe(false);
  });
  test('favourites', () => {
    expect(byID(s, 'session.favourite')).toMatchObject({ title: 'Add to Favourites', intent: { kind: 'favourite', ref: ref(MAC, '~/life-ops'), on: true } });
  });
  test('a conversation: made, the terminal shown again, closed, for the selected session', () => {
    expect(byID(s, 'session.newConversation.codex')).toMatchObject({ enabled: true, intent: { kind: 'newConversation', ref: ref(MAC, '~/life-ops'), agent: 'codex' } });
    expect(byID(snapshot(), 'session.newConversation.codex').enabled).toBe(false);
    // Antigravity's beside it, but not on a host where the launch would find no agy (as This Mac here).
    expect(items(s).some((x) => x.id === 'session.newConversation.agy')).toBe(false);
    // By the launch's own finding alone: what a tab's shell finds (`tools`) is 0.2's, for agent tabs.
    const withAgy = (launches: Record<string, boolean>, tools = world().hosts[0]?.tools ?? {}) =>
      world({ selection: ref(MAC, '~/life-ops'), hosts: world().hosts.map((h) => ({ ...h, launches, tools })) });
    expect(byID(withAgy({ agy: true }), 'session.newConversation.agy'))
      .toMatchObject({ title: 'New Antigravity Conversation', enabled: true, intent: { kind: 'newConversation', ref: ref(MAC, '~/life-ops'), agent: 'agy' } });
    // Not looked for yet: offered, and the tab says so if it isn't there.
    expect(byID(withAgy({}), 'session.newConversation.agy').enabled).toBe(true);
    expect(M.allItems(M.sessionMenu(withAgy({ agy: true }), ref(MAC, '~/life-ops'))).map((e) => e.title)).toContain('New Antigravity Conversation');
    // A tab's shell finding it doesn't offer it, nor its missing there hide it.
    expect(items(withAgy({ agy: false }, { agy: { kind: 'onPath' } })).some((x) => x.id === 'session.newConversation.agy')).toBe(false);
    expect(byID(withAgy({ agy: true }, { agy: { kind: 'missing' } }), 'session.newConversation.agy').enabled).toBe(true);
    // And the launch's finding changes nothing for agent tabs or installs.
    const hostItems = (launches: Record<string, boolean>) => JSON.stringify(world().hosts.slice(0, 1).map((h: HostRow) => M.hostSetupItems({ ...h, launches }, 'host')));
    expect(hostItems({ codex: true, agy: true })).toBe(hostItems({}));
    // With no session selected both are there, dimmed, whatever any host has.
    expect(items(snapshot()).filter((x) => x.id.startsWith('session.newConversation.')).map((x) => [x.id, x.title, x.enabled, x.intent])).toEqual([
      ['session.newConversation.codex', 'New Codex Conversation', false, undefined],
      ['session.newConversation.agy', 'New Antigravity Conversation', false, undefined],
    ]);
    // With the terminal in front, nothing to go back from or close.
    expect([byID(s, 'session.showTerminal').enabled, byID(s, 'session.closeConversation').enabled]).toEqual([false, false]);
    const shown = world({ selection: ref(MAC, '~/life-ops') });
    const mac = some(shown.hosts[0]);
    mac.sessions[0] = { ...some(mac.sessions[0]), shownTab: 2 };
    expect(byID(shown, 'session.showTerminal')).toMatchObject({ enabled: true, intent: { kind: 'showAgentTab', ref: ref(MAC, '~/life-ops'), number: null } });
    expect(byID(shown, 'session.closeConversation')).toMatchObject({
      enabled: true, intent: { kind: 'closeAgentTab', tab: { host: MAC, session: ref(MAC, '~/life-ops').name, number: 2 } },
    });
  });
  test('⌘1…⌘9', () => {
    expect(byID(s, 'session.place.3')).toMatchObject({ accelerator: 'Cmd+3', intent: { kind: 'selectIndex', index: 2 } });
  });
});

describe('the Host menu', () => {
  test('two hosts and nothing selected: it asks for a session', () => {
    expect(titles(M.menuBar(world()).find((m) => m.id === 'host')?.items ?? [])).toEqual([
      'Select a session to choose its host (off)', '—', 'Edit Shell Setup Prompt…', '—', 'Add Host…',
    ]);
  });
  test("the selected session's host", () => {
    const s = world({ selection: ref(GPU, '~/train') });
    expect(titles(M.menuBar(s).find((m) => m.id === 'host')?.items ?? [])).toEqual([
      'New Session on gpu…', 'Reconnect gpu', '—', 'Install Agent', 'Full Access for tessera', 'Copy Shell Setup Prompt',
      'Edit Shell Setup Prompt…', '—', 'Add Host…',
    ]);
    expect(byID(s, 'host.reconnect')).toMatchObject({ accelerator: 'Shift+Cmd+R', intent: { kind: 'reconnect', host: GPU } });
  });
  test('installs', () => {
    const h = host(GPU, 'gpu', [], { zellijProblem: "zellij isn't installed on gpu.", tools: { claude: { kind: 'onPath' }, codex: { kind: 'offPath', path: '/x' } } });
    expect(titles(M.hostSetupItems(h, 'h')).slice(0, 2)).toEqual(['Install zellij 0.46.1…', 'Install Agent']);
    expect(titles(M.hostSetupItems({ ...h, zellijProblem: null, zellijOutdated: true }, 'h'))[0]).toBe('Update zellij to 0.46.1…');
    expect(titles(M.hostSetupItems({ ...h, canInstallZellij: false }, 'h'))[0]).toBe('Install Agent');
    const agents = M.hostSetupItems(h, 'h').find((e): e is M.MenuItem => e !== 'separator' && e.id === 'h.installAgent')?.submenu ?? [];
    expect(titles(agents)).toEqual(['Claude Code (installed) (off)', 'Codex (installed, not on PATH) (off)', 'Install Antigravity…']);
    expect(titles(M.hostSetupItems({ ...h, installing: 'zellij' }, 'h')).slice(0, 2)).toEqual(['Install zellij 0.46.1… (off)', 'Install Agent (off)']);
    expect(titles(M.hostSetupItems({ ...h, state: { kind: 'connecting', step: 'x' } }, 'h'))[1]).toBe('Install Agent (off)');
  });
  test('full access asks before it turns on, not before it turns off', () => {
    const h = host(GPU, 'gpu', []);
    const item = (x: typeof h) => M.allItems(M.hostSetupItems(x, 'h')).find((e) => e.id === 'h.fullAccess');
    expect(item(h)).toMatchObject({ checked: false, intent: { kind: 'askFullAccess', host: GPU } });
    expect(item({ ...h, fullAccess: true })).toMatchObject({ checked: true, intent: { kind: 'setFullAccess', host: GPU, on: false } });
  });
  test("the setup prompt needs the host's home", () => {
    const off = M.allItems(M.hostSetupItems(host(GPU, 'gpu', [], { hasHome: false }), 'h')).find((e) => e.id === 'h.copySetupPrompt');
    expect(off?.enabled).toBe(false);
  });
});

describe('context menus', () => {
  const s = world();
  test('a running session', () => {
    expect(titles(M.sessionMenu(s, ref(MAC, '~/life-ops')))).toEqual([
      'Open', 'New Claude Code Tab', 'New Codex Tab', 'New Antigravity Tab', '—', 'New Codex Conversation', '—', 'Add to Favourites', '—', 'Quit Session', 'Delete Session',
      '—', 'Copy Path',
    ]);
    expect(M.allItems(M.sessionMenu(s, ref(MAC, '~/life-ops'))).find((e) => e.title === 'New Codex Conversation'))
      .toMatchObject({ enabled: true, intent: { kind: 'newConversation', ref: ref(MAC, '~/life-ops'), agent: 'codex' } });
  });
  test('an ended one, a folder, one that is a favourite, one not named after a folder', () => {
    // A conversation needs the host, not zellij: offered for a session that isn't running too.
    expect(titles(M.sessionMenu(s, ref(GPU, '~/code/api')))).toEqual(['Resume', '—', 'New Codex Conversation', '—', 'Add to Favourites', '—', 'Delete Session', '—', 'Copy Path']);
    expect(titles(M.sessionMenu(s, ref(MAC, '~/zm-viewer-test')))).toEqual(['Start', '—', 'New Codex Conversation', '—', 'Add to Favourites', '—', 'Forget Folder', '—', 'Copy Path']);
    const fav = world();
    const mac = some(fav.hosts[0]);
    mac.sessions[0] = { ...some(mac.sessions[0]), favourite: true };
    expect(titles(M.sessionMenu(fav, ref(MAC, '~/life-ops')))).toContain('Remove from Favourites');
    const scratch = snapshot({ hosts: [host(MAC, 'This Mac', [session(MAC, 'scratch')])] });
    expect(titles(M.sessionMenu(scratch, { host: MAC, name: 'scratch' }))).not.toContain('Copy Path');
    expect(M.sessionMenu(s, { host: MAC, name: 'nope' })).toEqual([]);
  });
  test("a conversation needs its host connected", () => {
    const off = world();
    off.hosts[1] = { ...some(off.hosts[1]), state: { kind: 'connecting', step: 'x' } };
    expect(titles(M.sessionMenu(off, ref(GPU, '~/train')))).toContain('New Codex Conversation (off)');
  });
  test("a host's", () => {
    expect(titles(M.hostMenu(s, MAC))).toEqual([
      'New Session…', 'Reconnect', '—', 'Install Agent', 'Full Access for tessera', 'Copy Shell Setup Prompt', 'Edit Shell Setup Prompt…', '—', 'Remove Host…',
    ]);
    expect(M.allItems(M.hostMenu(s, MAC)).find((e) => e.id === 'ctx.host.remove')?.intent).toEqual({ kind: 'askRemoveHost', host: MAC });
  });
  test('an agent: Dismiss for news only', () => {
    const name = ref(MAC, '~/life-ops').name;
    expect(titles(M.agentMenu(s, MAC, name, 2, 'inbox'))).toEqual(['Show Codex']);
    expect(titles(M.agentMenu(s, MAC, name, 1, 'line'))).toEqual(['Show Claude Code']);
    expect(titles(M.agentMenu(s, GPU, ref(GPU, '~/train').name, 7, 'line'))).toEqual(['Show Claude Code', 'Dismiss']);
    expect(M.agentMenu(s, GPU, 'x', 7, 'line')).toEqual([]);
    // An agent tab (pane id -n): its conversation, and closing it.
    const tabbed = world();
    const mac = some(tabbed.hosts[0]);
    mac.sessions[0] = { ...some(mac.sessions[0]), agents: [agent({ paneID: -3, agent: 'codex', label: 'Fix it', state: 'done', tabName: '' })] };
    expect(titles(M.agentMenu(tabbed, MAC, name, -3, 'line'))).toEqual(['Show Codex Conversation', 'Dismiss', '—', 'Close Conversation']);
    expect(M.allItems(M.agentMenu(tabbed, MAC, name, -3, 'line')).find((e) => e.id === 'ctx.agent.close')?.intent)
      .toEqual({ kind: 'closeAgentTab', tab: { host: MAC, session: name, number: 3 } });
  });
  test('the strip\'s +', () => {
    const off = world();
    off.hosts[1] = { ...some(off.hosts[1]), state: { kind: 'failed', message: 'x' } };
    expect(titles(M.addMenu(off))).toEqual(['New Session on This Mac…', 'New Session on gpu… (off)', '—', 'Add Host…']);
  });
  const f = (h: string, path: string, isDirectory = false): FileRef => ({ host: h, path, line: 3, isDirectory, session: 's' });
  test('a path on This Mac: Finder; on an ssh host: Download', () => {
    expect(titles(M.pathMenu(s, f(MAC, '/Users/me/a.md')))).toEqual([
      'Open', 'Open in nvim', 'Open on This Mac', 'Show in Finder', '—', 'Copy “a.md”', 'Copy as Plain Text', 'Copy Path',
    ]);
    expect(titles(M.pathMenu(s, f(GPU, '/home/me/src', true)))).toEqual(['Open', '—', 'Copy “src”', 'Download', 'Copy Path']);
    expect(M.allItems(M.pathMenu(s, f(GPU, '/x/a.md'))).find((e) => e.id === 'ctx.path.edit')?.intent)
      .toEqual({ kind: 'file', action: 'edit', file: f(GPU, '/x/a.md') });
    const noEditor = snapshot({ hosts: [host(GPU, 'gpu', [], { editor: null })] });
    expect(titles(M.pathMenu(noEditor, f(GPU, '/x/a.md')))[1]).toBe('Open in Editor');
  });
  test("the viewer's ⋯ and its tabs", () => {
    const tab = (id: string, path: string, kind: 'code' | 'directory', preview: boolean) => ({ id, host: GPU, path, display: path, name: path, line: null, kind, preview });
    const v = world({ viewer: { tabs: [tab('t1', '/x/a.md', 'code', true), tab('t2', '/x', 'directory', false)], current: 't1', shown: true, filling: false, width: 560 } });
    expect(titles(M.viewerMenu(v, 't1'))).toEqual([
      'Copy “a.md”', 'Copy as Plain Text', 'Download', 'Copy Path', 'Copy Path as ~', '—', 'Open on This Mac', '—', 'Keep Open', 'Close', 'Close All',
    ]);
    expect(titles(M.viewerMenu(v, 't2'))).toEqual(['Copy “x”', 'Download', 'Copy Path', 'Copy Path as ~', '—', 'Close', 'Close All']);
    expect(M.viewerMenu(v, 'nope')).toEqual([]);
    // Copy as Plain Text acts on the tab's own file, on its own host.
    expect(M.allItems(M.viewerMenu(v, 't1')).find((e) => e.id === 'ctx.viewer.copyText')?.intent)
      .toEqual({ kind: 'file', action: 'copyText', file: { host: GPU, path: '/x/a.md', line: null, isDirectory: false, session: null } });
    expect(M.allItems(M.pathMenu(s, f(GPU, '/x/a.md'))).find((e) => e.id === 'ctx.path.copyText')?.intent)
      .toEqual({ kind: 'file', action: 'copyText', file: f(GPU, '/x/a.md') });
  });
  test("the file's name in the viewer's bar: its folder's files, the shown one checked", () => {
    const m = M.folderMenu('t1', ['a.md', 'b.ts', '.env'], 'b.ts');
    expect(titles(m)).toEqual(['a.md', 'b.ts', '.env']);
    expect(M.allItems(m).map((it) => [it.type, it.checked])).toEqual([['checkbox', false], ['checkbox', true], ['checkbox', false]]);
    expect(M.allItems(m)[2]?.intent).toEqual({ kind: 'viewerSibling', id: 't1', name: '.env' });
    // The shown one no longer listed: none is ticked (Electron would tick a radio group's first).
    expect(M.allItems(M.folderMenu('t1', ['a.md', 'b.ts'], 'gone.md')).map((it) => it.checked)).toEqual([false, false]);
    // A name as a menu can show it; the pick keeps the real one.
    const odd = M.allItems(M.folderMenu('t1', ['R&D.md', 'x\ny.md'], 'R&D.md'));
    expect(odd.map((it) => it.title)).toEqual(['R&D.md', 'x\ufffdy.md']);
    expect(odd[1]?.intent).toEqual({ kind: 'viewerSibling', id: 't1', name: 'x\ny.md' });
    // Thousands: those around the shown one, and how many more there are.
    const many = Array.from({ length: 1000 }, (_, i) => `f${String(i)}`);
    const long = M.folderMenu('t1', many, 'f500');
    expect(titles(long).slice(0, 3)).toEqual(['400 more before (off)', '—', 'f400']);
    expect(titles(long).slice(-3)).toEqual(['f599', '—', '400 more after (off)']);
    expect(M.allItems(long).find((it) => it.checked === true)?.title).toBe('f500');
  });
  test("a name as a menu shows it: controls and turning marks as �, a long one cut in its middle, its extension kept", () => {
    expect(M.menuName('notes.md')).toBe('notes.md');
    expect(M.menuName('a\tb\nc\u0000d\u007fe\u0085f')).toBe('a\ufffdb\ufffdc\ufffdd\ufffde\ufffdf');
    // "gpj.exe" turned round to read "exe.jpg".
    expect(M.menuName('photo\u202egpj.exe')).toBe('photo\ufffdgpj.exe');
    expect(M.menuName('a\u2028b\u2066c\u200fd')).toBe('a\ufffdb\ufffdc\ufffdd');
    const long = `${'a'.repeat(50)}-middle-${'z'.repeat(50)}.md`;
    expect(M.menuName(long)).toBe(`${'a'.repeat(30)}…${'z'.repeat(26)}.md`);
    expect(M.menuName(long)).toHaveLength(M.menuNameMost);
    expect(M.menuName('abcdefghij', 5)).toBe('ab…ij');
    // Cut between characters, never inside one.
    expect(M.menuName('👩‍👩‍👧'.repeat(4), 3)).toBe('👩‍👩‍👧…👩‍👩‍👧');
    expect(M.menuName('x'.repeat(M.menuNameMost))).toBe('x'.repeat(M.menuNameMost));
  });
  test("a title as Electron's label: & is doubled, so Chromium's Windows-style marks leave it", () => {
    expect(M.menuLabel('R&D.md')).toBe('R&&D.md');
    expect(M.menuLabel('Copy “a && b”')).toBe('Copy “a &&&& b”');
    expect(M.menuLabel('Open')).toBe('Open');
  });
  test("every file's or folder's name in a menu goes through menuName", () => {
    const name = `R&D\n${'x'.repeat(80)}.md`;
    const shown = M.menuName(name);
    expect(shown).toBe(`R&D\ufffd${'x'.repeat(26)}…${'x'.repeat(26)}.md`);
    expect(titles(M.pathMenu(s, f(MAC, `/Users/me/${name}`)))).toContain(`Copy “${shown}”`);
    const tab = { id: 't1', host: GPU, path: `/x/${name}`, display: `/x/${name}`, name, line: null, kind: 'code' as const, preview: true };
    const v = world({ viewer: { tabs: [tab], current: 't1', shown: true, filling: false, width: 560 } });
    expect(titles(M.viewerMenu(v, 't1'))[0]).toBe(`Copy “${shown}”`);
    expect(titles(M.folderMenu('t1', [name], name))).toEqual([shown]);
  });
  test("the name's menu, listed at last, comes up only over the viewer still showing that tab", () => {
    const tab = { id: 't1', host: GPU, path: '/x/a.md', display: '/x/a.md', name: 'a.md', line: null, kind: 'code' as const, preview: true };
    const v = world({ viewer: { tabs: [tab, { ...tab, id: 't2' }], current: 't1', shown: true, filling: false, width: 560 } });
    expect(M.folderMenuShows(v, 't1')).toBe(true);
    expect(M.folderMenuShows(v, 't2')).toBe(false);
    expect(M.folderMenuShows({ ...v, viewer: { ...v.viewer, shown: false } }, 't1')).toBe(false);
    expect(M.folderMenuShows({ ...v, overlay: { kind: 'palette', seed: '', nonce: 1 } }, 't1')).toBe(false);
    expect(M.folderMenuShows({ ...v, alert: "Couldn't list /x on gpu." }, 't1')).toBe(false);
  });
  test('no separators left at the ends or doubled', () => {
    expect(M.tidy(['separator', some(M.allItems(M.addMenu(s))[0]), 'separator', 'separator', 'separator'])).toHaveLength(1);
  });
  test("a file's name, as 0.2 showed it", () => {
    expect(M.displayName('/x/y/')).toBe('y');
    expect(M.displayName('/')).toBe('Root');
  });
});

describe('a menu a page asks for', () => {
  const s = world();
  test('each kind is the same menu as its own function gives', () => {
    const r = ref(MAC, '~/life-ops');
    expect(M.contextMenu(s, { kind: 'session', ref: r })).toEqual(M.sessionMenu(s, r));
    expect(M.contextMenu(s, { kind: 'host', host: MAC })).toEqual(M.hostMenu(s, MAC));
    expect(M.contextMenu(s, { kind: 'agent', host: MAC, session: r.name, paneID: 2, where: 'inbox' })).toEqual(M.agentMenu(s, MAC, r.name, 2, 'inbox'));
    expect(M.contextMenu(s, { kind: 'add' })).toEqual(M.addMenu(s));
    expect(M.contextMenu(s, { kind: 'agentTab', ref: r })).toEqual(M.agentTabMenu(s, r));
    expect(titles(M.agentTabMenu(s, r))).toEqual(['New Claude Code Tab', 'New Codex Tab', 'New Antigravity Tab', '—', 'New Codex Conversation']);
  });
  test("a session that isn't running has no + menu", () => {
    expect(M.contextMenu(s, { kind: 'agentTab', ref: ref(GPU, '~/code/api') })).toEqual([]);
    expect(M.contextMenu(s, { kind: 'viewer', tab: 'nope' })).toEqual([]);
  });
});
