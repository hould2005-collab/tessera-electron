// The menu bar and the context menus as data, worked out from a snapshot: 0.2's App.swift
// commands, the sidebar's menus, HostSetupItems, PathMenu and the viewer's ⋯. Main only turns
// these into Electron menus; a click dispatches the item's intent or does its main action.
// Each item has an id, so tests and Playwright find it.

import { conversationOffered } from './agent-launch';
import { agentTitle, launchable } from './agents';
import { isTabPane, tabNumberOf } from './agent-tabs';
import { agentTitles, conversationAgents, type AgentKind } from './conversation';
import type { AgentRow, FileAction, FileRef, HostRow, Intent, SessionRow, Snapshot } from './api';
import type { ContextMenu } from './app-page';
import { isReady } from './connection';
import { openInTitle } from './editor-tab';
import { agents as installable, zellijVersion } from './host-setup';
import { lastPathComponent, standardizingPath } from './ns-path';
import { overlayShown } from './overlays';
import { appearanceTitles, appearances } from './appearance';
import { previewModeTitles, previewModes } from './path-preview';
import { sessionAgents } from './sidebar';
import { fontDeltas, menuHost, type SessionRef } from './store-rules';
import type { PaneDirection, TerminalMove } from './terminal-moves';
import { graphemes } from './text';
import { fileShown, menuNames, texts as folderTexts } from './viewer-folder';

/** What main does itself, not through the store. */
export type MainAction = 'about' | 'paste' | 'pasteIntoFolder' | 'pasteAsPaths' | 'closeWindow';

/** Electron's own items (`MenuItem.role`). */
export type Role =
  | 'hide' | 'hideOthers' | 'unhide' | 'quit' | 'services'
  | 'undo' | 'redo' | 'cut' | 'copy' | 'selectAll'
  | 'minimize' | 'zoom' | 'front' | 'togglefullscreen';

export interface MenuItem {
  id: string;
  title: string;
  /** Electron's form: "Cmd+Shift+T". */
  accelerator?: string;
  /** Shown in the menu but caught before it (⌃⇥, in `keys`), so not registered. */
  shownOnly?: boolean;
  enabled: boolean;
  type?: 'checkbox' | 'radio';
  checked?: boolean;
  intent?: Intent;
  main?: MainAction;
  role?: Role;
  submenu?: MenuEntry[];
}

export type MenuEntry = MenuItem | 'separator';

export interface TopMenu { id: string; title: string; items: MenuEntry[] }

const item = (id: string, title: string, o: Partial<MenuItem> = {}): MenuItem => ({ id, title, enabled: true, ...o });
const role = (id: string, r: Role, title: string, accelerator?: string): MenuItem =>
  ({ id, title, enabled: true, role: r, ...(accelerator === undefined ? {} : { accelerator }) });

/** Every item of a menu, submenus included, in order. */
export function allItems(entries: readonly MenuEntry[]): MenuItem[] {
  return entries.flatMap((e) => (e === 'separator' ? [] : [e, ...allItems(e.submenu ?? [])]));
}

/** No separators at either end or two in a row (items left out leave them behind). */
export function tidy(entries: readonly MenuEntry[]): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (const e of entries) {
    if (e === 'separator' && (out.length === 0 || out[out.length - 1] === 'separator')) continue;
    out.push(e);
  }
  while (out[out.length - 1] === 'separator') out.pop();
  return out;
}

/** The longest name a menu shows whole: a longer one loses its middle. */
export const menuNameMost = 60;

// Controls, and the marks that turn text round or hide (a name can make "gpj.exe" read "exe.jpg").
// eslint-disable-next-line no-control-regex -- finding these is the point.
const unshown = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/gu;

/**
 * A file's or folder's name as a menu shows it: a control character (a line break, a tab, a
 * mark that turns text round) as �, and a long name cut in its middle, so its start and its
 * extension stay. What the item does keeps the real name.
 */
