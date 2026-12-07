// The palette (⌘K), 0.2's Palette.swift without its views. It goes to any session, folder or
// agent by a few letters of its name. After ":" it runs commands, vim style: any unique start
// of a name will do (":q", ":cl"), Tab completes, and commands that destroy something answer
// only to their full name. "?" lists the keyboard shortcuts.
//
// The commands here are data; the store runs them (`run` queries) and the overlay shows them.

import { launchable } from './agents';
import type { AgentRow, HostRow, Intent, SessionRow, Snapshot } from './api';
import { conversationAgent } from './cli';
import { isReady } from './connection';
import { agentTitles, conversationAgents, type AgentKind } from './conversation';
import * as F from './folder-completion';
import { fuzzyScore, fuzzyTerms, parsePaletteInput, resolveCommandName, type PaletteInput } from './navigation';
import { appearances } from './appearance';
import { previewModes } from './path-preview';
import { displayPathForName } from './session-name';
import { leaf, sessionAgents, sidebarRefs, title } from './sidebar';
import { hostAndPath, menuHost, refKey, sameRef, type SessionItem, type SessionRef } from './store-rules';
import type { PaneDirection, TerminalMove } from './terminal-moves';
import { count, lowercased, trimWhitespace } from './text';
import { fileShown, texts as folderTexts } from './viewer-folder';

export type PaletteArgument =
  | { kind: 'none' }
  /** A folder on a host: "~/code/x", or "server:~/code/x". */
  | { kind: 'folder' }
  /** A file, relative to the session's folder. */
  | { kind: 'file' }
  /** `named`: another word for one of the values (an agent's title for its command), or null. */
  | { kind: 'choice'; values: readonly string[]; named?: (typed: string) => string | null };

export interface PaletteCommand {
  name: string;
  aliases: readonly string[];
  summary: string;
  keys: string | null;
  argument: PaletteArgument;
  /** Destroys something: only the full name runs it. */
  exact: boolean;
}

const none: PaletteArgument = { kind: 'none' };
const cmd = (name: string, summary: string, o: Partial<PaletteCommand> = {}): PaletteCommand =>
  ({ name, aliases: [], summary, keys: null, argument: none, exact: false, ...o });

export const names = (c: PaletteCommand): string[] => [c.name, ...c.aliases];

/** `:codex-chat` and the like: a conversation with that agent, as the menus' New Codex Conversation. */
const chatCommand = (a: AgentKind): string => `${a}-chat`;
const tabPlaces = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;
const directions: readonly PaneDirection[] = ['left', 'right', 'up', 'down'];
/** What `:install` installs: zellij, or an agent by its command or its name. */
const installs = ['zellij', ...launchable.map((a) => a.command)];
const installNamed = (typed: string): string | null => launchable.find((a) => lowercased(a.title) === lowercased(trimSpaces(typed)))?.command ?? null;