export function menuName(name: string, most = menuNameMost): string {
  const shown = name.replace(unshown, '\ufffd');
  const g = graphemes(shown);
  if (g.length <= most) return shown;
  const head = Math.ceil((most - 1) / 2);
  return `${g.slice(0, head).join('')}…${g.slice(g.length - (most - 1 - head)).join('')}`;
}

/**
 * A title as Electron's label (`src/main/menu.ts`, every item): Chromium reads "&" as Windows'
 * mark for an item's key, on macOS too, and drops it, so "R&D.md" would show "RD.md". "&&" is
 * one "&".
 */
export const menuLabel = (title: string): string => title.replaceAll('&', '&&');

/** 0.2's MacFiles.displayName: the file's name, "Root" for "/". */
export function displayName(path: string): string {
  const n = lastPathComponent(standardizingPath(path));
  return n === '' || n === '/' ? 'Root' : n;
}

const hostOf = (s: Snapshot, id: string): HostRow | undefined => s.hosts.find((h) => h.id === id);
const rowOf = (s: Snapshot, ref: SessionRef): SessionRow | undefined => hostOf(s, ref.host)?.sessions.find((r) => r.ref.name === ref.name);

// MARK: Pieces shared by several menus

export function newAgentTabItems(ref: SessionRef, prefix: string): MenuItem[] {
  return launchable.map((a) => item(`${prefix}.newTab.${a.command}`, `New ${a.title} Tab`, { intent: { kind: 'newAgentTab', ref, command: a.command } }));
}

/**
 * A conversation the app draws, beside the session's terminal (M5): it needs the host, not zellij.
 * Codex's is always offered, as it was before Antigravity's; Antigravity's not on a host where
 * the last check said the launch would find no agy (`conversationOffered`), where it could
 * only fail (`:chat agy` and `tessera new --agent agy` still try).
 */
export function newConversationItems(s: Snapshot, ref: SessionRef | null, prefix: string): MenuItem[] {
  const title = (agent: AgentKind): string => `New ${agentTitles[agent]} Conversation`;
  // With no session selected, each is there, dimmed: what the menu has doesn't change with the selection.
  if (ref === null) return conversationAgents.map((agent) => item(`${prefix}.newConversation.${agent}`, title(agent), { enabled: false }));
  const h = hostOf(s, ref.host);
  const enabled = h !== undefined && isReady(h.state);
  const one = (agent: AgentKind): MenuItem =>
    item(`${prefix}.newConversation.${agent}`, title(agent), { enabled, intent: { kind: 'newConversation', ref, agent } });
  return conversationAgents.filter((a) => a === 'codex' || conversationOffered(a, h?.launches)).map(one);
}

/** Install zellij / Install Agent / Full Access / the setup prompt: the host's ⋯ menu and the Host menu. */
export function hostSetupItems(h: HostRow, prefix: string): MenuEntry[] {
  const out: MenuEntry[] = [];
  if (h.canInstallZellij && (h.zellijProblem !== null || h.zellijOutdated)) {
    out.push(item(`${prefix}.installZellij`, h.zellijProblem !== null ? `Install zellij ${zellijVersion}…` : `Update zellij to ${zellijVersion}…`,
      { enabled: h.installing === null, intent: { kind: 'askInstall', host: h.id, agent: null } }));
  }
  out.push(item(`${prefix}.installAgent`, 'Install Agent', {
    enabled: isReady(h.state) && h.installing === null,
    submenu: installable.map((a) => {
      const t = h.tools[a.command];
      const id = `${prefix}.installAgent.${a.command}`;
      if (t?.kind === 'onPath') return item(id, `${a.title} (installed)`, { enabled: false });
      if (t?.kind === 'offPath') return item(id, `${a.title} (installed, not on PATH)`, { enabled: false });
      return item(id, `Install ${a.title}…`, { intent: { kind: 'askInstall', host: h.id, agent: a.command } });
    }),
  }));
  out.push(item(`${prefix}.fullAccess`, 'Full Access for tessera', {
    // Turning it on asks first: a program on that host could then reach every other.
    type: 'checkbox', checked: h.fullAccess,
    intent: h.fullAccess ? { kind: 'setFullAccess', host: h.id, on: false } : { kind: 'askFullAccess', host: h.id },
  }));
  out.push(item(`${prefix}.copySetupPrompt`, 'Copy Shell Setup Prompt', { enabled: h.hasHome, intent: { kind: 'copySetupPrompt', host: h.id } }));
  out.push(item(`${prefix}.editSetupPrompt`, 'Edit Shell Setup Prompt…', { intent: { kind: 'editSetupPrompt' } }));
  return out;
}

const favouriteItem = (ref: SessionRef, on: boolean, prefix: string): MenuItem =>
  item(`${prefix}.favourite`, on ? 'Remove from Favourites' : 'Add to Favourites', { intent: { kind: 'favourite', ref, on: !on } });

// MARK: The menu bar

export function menuBar(s: Snapshot): TopMenu[] {
  const sel = s.selection === null ? undefined : rowOf(s, s.selection);
  const agentLines = sel === undefined ? 0 : sessionAgents(sel).length;
  const status = sel?.item.status ?? null;
  const v = s.viewer;
  const mh = menuHost(s.hosts, s.selection?.host ?? null);
  const tabTitle = agentTitle(s.tabAgent ?? s.lastAgent);
  const noSelection = s.selection === null;
  const shownTab = sel?.shownTab ?? null;
  const file = fileShown(v);
  return [
    { id: 'app', title: 'Tessera', items: [
      item('app.about', 'About Tessera', { main: 'about' }),
      'separator',
      { ...role('app.services', 'services', 'Services'), submenu: [] },
      'separator',
      role('app.hide', 'hide', 'Hide Tessera', 'Cmd+H'),
      role('app.hideOthers', 'hideOthers', 'Hide Others', 'Alt+Cmd+H'),
      role('app.unhide', 'unhide', 'Show All'),
      'separator',
      role('app.quit', 'quit', 'Quit Tessera', 'Cmd+Q'),
    ] },
    { id: 'file', title: 'File', items: [
      item('file.newSession', 'New Session…', { accelerator: 'Cmd+N', enabled: s.hosts.length > 0, intent: { kind: 'sheet', sheet: 'newSession', host: null } }),
      item('file.addHost', 'Add Host…', { accelerator: 'Shift+Cmd+N', intent: { kind: 'sheet', sheet: 'addHost' } }),
      'separator',
      item('file.openFile', 'Open File…', { accelerator: 'Cmd+O', enabled: s.hosts.length > 0, intent: { kind: 'sheet', sheet: 'openFile' } }),
      'separator',
      // Hides the window: its terminals stay live, and the Dock shows it again.
      item('file.closeWindow', 'Close Window', { accelerator: 'Cmd+W', main: 'closeWindow' }),
    ] },
    { id: 'edit', title: 'Edit', items: [
      role('edit.undo', 'undo', 'Undo', 'Cmd+Z'),
      role('edit.redo', 'redo', 'Redo', 'Shift+Cmd+Z'),
      'separator',
      role('edit.cut', 'cut', 'Cut', 'Cmd+X'),
      role('edit.copy', 'copy', 'Copy', 'Cmd+C'),
      // Files or a picture go into the terminal's folder; text is pasted as usual.
      item('edit.paste', 'Paste', { accelerator: 'Cmd+V', main: 'paste' }),
      item('edit.pasteIntoFolder', 'Paste into Current Folder', { accelerator: 'Alt+Cmd+V', main: 'pasteIntoFolder' }),
      item('edit.pasteAsPaths', 'Paste as Paths', { accelerator: 'Alt+Shift+Cmd+V', main: 'pasteAsPaths' }),
      role('edit.selectAll', 'selectAll', 'Select All', 'Cmd+A'),
    ] },
    { id: 'view', title: 'View', items: [
      item('view.sidebar', s.settings.sidebarHidden ? 'Show Sidebar' : 'Hide Sidebar',
        { accelerator: 'Ctrl+Cmd+S', intent: { kind: 'sidebar', hidden: !s.settings.sidebarHidden } }),
      item('view.viewer', v.shown ? 'Hide Viewer' : 'Show Viewer', { accelerator: 'Cmd+\\', enabled: v.tabs.length > 0, intent: { kind: 'viewer', action: 'toggle' } }),
      item('view.fill', v.filling ? 'Stop Filling the Window' : 'Viewer Fills the Window',
        { accelerator: 'Shift+Cmd+\\', enabled: v.tabs.length > 0, intent: { kind: 'viewer', action: 'fill' } }),
      // Caught before the menu (`appKey`), but not from a conversation or the overlay: there a key
      // the page leaves may still reach the item on macOS, where `shownOnly` doesn't keep it.
      item('view.nextFile', 'Next File in Folder', { accelerator: 'Alt+Cmd+Right', shownOnly: true, enabled: file, intent: { kind: 'viewerStep', delta: 1 } }),
      item('view.previousFile', 'Previous File in Folder', { accelerator: 'Alt+Cmd+Left', shownOnly: true, enabled: file, intent: { kind: 'viewerStep', delta: -1 } }),
      'separator',
      // ⌘= works too (`keys`), as in Terminal and browsers.
      item('view.fontBigger', 'Increase Font Size', { accelerator: 'Cmd+Plus', enabled: s.settings.fontDelta < fontDeltas.max, intent: { kind: 'fontStep', by: 1 } }),
      item('view.fontSmaller', 'Decrease Font Size', { accelerator: 'Cmd+-', enabled: s.settings.fontDelta > fontDeltas.min, intent: { kind: 'fontStep', by: -1 } }),
      item('view.fontReset', 'Reset Font Size', { accelerator: 'Cmd+0', enabled: s.settings.fontDelta !== 0, intent: { kind: 'fontReset' } }),
      'separator',
      item('view.previews', 'Hover Previews', { submenu: previewModes.map((m) => item(`view.previews.${m}`, previewModeTitles[m],
        { type: 'radio', checked: s.settings.previewMode === m, intent: { kind: 'previewMode', mode: m } })) }),
      item('view.appearance', 'Appearance', { submenu: appearances.map((a) => item(`view.appearance.${a}`, appearanceTitles[a],
        { type: 'radio', checked: s.settings.appearance === a, intent: { kind: 'appearance', value: a } })) }),
      'separator',
      role('view.fullScreen', 'togglefullscreen', 'Enter Full Screen', 'Ctrl+Cmd+F'),
    ] },
    { id: 'session', title: 'Session', items: [
      // Keys you can press without looking come first; see palette.ts.
      item('session.goTo', 'Go to…', { accelerator: 'Cmd+K', intent: { kind: 'palette', seed: '' } }),
      item('session.runCommand', 'Run Command…', { accelerator: 'Shift+Cmd+P', intent: { kind: 'palette', seed: ':' } }),
      'separator',
      // ⌃⇥, ⌥⌘[ ⌥⌘] and ⌘↑ ⌘↓ are caught before the page sees them (`appKey`), the brackets by
      // their place; shown here to be found.
      item('session.last', 'Last Session', { accelerator: 'Ctrl+Tab', shownOnly: true, intent: { kind: 'lastSession' } }),
      item('session.back', 'Back', { accelerator: 'Alt+Cmd+[', shownOnly: true, intent: { kind: 'back' } }),
      item('session.forward', 'Forward', { accelerator: 'Alt+Cmd+]', shownOnly: true, intent: { kind: 'forward' } }),
      'separator',
      item('session.nextWaiting', 'Next Agent Waiting on You', { accelerator: 'Cmd+J', enabled: s.waiting.length > 0, intent: { kind: 'nextWaiting' } }),
      item('session.markAllSeen', 'Clear Finished Agents', { accelerator: 'Alt+Cmd+J', intent: { kind: 'markAllSeen' } }),
      item('session.nextAgent', 'Next Agent in Session', { accelerator: 'Cmd+]', enabled: agentLines > 0, intent: { kind: 'agentStep', delta: 1 } }),
      item('session.previousAgent', 'Previous Agent in Session', { accelerator: 'Cmd+[', enabled: agentLines > 0, intent: { kind: 'agentStep', delta: -1 } }),
      item('session.newTab', `New ${tabTitle} Tab`, { accelerator: 'Cmd+T', enabled: !noSelection, intent: { kind: 'newTabWithLastAgent' } }),
      item('session.newAgentTab', 'New Agent Tab…', { accelerator: 'Shift+Cmd+T', enabled: !noSelection, intent: { kind: 'palette', seed: ':agent ' } }),
      item('session.newAgentTabMenu', 'New Agent Tab', { enabled: !noSelection, submenu: s.selection === null ? [] : newAgentTabItems(s.selection, 'session') }),
      ...newConversationItems(s, s.selection, 'session'),
      item('session.showTerminal', 'Show Terminal', { enabled: shownTab !== null, ...(s.selection === null ? {} : { intent: { kind: 'showAgentTab', ref: s.selection, number: null } }) }),
      item('session.closeConversation', 'Close Conversation', {
        enabled: shownTab !== null,
        ...(s.selection === null || shownTab === null ? {} : { intent: { kind: 'closeAgentTab', tab: { host: s.selection.host, session: s.selection.name, number: shownTab } } }),
      }),
      'separator',
      item('session.next', 'Next Session in Sidebar', { accelerator: 'Cmd+Down', shownOnly: true, intent: { kind: 'neighbour', delta: 1 } }),
      item('session.previous', 'Previous Session in Sidebar', { accelerator: 'Cmd+Up', shownOnly: true, intent: { kind: 'neighbour', delta: -1 } }),
      item('session.byPlace', 'Session by Place', { submenu: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) =>
        item(`session.place.${String(i)}`, `Session ${String(i)}`, { accelerator: `Cmd+${String(i)}`, intent: { kind: 'selectIndex', index: i - 1 } })) }),
      'separator',
      s.selection !== null && sel !== undefined ? favouriteItem(s.selection, sel.favourite, 'session')
        : item('session.favourite', 'Add to Favourites', { enabled: false }),
      'separator',
      item('session.quit', 'Quit Session', { enabled: status === 'running', ...(s.selection === null ? {} : { intent: { kind: 'quit', ref: s.selection } }) }),
      item('session.delete', 'Delete Session', { enabled: status !== null && status !== 'closed', ...(s.selection === null ? {} : { intent: { kind: 'delete', ref: s.selection } }) }),
    ] },
    { id: 'terminal', title: 'Terminal', items: terminalItems(status === 'running' && sel?.refused !== true) },
    // Acts on the selected session's host (or the only host).
    { id: 'host', title: 'Host', items: tidy([
      ...(mh === null ? [
        item('host.none', 'Select a session to choose its host', { enabled: false }),
        'separator' as const,
        item('host.editSetupPrompt', 'Edit Shell Setup Prompt…', { intent: { kind: 'editSetupPrompt' } }),
      ] : [
        item('host.newSession', `New Session on ${mh.name}…`, { enabled: isReady(mh.state), intent: { kind: 'sheet', sheet: 'newSession', host: mh.id } }),
        item('host.reconnect', `Reconnect ${mh.name}`, { accelerator: 'Shift+Cmd+R', intent: { kind: 'reconnect', host: mh.id } }),
        'separator' as const,
        ...hostSetupItems(mh, 'host'),
      ]),
      'separator',
      item('host.addHost', 'Add Host…', { intent: { kind: 'sheet', sheet: 'addHost' } }),
    ]) },
    { id: 'window', title: 'Window', items: [
      role('window.minimize', 'minimize', 'Minimize', 'Cmd+M'),
      role('window.zoom', 'zoom', 'Zoom'),
      'separator',
      role('window.front', 'front', 'Bring All to Front'),
    ] },
    { id: 'help', title: 'Help', items: [
      item('help.shortcuts', 'Keyboard Shortcuts', { accelerator: 'Cmd+/', intent: { kind: 'palette', seed: '?' } }),
    ] },
  ];
}