/** Every command, in the order ":" lists them. `tabAgent` is the one ⌘T starts. */
export function paletteCommands(tabAgent: string | null): PaletteCommand[] {
  return [
    cmd('new', 'Start a session in a folder (server:~/x for another host)', { aliases: ['session'], keys: '⌘N', argument: { kind: 'folder' } }),
    cmd('open', 'Open a file in the viewer', { aliases: ['view'], keys: '⌘O', argument: { kind: 'file' } }),
    // As vim's ":e": the file in your editor.
    cmd('edit', 'Open a file in your editor, in a new tab of this session', { aliases: ['e'], argument: { kind: 'file' } }),
    ...launchable.map((a) => cmd(a.command, `New ${a.title} tab in this session`, {
      aliases: [lowercased(a.title)].filter((t) => t !== a.command),
      keys: tabAgent === a.command ? '⌘T' : null,
    })),
    cmd('agent', 'New agent tab in this session', { keys: '⇧⌘T', argument: { kind: 'choice', values: launchable.map((a) => a.command) } }),
    cmd('chat', "New conversation with Codex or Antigravity in this session's folder", { aliases: ['conversation'], argument: { kind: 'choice', values: conversationAgents, named: conversationAgent } }),
    ...conversationAgents.map((a) => {
      const t = lowercased(agentTitles[a]);
      return cmd(chatCommand(a), `New ${agentTitles[a]} conversation in this session's folder`, {
        aliases: [`${a}-conversation`, ...(t === a ? [] : [`${t}-chat`, `${t}-conversation`])],
      });
    }),
    cmd('terminal', "Back to this session's terminal from a conversation", { aliases: ['term'] }),
    cmd('close', 'Close the conversation shown (the agent keeps it)'),
    // The Terminal menu's moves, on the selected session's terminal.
    cmd('next-tab', "Next tab in the session's terminal", { keys: '⇧⌘]' }),
    cmd('previous-tab', "Previous tab in the session's terminal", { aliases: ['prev-tab'], keys: '⇧⌘[' }),
    cmd('tab', "The terminal's tab by its place", { keys: '⌃1 … ⌃9', argument: { kind: 'choice', values: tabPlaces } }),
    cmd('shell', "New tab with a shell, in the session's folder", { aliases: ['new-tab'], keys: '⌥⌘T' }),
    cmd('split', 'New pane with a shell, to the right or below', { keys: '⌘D  ⇧⌘D', argument: { kind: 'choice', values: ['right', 'down'] } }),
    cmd('focus', 'Focus the pane that way', { keys: '⌃⌘← → ↑ ↓', argument: { kind: 'choice', values: directions } }),
    cmd('quit', 'Quit this session (its programs end; the folder stays)', { aliases: ['q'] }),
    cmd('delete', 'Delete this session and forget its folder', { exact: true }),
    cmd('start', 'Start (or resume) this session', { aliases: ['resume'] }),
    cmd('favourite', 'Add this session to Favourites, or take it off', { aliases: ['favorite', 'star'] }),
    cmd('waiting', 'Go to the next agent waiting on you', { aliases: ['j'], keys: '⌘J' }),
    cmd('seen', 'Clear every finished and failed agent', { aliases: ['dismiss', 'clear'], keys: '⌥⌘J' }),
    cmd('last', 'Back to the session before this one', { keys: '⌃⇥' }),
    cmd('back', 'Back through the sessions you looked at', { keys: '⌥⌘[' }),
    cmd('forward', 'Forward again', { keys: '⌥⌘]' }),
    cmd('next', 'Next session in the sidebar', { keys: '⌘↓' }),
    cmd('previous', 'Previous session in the sidebar', { aliases: ['prev'], keys: '⌘↑' }),
    cmd('next-agent', 'Next agent or conversation in this session', { keys: '⌘]' }),
    cmd('previous-agent', 'Previous agent or conversation in this session', { aliases: ['prev-agent'], keys: '⌘[' }),
    cmd('sidebar', 'Show or hide the sidebar', { keys: '⌃⌘S' }),
    cmd('viewer', 'Show or hide the viewer', { keys: '⌘\\' }),
    cmd('fill', 'The viewer fills the window, or stops', { keys: '⇧⌘\\' }),
    cmd('next-file', "Next file in the viewer's folder", { keys: '⌥⌘→' }),
    cmd('previous-file', "Previous file in the viewer's folder", { aliases: ['prev-file'], keys: '⌥⌘←' }),
    cmd('font', 'Terminal font: + bigger, - smaller, 0 usual', { keys: '⌘+ ⌘- ⌘0', argument: { kind: 'choice', values: ['+', '-', '0'] } }),
    cmd('previews', 'Hover previews: automatic, option (while ⌥ is held) or off', { argument: { kind: 'choice', values: previewModes } }),
    cmd('appearance', 'Day, night, or as macOS is (system)', { aliases: ['theme'], argument: { kind: 'choice', values: appearances } }),
    cmd('reconnect', "Reconnect this session's host", { keys: '⇧⌘R' }),
    cmd('host', 'Add an ssh host or this Mac', { aliases: ['add-host'], keys: '⇧⌘N' }),
    // The Host menu's, on the selected session's host (or the only host).
    cmd('install', 'Install zellij or an agent on this host (asks first)', { argument: { kind: 'choice', values: installs, named: installNamed } }),
    cmd('full-access', 'Full Access for tessera on this host: on (asks first), or off'),
    cmd('setup-prompt', 'The shell setup prompt: copy it for this host, or edit it', { argument: { kind: 'choice', values: ['copy', 'edit'] } }),
    cmd('remove-host', 'Remove this host (asks first)'),
    cmd('copy-path', "Copy this session's folder path", { aliases: ['yank'] }),
    cmd('forget', 'Forget this folder (when no session runs in it)'),
    cmd('help', 'List the keyboard shortcuts', { aliases: ['keys'], keys: '⌘/' }),
  ];
}

/** The groups "?" lists the shortcuts in, in this order. */
export const shortcutGroups = [
  'Sessions', 'Agents and conversations', 'In a conversation', 'Terminal tabs and panes', 'Terminal: ⌃Space, then a key',
  'Files and the viewer', 'The window', 'In the palette',
] as const;
export type ShortcutGroup = (typeof shortcutGroups)[number];
export interface Shortcut { keys: string; what: string; group: ShortcutGroup }