/**
 * The terminal's own moves (M7): its tabs and panes on ⌘ keys, and ⌃1–9. Main catches the keys by
 * their place on the keyboard (`terminalMoveKey`), so the menu only shows them.
 */
function terminalItems(running: boolean): MenuEntry[] {
  const move = (id: string, title: string, accelerator: string, m: TerminalMove): MenuItem =>
    item(`terminal.${id}`, title, { accelerator, shownOnly: true, enabled: running, intent: { kind: 'terminalMove', move: m } });
  const arrows: [PaneDirection, string, string][] = [['left', 'Left', 'Left'], ['right', 'Right', 'Right'], ['up', 'Up', 'Up'], ['down', 'Down', 'Down']];
  return [
    move('nextTab', 'Next Tab', 'Shift+Cmd+]', { kind: 'nextTab' }),
    move('previousTab', 'Previous Tab', 'Shift+Cmd+[', { kind: 'previousTab' }),
    item('terminal.tabByPlace', 'Tab by Place', { enabled: running, submenu: [1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) =>
      move(`tab.${String(i)}`, `Tab ${String(i)}`, `Ctrl+${String(i)}`, { kind: 'tabAt', place: i })) }),
    move('newTab', 'New Shell Tab', 'Alt+Cmd+T', { kind: 'newTab' }),
    'separator',
    move('splitRight', 'Split Right', 'Cmd+D', { kind: 'split', direction: 'right' }),
    move('splitDown', 'Split Down', 'Shift+Cmd+D', { kind: 'split', direction: 'down' }),
    item('terminal.focus', 'Focus Pane', { enabled: running, submenu: arrows.map(([d, title, key]) =>
      move(`focus.${d}`, title, `Ctrl+Cmd+${key}`, { kind: 'focus', direction: d })) }),
  ];
}

// MARK: Context menus

/** A session row's menu. */
export function sessionMenu(s: Snapshot, ref: SessionRef): MenuEntry[] {
  const row = rowOf(s, ref);
  if (row === undefined) return [];
  const p = 'ctx.session';
  const out: MenuEntry[] = [];
  switch (row.item.status) {
    case 'running':
      out.push(item(`${p}.open`, 'Open', { intent: { kind: 'open', ref } }), ...newAgentTabItems(ref, p));
      break;
    case 'exited':
      out.push(item(`${p}.resume`, 'Resume', { intent: { kind: 'start', ref } }));
      break;
    case 'closed':
      out.push(item(`${p}.start`, 'Start', { intent: { kind: 'start', ref } }));
      break;
  }
  out.push('separator', ...newConversationItems(s, ref, p));
  out.push('separator', favouriteItem(ref, row.favourite, p), 'separator');
  if (row.item.status !== 'closed') {
    if (row.item.status === 'running') out.push(item(`${p}.quit`, 'Quit Session', { intent: { kind: 'quit', ref } }));
    out.push(item(`${p}.delete`, 'Delete Session', { intent: { kind: 'delete', ref } }));
  } else if (row.item.displayPath !== null) {
    out.push(item(`${p}.forget`, 'Forget Folder', { intent: { kind: 'forget', host: ref.host, path: row.item.displayPath } }));
  }
  if (row.item.displayPath !== null) out.push('separator', item(`${p}.copyPath`, 'Copy Path', { intent: { kind: 'copySessionPath', ref } }));
  return tidy(out);
}