/** For "?": every shortcut, by group. */
export const shortcuts: readonly Shortcut[] = ([
  ['Sessions', [
    ['⌘K', 'Go to a session, folder or agent'],
    ['⇧⌘P', 'Run a command (or type : in ⌘K)'],
    ['⌘1 … ⌘9', 'Session by its place in the sidebar (hold ⌘ to see the numbers)'],
    ['⌃⇥', 'Back to the session before this one; again to return'],
    ['⌘↓  ⌘↑', 'Next / previous session in the sidebar (from a terminal or the sidebar)'],
    ['⌥⌘[  ⌥⌘]', 'Back / forward through the sessions you looked at'],
    ['⌘N', 'New session in a folder'],
    ['⇧⌘N', 'Add a host'],
    ['⇧⌘R', 'Reconnect the host'],
  ]],
  ['Agents and conversations', [
    ['⌘J', 'Next agent waiting on you (again: the one after)'],
    ['⌘]  ⌘[', 'Next / previous agent or conversation in this session'],
    ['⌥⌘J', 'Clear every finished and failed agent'],
    ['⌘T', 'New tab with the agent you last started (or one this host has)'],
    ['⇧⌘T', 'New tab with another agent'],
  ]],
  ['In a conversation', [
    ['⏎  ⇧⏎', 'Send, or queue while it works / a new line'],
    ['esc  ⌘.', 'Stop the turn'],
    ['⌘⏎', 'With nothing typed in the box: Approve Once'],
    ['⌘F  ⌘G  ⇧⌘G', 'Find in the conversation / next / previous match'],
    ['⌥⌘↑  ⌥⌘↓', 'The turn above / below; past the last, the end'],
  ]],
  ['Terminal tabs and panes', [
    ['⇧⌘]  ⇧⌘[', "Next / previous tab in the session's terminal"],
    ['⌃1 … ⌃9', "The terminal's tab by its place"],
    ['⌥⌘T', "New tab with a shell, in the session's folder"],
    ['⌘D  ⇧⌘D', 'New pane to the right / below'],
    ['⌃⌘← → ↑ ↓', 'Focus the pane that way'],
    ['⌃⇧G', "zellij's own keys (⌃P, ⌃T…) on or off in this session; its bar shows which"],
  ]],
  ['Terminal: ⌃Space, then a key', [
    ['⌃Space', 'Then one key, as in tmux; twice sends ⌃Space on, any other key does nothing'],
    ['⌃Space c  n  p  1…9', 'New tab, next / previous tab, a tab by its place'],
    ['⌃Space %  "  ← → ↑ ↓  h j k l  o', 'New pane to the right / below, focus a pane, the next pane'],
    ['⌃Space z  {  }  !', 'Zoom the pane, move it back / on, into a tab of its own'],
    ['⌃Space ,  [  r', 'Rename the tab, scroll, resize (esc: back)'],
  ]],
  ['Files and the viewer', [
    ['⌘O', 'Open a file in the viewer'],
    ['⌘\\', 'Show or hide the viewer'],
    ['⇧⌘\\', 'The viewer fills the window (esc: back)'],
    ['⌥⌘→  ⌥⌘←', "Next / previous file in the shown file's folder"],
    ['⌥⌘V', "Paste files or a picture into the session's folder"],
    ['⌥⇧⌘V', 'Paste files as paths'],
  ]],
  ['The window', [
    ['⌃⌘S', 'Show or hide the sidebar'],
    ['⌘+  ⌘-  ⌘0', 'Terminal font size'],
    ['⌘/', 'This list'],
  ]],
  ['In the palette', [
    ['↑ ↓  ⌃P ⌃N', 'Move'],
    ['⇥', 'Complete'],
    ['⏎  esc', 'Go or run / close'],
  ]],
] as const satisfies readonly (readonly [ShortcutGroup, readonly (readonly [string, string])[]])[]).flatMap(([group, keys]) => keys.map(([k, what]) => ({ keys: k, what, group })));

/** The group a row of "?" starts, shown over it: the first of each group listed. */
export function groupHeading(list: readonly PaletteRow[], i: number): ShortcutGroup | null {
  const r = list[i], before = list[i - 1];
  if (r?.kind !== 'shortcut') return null;
  return before?.kind === 'shortcut' && before.group === r.group ? null : r.group;
}

// MARK: Rows

export type PaletteRow =
  | { kind: 'session'; ref: SessionRef }
  | { kind: 'agent'; host: string; session: string; paneID: number }
  | { kind: 'command'; name: string }
  | { kind: 'choice'; value: string }
  | { kind: 'folder'; path: string }
  | { kind: 'shortcut'; keys: string; what: string; group: ShortcutGroup };

export function rowID(r: PaletteRow): string {
  switch (r.kind) {
    case 'session': return `s${refKey(r.ref)}`;
    case 'agent': return `a${r.host}\t${r.session}\t${String(r.paneID)}`;
    case 'command': return `c${r.name}`;
    case 'choice': return `v${r.value}`;
    case 'folder': return `f${r.path}`;
    case 'shortcut': return `k${r.keys}${r.what}`;
  }
}