/** A host header's menu (and its ⋯ button). */
export function hostMenu(s: Snapshot, host: string): MenuEntry[] {
  const h = hostOf(s, host);
  if (h === undefined) return [];
  const p = 'ctx.host';
  return tidy([
    item(`${p}.newSession`, 'New Session…', { enabled: isReady(h.state), intent: { kind: 'sheet', sheet: 'newSession', host } }),
    item(`${p}.reconnect`, 'Reconnect', { intent: { kind: 'reconnect', host } }),
    'separator',
    ...hostSetupItems(h, p),
    'separator',
    item(`${p}.remove`, 'Remove Host…', { intent: { kind: 'askRemoveHost', host } }),
  ]);
}

/** An agent's menu: in Waiting on you, or a line of the selected session. */
export function agentMenu(s: Snapshot, host: string, session: string, paneID: number, where: 'inbox' | 'line'): MenuEntry[] {
  const a: AgentRow | undefined = rowOf(s, { host, name: session })?.agents.find((x) => x.paneID === paneID);
  if (a === undefined) return [];
  const p = `ctx.agent`;
  const dismiss = where === 'inbox' ? a.state !== 'needsYou' : a.state === 'done' || a.state === 'failed';
  const tab = isTabPane(paneID);
  return tidy([
    item(`${p}.show`, tab ? `Show ${a.title} Conversation` : `Show ${a.title}`, { intent: { kind: 'focusAgent', host, session, paneID } }),
    ...(dismiss ? [item(`${p}.dismiss`, 'Dismiss', { intent: { kind: 'markSeen', host, session, paneID } })] : []),
    // The thread stays in the agent's own history: closing only forgets it here.
    ...(tab ? ['separator' as const, item(`${p}.close`, 'Close Conversation', { intent: { kind: 'closeAgentTab', tab: { host, session, number: tabNumberOf(paneID) } } })] : []),
  ]);
}