/** What the palette needs to know, besides the snapshot. */
export interface PaletteState {
  text: string;
  highlighted: number;
  /** The highlight was moved by hand: Return takes it rather than what is typed. */
  moved: boolean;
  /** The folders listed for a folder argument, and the request they answer. */
  folders: { key: string; names: readonly string[] } | null;
}

export function rows(s: Snapshot, st: PaletteState): PaletteRow[] {
  const input = parsePaletteInput(st.text);
  switch (input.mode) {
    case 'goTo': return goToRows(trimSpaces(input.query), s);
    case 'help': return shortcuts.filter((k) => input.query === '' || fuzzyTerms(input.query, k.what, k.keys) !== null || namesGroup(input.query, k.group))
      .map((k) => ({ kind: 'shortcut', keys: k.keys, what: k.what, group: k.group }));
    case 'command': return commandRows(input, s, st);
  }
}

const trimSpaces = (s: string): string => s.replace(/^ +| +$/g, '');

/** A group's name finds the whole group ("? terminal"): each word typed starts a word of it. Not fuzzy: a long name holds most letters in order. */
function namesGroup(query: string, group: ShortcutGroup): boolean {
  const words = lowercased(group).split(/[^\p{L}\p{N}]+/u);
  return lowercased(query).split(' ').filter((w) => w !== '').every((w) => words.some((g) => g.startsWith(w)));
}

const findRow = (s: Snapshot, ref: SessionRef): SessionRow | undefined =>
  s.hosts.find((x) => x.id === ref.host)?.sessions.find((x) => x.ref.name === ref.name);

/** A row's session in the snapshot, with its host. */
export function findSession(s: Snapshot, ref: SessionRef): { host: HostRow; item: SessionItem; agents: AgentRow[] } | null {
  const h = s.hosts.find((x) => x.id === ref.host);
  const row = h?.sessions.find((x) => x.ref.name === ref.name);
  return h === undefined || row === undefined ? null : { host: h, item: row.item, agents: row.agents };
}

/** Every agent the sidebar lists (a running session's panes, any session's agent tabs), in its order. */
export function runningAgents(s: Snapshot): { host: HostRow; session: string; agent: AgentRow }[] {
  return orderedRefs(s).flatMap((ref) => {
    const f = findSession(s, ref);
    return f === null ? [] : sessionAgents(f).map((agent) => ({ host: f.host, session: ref.name, agent }));
  });
}

/** The sidebar's order of a snapshot: favourites, then each host's rows. */
export const orderedRefs = (s: Snapshot): SessionRef[] =>
  sidebarRefs(s.favourites, s.hosts.map((h) => ({ id: h.id, items: h.sessions.map((r) => r.item) })));

export function goToRows(q: string, s: Snapshot): PaletteRow[] {
  const recent = s.recent.map(refKey);
  const scored: { score: number; order: number; row: PaletteRow }[] = [];
  orderedRefs(s).forEach((ref, i) => {
    const f = findSession(s, ref);
    if (f === null) return;
    const t = title(f.item);
    const r = recent.indexOf(refKey(ref));
    const here = sameRef(ref, s.selection);
    let score: number;
    if (q === '') {
      // Where you were, most recent first; this session last.
      score = here ? -1000 : r >= 0 ? 500 - r * 10 : 0;
    } else {
      const m = fuzzyTerms(q, leaf(t), `${t} ${f.host.name}`);
      if (m === null) return;
      score = m + (r >= 0 ? Math.max(0, 60 - r * 6) : 0) - (here ? 40 : 0);
    }
    scored.push({ score, order: i, row: { kind: 'session', ref } });
  });
  runningAgents(s).forEach(({ host, session, agent: a }, j) => {
    const folder = leaf(displayPathForName(session) ?? session);
    let score: number;
    if (q === '') {
      score = a.waiting ? 150 : -500;
    } else {
      const m = fuzzyTerms(q, `${a.title} ${a.label}`, `${a.topic ?? ''} ${folder} ${host.name}`);
      if (m === null) return;
      score = m - 20 + (a.waiting ? 40 : 0);
    }
    scored.push({ score, order: 10_000 + j, row: { kind: 'agent', host: host.id, session, paneID: a.paneID } });
  });
  return scored.sort((a, b) => (a.score !== b.score ? b.score - a.score : a.order - b.order)).map((x) => x.row);
}

export function resolve(word: string, all: readonly PaletteCommand[]): PaletteCommand | null {
  const i = resolveCommandName(word, all.map((c) => ({ names: names(c), exact: c.exact })));
  return i === null ? null : (all[i] ?? null);
}

function commandRows(input: PaletteInput, s: Snapshot, st: PaletteState): PaletteRow[] {
  const all = paletteCommands(s.tabAgent);
  if (input.argument === null) {
    const q = lowercased(input.query);
    if (q === '') return all.map((c) => ({ kind: 'command', name: c.name }));
    const resolved = resolve(q, all);
    return all.flatMap((c) => {
      const hits = names(c).map((n) => fuzzyScore(q, n)).filter((x): x is number => x !== null);
      return hits.length === 0 ? [] : [{ score: c.name === resolved?.name ? 5000 : Math.max(...hits), name: c.name }];
    }).sort((a, b) => b.score - a.score).map((x) => ({ kind: 'command', name: x.name }));
  }
  const c = resolve(input.query, all);
  if (c === null) return [];
  const self: PaletteRow[] = [{ kind: 'command', name: c.name }];
  switch (c.argument.kind) {
    case 'choice': {
      const a = trimSpaces(input.argument);
      const hits = c.argument.values.filter((v) => a === '' || fuzzyScore(a, v) !== null);
      const named = hits.length === 0 ? c.argument.named?.(a) ?? null : null;
      if (named !== null) return [{ kind: 'choice', value: named }];
      return hits.length === 0 ? self : hits.map((value) => ({ kind: 'choice', value }));
    }
    case 'folder': {
      const fm = folderMatches(s, st);
      if (fm === null) return self;
      const base = fm.request.prefix + fm.request.parent;
      // None: the command itself, to show what Return will run.
      return fm.matches.length === 0 ? self : fm.matches.map((m) => ({ kind: 'folder', path: `${base}${m}/` }));
    }
    case 'none': case 'file': return self;
  }
}

// MARK: Folder completion (":new ~/co")

export interface FolderRequest {
  host: string;
  /** "~/code/li" */
  path: string;
  /** "~/code/" */
  parent: string;
  /** "li" */
  leaf: string;
  /** "server:" or "" */
  prefix: string;
  key: string;
}

/** The host a palette argument starts on, without a "server:": the selected session's, else the first one connected. */
export function fallbackHost(s: Snapshot): HostRow | null {
  const sel = s.selection === null ? undefined : s.hosts.find((h) => h.id === s.selection?.host);
  return sel ?? s.hosts.find((h) => isReady(h.state)) ?? s.hosts[0] ?? null;
}

/** The folders to list for what is typed after ":new", or null when nothing is to be listed. */
export function folderRequest(s: Snapshot, text: string): FolderRequest | null {
  const input = parsePaletteInput(text);
  if (input.mode !== 'command' || input.argument === null) return null;
  if (resolve(input.query, paletteCommands(s.tabAgent))?.argument.kind !== 'folder') return null;
  const { host, path, prefix } = hostAndPath(input.argument, s.hosts, fallbackHost(s));
  if (host === null || !isReady(host.state)) return null;
  const { parent, leaf: l } = F.splitTyped(path);
  return { host: host.id, path, parent, leaf: l, prefix, key: `${host.id}\n${parent}` };
}

/** The folders listed for the request, matched; null while they are being listed. */
export function folderMatches(s: Snapshot, st: PaletteState): { request: FolderRequest; matches: string[] } | null {
  const request = folderRequest(s, st.text);
  if (request === null || st.folders?.key !== request.key) return null;
  return { request, matches: F.matches(st.folders.names, request.leaf) };
}

// MARK: Keys

/**
 * What Tab puts in the line (also shown as the ghost), or null when Tab moves the highlight.
 * A folder name is first finished as far as it is certain, as a shell does, unless a row was
 * picked by hand.
 */
export function tabLine(s: Snapshot, st: PaletteState, list: readonly PaletteRow[]): string | null {
  const row = list[st.highlighted];
  if (row === undefined) return null;
  const input = parsePaletteInput(st.text);
  switch (row.kind) {
    case 'command': {
      if (input.mode !== 'command') return null;
      const c = paletteCommands(s.tabAgent).find((x) => x.name === row.name);
      return `:${row.name}${c?.argument.kind === 'none' ? '' : ' '}`;
    }
    case 'choice': return `:${input.query} ${row.value}`;
    case 'folder': {
      const fm = folderMatches(s, st);
      const completed = st.moved || fm === null ? null : F.tab(fm.request.path, fm.matches);
      if (fm !== null && completed !== null) return `:${input.query} ${fm.request.prefix}${completed}`;
      return `:${input.query} ${row.path}`;
    }
    default: return null;
  }
}

/** What Return (or a click on a row) does. */
export type PaletteAction =
  | { kind: 'close' }
  | { kind: 'go'; row: Extract<PaletteRow, { kind: 'session' | 'agent' }> }
  /** The line becomes this (":agent ", "?"). */
  | { kind: 'text'; text: string }
  | { kind: 'problem'; text: string }
  /** The store runs it, and answers a problem or null (then the palette closes). */
  | { kind: 'run'; command: string; argument: string }
  | { kind: 'nothing' };