/** The strip's + menu. */
export function addMenu(s: Snapshot): MenuEntry[] {
  return tidy([
    ...s.hosts.map((h) => item(`ctx.add.newSession.${h.id}`, `New Session on ${h.name}…`, { enabled: isReady(h.state), intent: { kind: 'sheet', sheet: 'newSession', host: h.id } })),
    'separator',
    item('ctx.add.addHost', 'Add Host…', { intent: { kind: 'sheet', sheet: 'addHost' } }),
  ]);
}

/** A session's + button: a new agent tab, or a conversation. */
export const agentTabMenu = (s: Snapshot, ref: SessionRef): MenuEntry[] =>
  [...newAgentTabItems(ref, 'ctx.agentTab'), 'separator', ...newConversationItems(s, ref, 'ctx.agentTab')];

const file = (action: FileAction, f: FileRef): Intent => ({ kind: 'file', action, file: f });

/**
 * A path's menu: right-click on a path in a terminal, or on a row of a folder in the viewer.
 * `host` is the terminal's (or the document's) own host, never one a page names.
 */
export function pathMenu(s: Snapshot, f: FileRef): MenuEntry[] {
  const h = hostOf(s, f.host);
  if (h === undefined) return [];
  const p = 'ctx.path';
  const local = h.kind === 'local';
  return tidy([
    item(`${p}.open`, 'Open', { intent: file('view', f) }),
    ...(f.isDirectory ? [] : [
      item(`${p}.edit`, openInTitle(h.editor), { intent: file('edit', f) }),
      item(`${p}.openOnMac`, 'Open on This Mac', { intent: file('openOnMac', f) }),
    ]),
    ...(local ? [item(`${p}.reveal`, 'Show in Finder', { intent: file('reveal', f) })] : []),
    'separator',
    item(`${p}.copyItem`, `Copy “${menuName(displayName(f.path))}”`, { intent: file('copyItem', f) }),
    ...(f.isDirectory ? [] : [item(`${p}.copyText`, 'Copy as Plain Text', { intent: file('copyText', f) })]),
    ...(local ? [] : [item(`${p}.download`, 'Download', { intent: file('download', f) })]),
    item(`${p}.copyPath`, 'Copy Path', { intent: file('copyPath', f) }),
  ]);
}