export function submit(s: Snapshot, st: PaletteState, list: readonly PaletteRow[]): PaletteAction {
  const input = parsePaletteInput(st.text);
  const row = list[st.highlighted];
  switch (input.mode) {
    case 'help': return { kind: 'close' };
    case 'goTo':
      return row?.kind === 'session' || row?.kind === 'agent' ? { kind: 'go', row } : { kind: 'nothing' };
    case 'command': {
      const all = paletteCommands(s.tabAgent);
      if (input.argument === null) {
        let c = resolve(input.query, all);
        if (c === null && row?.kind === 'command' && (input.query !== '' || st.moved)) c = all.find((x) => x.name === row.name) ?? null;
        if (c === null) return { kind: 'problem', text: input.query === '' ? 'Type a command, or pick one.' : `No command “:${input.query}”.` };
        if (c.exact && lowercased(input.query) !== c.name && !st.moved) return { kind: 'problem', text: `Type :${c.name} in full to run it.` };
        if (c.name === 'help') return { kind: 'text', text: '?' };
        if (c.argument.kind === 'choice') return { kind: 'text', text: `:${c.name} ` };
        return { kind: 'run', command: c.name, argument: '' };
      }
      const c = resolve(input.query, all);
      if (c === null) return { kind: 'problem', text: `No command “:${input.query}”.` };
      const typed = trimSpaces(input.argument);
      switch (c.argument.kind) {
        case 'choice':
          if (row?.kind === 'choice') return { kind: 'run', command: c.name, argument: row.value };
          if (c.argument.values.includes(typed)) return { kind: 'run', command: c.name, argument: typed };
          return { kind: 'problem', text: `Choose one of: ${c.argument.values.join(', ')}` };
        case 'folder': {
          // The highlighted folder when picked by hand or when nothing is typed; else as New
          // Session does (the one folder starting with a partial name, or as typed).
          if (row?.kind === 'folder' && (st.moved || typed === '')) return { kind: 'run', command: c.name, argument: row.path.slice(0, -1) };
          const fm = folderMatches(s, st);
          if (fm !== null) return { kind: 'run', command: c.name, argument: fm.request.prefix + F.target(fm.request.path, fm.matches, null) };
          return { kind: 'run', command: c.name, argument: typed };
        }
        case 'none': case 'file': return { kind: 'run', command: c.name, argument: typed };
      }
    }
  }
}

// MARK: Looks

export function placeholder(text: string): string {
  switch (parsePaletteInput(text).mode) {
    case 'goTo': return 'Go to a session, folder or agent…   : for commands   ? for shortcuts';
    case 'command': return 'Command';
    case 'help': return 'Shortcuts';
  }
}

export const modeLabel = (text: string): string => ({ goTo: 'Go to', command: 'Command', help: 'Keys' })[parsePaletteInput(text).mode];

export function emptyNote(text: string): string {
  const input = parsePaletteInput(text);
  return input.mode === 'command' && input.argument !== null ? 'No such command.' : 'Nothing matches.';
}

/** The footer's keys: [keys, what], left then right. */
export function footer(text: string): { left: [string, string][]; right: [string, string][] } {
  const mode = parsePaletteInput(text).mode;
  const left: [string, string][] = mode === 'help' ? [['⏎', 'close']]
    : [['↑↓', 'move'], ['⇥', 'complete'], ['⏎', mode === 'command' ? 'run' : 'go'], ['esc', 'close']];
  return { left, right: [[':', 'commands'], ['?', 'shortcuts']] };
}

/** A command's short alias shown beside it (":q"). */
export const shortAlias = (c: PaletteCommand): string | null => c.aliases.find((a) => count(a) <= 2) ?? null;

/** The summary; while its argument is typed, what it will do with it. */
export function commandDetail(c: PaletteCommand, s: Snapshot, text: string): string {
  const input = parsePaletteInput(text);
  const arg = input.mode === 'command' && input.argument !== null ? trimWhitespace(input.argument) : '';
  if (arg === '') return c.summary;
  switch (c.argument.kind) {
    case 'folder': {
      const { host, path } = hostAndPath(arg, s.hosts, fallbackHost(s));
      return `⏎ starts a session in ${path} on ${host?.name ?? 'no host'}`;
    }
    case 'file': return c.name === 'edit' ? `⏎ edits ${arg}` : `⏎ opens ${arg}`;
    case 'choice': return `one of: ${c.argument.values.join(', ')}`;
    case 'none': return c.summary;
  }
}

// MARK: Running

/** The problems a command answers before it does anything. */
export const problems = {
  noHost: 'No host to start it on.',
  chooseSession: 'Choose a session first.',
  whichAgent: 'Which agent?',
  noRunning: 'No running session chosen.',
  noSession: 'No session chosen.',
  noViewer: 'Nothing is open in the viewer.',
  noFile: folderTexts.noFile,
  font: '+, - or 0',
  previews: 'automatic, option or off',
  appearance: 'system, day or night',
  noHostAtAll: 'No host.',
  noFolder: 'This session has no folder.',
  noConversation: 'No conversation shown.',
  cantForget: 'Only a folder with no session can be forgotten.',
  whichFile: 'Which file?',
  tabPlace: 'A place from 1 to 9.',
  split: 'right or down',
  direction: 'left, right, up or down',
  chooseHost: 'Choose a session on that host first.',
  notConnected: 'Not connected to that host.',
  installing: 'Something is being installed there already.',
  zellijThere: 'That host has zellij already.',
  noZellijInstall: "zellij can't be installed on that host from here.",
  whatInstall: 'zellij, or an agent: claude, codex or agy',
  setupPrompt: 'copy or edit',
  noHome: "That host's home isn't known yet.",
} as const;

/** What a command does: an intent, or one of the store's actions that answers a problem. */
export type PaletteRun =
  | { kind: 'intent'; intent: Intent }
  | { kind: 'newSession'; host: string; folder: string }
  | { kind: 'agentTab'; ref: SessionRef; command: string }
  | { kind: 'openFile'; input: string }
  | { kind: 'editFile'; input: string }
  /** A move in the session's terminal, made once the palette has gone (a move under it is refused). */
  | { kind: 'move'; move: TerminalMove }
  | { kind: 'problem'; text: string };

/** Runs `name` (a command's full name, from `submit`) with its argument, against the snapshot. */
export function paletteRun(s: Snapshot, name: string, arg: string): PaletteRun {
  const intent = (i: Intent): PaletteRun => ({ kind: 'intent', intent: i });
  const problem = (text: string): PaletteRun => ({ kind: 'problem', text });
  const sel = s.selection;
  const status = sel === null ? null : findSession(s, sel)?.item.status ?? null;
  const agentTab = (command: string): PaletteRun => (sel === null ? problem(problems.chooseSession) : { kind: 'agentTab', ref: sel, command });
  const viewer = (action: 'toggle' | 'fill'): PaletteRun => (s.viewer.tabs.length === 0 ? problem(problems.noViewer) : intent({ kind: 'viewer', action }));
  const fileStep = (delta: 1 | -1): PaletteRun => (fileShown(s.viewer) ? intent({ kind: 'viewerStep', delta }) : problem(problems.noFile));
  const move = (m: TerminalMove): PaletteRun => (status === 'running' ? { kind: 'move', move: m } : problem(problems.noRunning));
  const chat = conversationAgents.find((a) => chatCommand(a) === name);
  if (chat !== undefined) return paletteRun(s, 'chat', chat);
  switch (name) {
    case 'new': {
      if (arg === '') return intent({ kind: 'sheet', sheet: 'newSession', host: null });
      const { host, path } = hostAndPath(arg, s.hosts, fallbackHost(s));
      return host === null ? problem(problems.noHost) : { kind: 'newSession', host: host.id, folder: path };
    }
    case 'open': return arg === '' ? intent({ kind: 'sheet', sheet: 'openFile' }) : { kind: 'openFile', input: arg };
    case 'edit': return arg === '' ? problem(problems.whichFile) : { kind: 'editFile', input: arg };
    case 'agent': return launchable.some((a) => a.command === arg) ? agentTab(arg) : problem(problems.whichAgent);
    case 'quit': return sel !== null && status === 'running' ? intent({ kind: 'quit', ref: sel }) : problem(problems.noRunning);
    case 'delete': return sel !== null && status !== null && status !== 'closed' ? intent({ kind: 'delete', ref: sel }) : problem(problems.noSession);
    case 'start': return sel === null ? problem(problems.chooseSession) : intent({ kind: 'start', ref: sel });
    case 'favourite':
      return sel === null || status === null ? problem(problems.chooseSession)
        : intent({ kind: 'favourite', ref: sel, on: !s.favourites.some((f) => sameRef(f, sel)) });
    case 'waiting': return intent({ kind: 'nextWaiting' });
    case 'seen': return intent({ kind: 'markAllSeen' });
    case 'last': return intent({ kind: 'lastSession' });
    case 'back': return intent({ kind: 'back' });
    case 'forward': return intent({ kind: 'forward' });
    case 'next': return intent({ kind: 'neighbour', delta: 1 });
    case 'previous': return intent({ kind: 'neighbour', delta: -1 });
    case 'next-agent': return intent({ kind: 'agentStep', delta: 1 });
    case 'previous-agent': return intent({ kind: 'agentStep', delta: -1 });
    case 'sidebar': return intent({ kind: 'sidebar', hidden: !s.settings.sidebarHidden });
    case 'viewer': return viewer('toggle');
    case 'fill': return viewer('fill');
    case 'next-file': return fileStep(1);
    case 'previous-file': return fileStep(-1);
    case 'font':
      switch (arg) {
        case '+': return intent({ kind: 'fontStep', by: 1 });
        case '-': return intent({ kind: 'fontStep', by: -1 });
        case '0': return intent({ kind: 'fontReset' });
        default: return problem(problems.font);
      }
    case 'previews': {
      const mode = previewModes.find((m) => m === arg);
      return mode === undefined ? problem(problems.previews) : intent({ kind: 'previewMode', mode });
    }
    case 'appearance': {
      const value = appearances.find((a) => a === arg);
      return value === undefined ? problem(problems.appearance) : intent({ kind: 'appearance', value });
    }
    case 'reconnect': {
      const h = s.hosts.find((x) => x.id === sel?.host) ?? s.hosts[0];
      return h === undefined ? problem(problems.noHostAtAll) : intent({ kind: 'reconnect', host: h.id });
    }
    case 'host': return intent({ kind: 'sheet', sheet: 'addHost' });
    case 'copy-path': return sel !== null && displayPathForName(sel.name) !== null ? intent({ kind: 'copySessionPath', ref: sel }) : problem(problems.noFolder);
    case 'forget': {
      const path = sel === null ? null : displayPathForName(sel.name);
      return sel !== null && status === 'closed' && path !== null ? intent({ kind: 'forget', host: sel.host, path }) : problem(problems.cantForget);
    }
    case 'chat': {
      // By its command (`agy`) or its name (Antigravity), as `tessera new --agent` takes it.
      const agent = conversationAgent(arg);
      if (agent === null) return problem(problems.whichAgent);
      return sel === null ? problem(problems.chooseSession) : intent({ kind: 'newConversation', ref: sel, agent });
    }
    case 'terminal': case 'close': {
      const shown = sel === null ? null : findRow(s, sel)?.shownTab ?? null;
      if (sel === null || shown === null) return problem(problems.noConversation);
      return intent(name === 'terminal' ? { kind: 'showAgentTab', ref: sel, number: null } : { kind: 'closeAgentTab', tab: { host: sel.host, session: sel.name, number: shown } });
    }
    case 'next-tab': return move({ kind: 'nextTab' });
    case 'previous-tab': return move({ kind: 'previousTab' });
    case 'tab': return tabPlaces.some((p) => p === arg) ? move({ kind: 'tabAt', place: Number(arg) }) : problem(problems.tabPlace);
    case 'shell': return move({ kind: 'newTab' });
    case 'split': return arg === 'right' || arg === 'down' ? move({ kind: 'split', direction: arg }) : problem(problems.split);
    case 'focus': {
      const d = directions.find((x) => x === arg);
      return d === undefined ? problem(problems.direction) : move({ kind: 'focus', direction: d });
    }
    case 'install': case 'full-access': case 'setup-prompt': case 'remove-host': return hostCommand(s, name, arg);
    case 'help': return intent({ kind: 'palette', seed: '?' });
    default:
      return launchable.some((a) => a.command === name) ? agentTab(name) : problem(`No command “:${name}”.`);
  }
}