/** The viewer's ⋯ menu, for the tab on screen. */
export function viewerMenu(s: Snapshot, tabID: string): MenuEntry[] {
  const t = s.viewer.tabs.find((x) => x.id === tabID);
  const h = t === undefined ? undefined : hostOf(s, t.host);
  if (t === undefined || h === undefined) return [];
  const p = 'ctx.viewer';
  const dir = t.kind === 'directory';
  const local = h.kind === 'local';
  const f: FileRef = { host: t.host, path: t.path, line: t.line, isDirectory: dir, session: null };
  return tidy([
    item(`${p}.copyItem`, `Copy “${menuName(displayName(t.path))}”`, { intent: file('copyItem', f) }),
    ...(dir ? [] : [item(`${p}.copyText`, 'Copy as Plain Text', { intent: file('copyText', f) })]),
    ...(local ? [] : [item(`${p}.download`, 'Download', { intent: file('download', f) })]),
    item(`${p}.copyPath`, 'Copy Path', { intent: file('copyPath', f) }),
    item(`${p}.copyPathWithTilde`, 'Copy Path as ~', { intent: file('copyPathWithTilde', f) }),
    'separator',
    ...(dir ? [] : [item(`${p}.openOnMac`, 'Open on This Mac', { intent: file('openOnMac', f) })]),
    ...(local ? [item(`${p}.reveal`, 'Show in Finder', { intent: file('reveal', f) })] : []),
    'separator',
    ...viewerTabMenu(s, tabID),
  ]);
}

/**
 * The menu on the file's name in the viewer's bar: the files of its folder (`names`, in the
 * viewer's order), the shown one (`name`) checked. A long folder gives those around it.
 * Checkboxes, not radio items: Electron ticks a group's first radio item when none is checked,
 * as when the shown file is no longer listed.
 */
export function folderMenu(tabID: string, names: readonly string[], name: string): MenuEntry[] {
  const p = 'ctx.folder';
  const m = menuNames(names, name);
  return tidy([
    ...(m.before > 0 ? [item(`${p}.before`, folderTexts.moreBefore(m.before), { enabled: false }), 'separator' as const] : []),
    ...m.names.map((n) => item(`${p}.file.${n}`, menuName(n), { type: 'checkbox', checked: n === name, intent: { kind: 'viewerSibling', id: tabID, name: n } })),
    ...(m.after > 0 ? ['separator' as const, item(`${p}.after`, folderTexts.moreAfter(m.after), { enabled: false })] : []),
  ]);
}

/**
 * The name's menu comes up once its folder is listed, which can take a while over ssh: only if
 * the viewer still shows that tab, with nothing over it.
 */
export const folderMenuShows = (s: Snapshot, tabID: string): boolean => s.viewer.shown && s.viewer.current === tabID && !overlayShown(s);

/** A viewer tab's own menu (right-click on it). */
export function viewerTabMenu(s: Snapshot, tabID: string): MenuEntry[] {
  const t = s.viewer.tabs.find((x) => x.id === tabID);
  if (t === undefined) return [];
  const p = 'ctx.viewerTab';
  return [
    ...(t.preview ? [item(`${p}.keep`, 'Keep Open', { intent: { kind: 'viewerTab', id: tabID, action: 'keep' } })] : []),
    item(`${p}.close`, 'Close', { intent: { kind: 'viewerTab', id: tabID, action: 'close' } }),
    item(`${p}.closeAll`, 'Close All', { intent: { kind: 'viewer', action: 'closeAll' } }),
  ];
}

/** The menu a page asked for. */
export function contextMenu(s: Snapshot, m: ContextMenu): MenuEntry[] {
  switch (m.kind) {
    case 'session': return sessionMenu(s, m.ref);
    case 'host': return hostMenu(s, m.host);
    case 'agent': return agentMenu(s, m.host, m.session, m.paneID, m.where);
    case 'add': return addMenu(s);
    case 'agentTab': return rowOf(s, m.ref)?.item.status === 'running' ? agentTabMenu(s, m.ref) : [];
    case 'viewer': return viewerMenu(s, m.tab);
    case 'viewerTab': return viewerTabMenu(s, m.tab);
  }
}