/** The Host menu's commands, on the host it acts on: the selected session's, or the only one. */
function hostCommand(s: Snapshot, name: string, arg: string): PaletteRun {
  const intent = (i: Intent): PaletteRun => ({ kind: 'intent', intent: i });
  const problem = (text: string): PaletteRun => ({ kind: 'problem', text });
  // Editing the prompt is the app's, not a host's.
  if (name === 'setup-prompt' && arg === 'edit') return intent({ kind: 'editSetupPrompt' });
  if (name === 'setup-prompt' && arg !== 'copy') return problem(problems.setupPrompt);
  const h = menuHost(s.hosts, s.selection?.host ?? null);
  if (h === null) return problem(problems.chooseHost);
  switch (name) {
    case 'setup-prompt': return h.hasHome ? intent({ kind: 'copySetupPrompt', host: h.id }) : problem(problems.noHome);
    case 'full-access': return intent(h.fullAccess ? { kind: 'setFullAccess', host: h.id, on: false } : { kind: 'askFullAccess', host: h.id });
    case 'remove-host': return intent({ kind: 'askRemoveHost', host: h.id });
    default: {
      const what = installs.find((x) => x === arg) ?? installNamed(arg);
      if (what === null) return problem(problems.whatInstall);
      if (h.installing !== null) return problem(problems.installing);
      if (what === 'zellij') {
        if (!h.canInstallZellij) return problem(problems.noZellijInstall);
        return h.zellijProblem === null && !h.zellijOutdated ? problem(problems.zellijThere) : intent({ kind: 'askInstall', host: h.id, agent: null });
      }
      if (!isReady(h.state)) return problem(problems.notConnected);
      const tool = h.tools[what], title = launchable.find((a) => a.command === what)?.title ?? what;
      if (tool?.kind === 'onPath') return problem(`${title} is installed there.`);
      if (tool?.kind === 'offPath') return problem(`${title} is installed there, not on PATH.`);
      return intent({ kind: 'askInstall', host: h.id, agent: what });
    }
  }
}
