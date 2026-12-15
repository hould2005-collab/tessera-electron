// The counts of what the person does (src/core/usage.ts): each action's id, the same however it
// is done, made only from fixed choices; and usage.json.
import { describe, expect, test } from 'vitest';
import type { FileRef, Intent } from '../../src/core/api';
import { conversationUses, parseFromPage } from '../../src/core/conversation-page';
import type { KeyPress } from '../../src/core/keys';
import * as M from '../../src/core/menus';
import { PageKeys, pageKeyUses, type PageInput, type ResizeStep } from '../../src/core/page-keys';
import { pageSaid, type PageSaid } from '../../src/core/pane-page';
import * as P from '../../src/core/palette';
import { moveIntent, type PageIntent } from '../../src/core/session-layout';
import type { TerminalMove } from '../../src/core/terminal-moves';
import * as U from '../../src/core/usage';
import { GPU, MAC, ref, some, world } from './snapshot-fixture';

// What must never reach the file: a host, a session, a folder or file, anything typed.
const H = 'host-SECRET', N = 'session-SECRET', F = '/Users/me/SECRET/notes.md', T = 'typed SECRET';
const r = { host: H, name: N };
const tab = { host: H, session: N, number: 3 };
const file: FileRef = { host: H, path: F, line: 4, isDirectory: false, session: N };
const moves: TerminalMove[] = [
  { kind: 'nextTab' }, { kind: 'previousTab' }, { kind: 'newTab' }, { kind: 'tabAt', place: 1 }, { kind: 'tabAt', place: 9 }, { kind: 'tabAt', place: 12 },
  { kind: 'split', direction: 'right' }, { kind: 'split', direction: 'down' },
  { kind: 'focus', direction: 'left' }, { kind: 'focus', direction: 'right' }, { kind: 'focus', direction: 'up' }, { kind: 'focus', direction: 'down' },
];

/** Every kind of intent, with the person's names, paths and text wherever it has them. */
const every: { [K in Intent['kind']]: Extract<Intent, { kind: K }>[] } = {
  select: [{ kind: 'select', ref: r }, { kind: 'select', ref: null }], open: [{ kind: 'open', ref: r }],
  back: [{ kind: 'back' }], forward: [{ kind: 'forward' }], lastSession: [{ kind: 'lastSession' }],
  neighbour: [{ kind: 'neighbour', delta: 1 }, { kind: 'neighbour', delta: -1 }],
  agentStep: [{ kind: 'agentStep', delta: 1 }, { kind: 'agentStep', delta: -1 }],
  selectIndex: [{ kind: 'selectIndex', index: 0 }, { kind: 'selectIndex', index: 8 }, { kind: 'selectIndex', index: 40 }],
  newSession: [{ kind: 'newSession', host: H, folder: F }],
  start: [{ kind: 'start', ref: r }], quit: [{ kind: 'quit', ref: r }], delete: [{ kind: 'delete', ref: r }],
  forget: [{ kind: 'forget', host: H, path: F }],
  turnOnSharing: [{ kind: 'turnOnSharing', ref: r, cols: 80, rows: 24 }],
  focusAgent: [{ kind: 'focusAgent', host: H, session: N, paneID: 2 }],
  nextWaiting: [{ kind: 'nextWaiting' }], markAllSeen: [{ kind: 'markAllSeen' }],
  newAgentTab: [{ kind: 'newAgentTab', ref: r, command: 'codex' }, { kind: 'newAgentTab', ref: r, command: `rm -rf ${F}` }],
  newTabWithLastAgent: [{ kind: 'newTabWithLastAgent' }],
  terminalMove: moves.map((move) => ({ kind: 'terminalMove', move })),
  newConversation: [{ kind: 'newConversation', ref: r, agent: 'agy' }, { kind: 'newConversation', ref: r, agent: 'codex' }],
  showAgentTab: [{ kind: 'showAgentTab', ref: r, number: null }, { kind: 'showAgentTab', ref: r, number: 2 }],
  agentSend: [{ kind: 'agentSend', tab, text: T }],
  agentInterrupt: [{ kind: 'agentInterrupt', tab }],
  agentAnswer: [{ kind: 'agentAnswer', tab, key: `key ${T}`, approve: true }, { kind: 'agentAnswer', tab, key: 'k', approve: false }],
  agentStartAgain: [{ kind: 'agentStartAgain', tab }], closeAgentTab: [{ kind: 'closeAgentTab', tab }],
  addHost: [{ kind: 'addHost', name: `name ${H}`, kindOf: 'ssh', target: `user@${H}` }],
  removeHost: [{ kind: 'removeHost', host: H }], moveHost: [{ kind: 'moveHost', from: 0, to: 1 }],
  setFullAccess: [{ kind: 'setFullAccess', host: H, on: true }, { kind: 'setFullAccess', host: H, on: false }],
  askInstall: [{ kind: 'askInstall', host: H, agent: null }, { kind: 'askInstall', host: H, agent: 'claude' }],
  confirmInstall: [{ kind: 'confirmInstall', yes: true }],
  install: [{ kind: 'install', host: H, agent: null }, { kind: 'install', host: H, agent: N }],
  copySetupPrompt: [{ kind: 'copySetupPrompt', host: H }], editSetupPrompt: [{ kind: 'editSetupPrompt' }],
  fontStep: [{ kind: 'fontStep', by: 1 }, { kind: 'fontStep', by: -1 }], fontReset: [{ kind: 'fontReset' }],
  previewMode: [{ kind: 'previewMode', mode: 'off' }], appearance: [{ kind: 'appearance', value: 'night' }],
  sidebar: [{ kind: 'sidebar', hidden: true }, { kind: 'sidebar', hidden: false }, { kind: 'sidebar', width: 300 }],
  dismissAlert: [{ kind: 'dismissAlert' }],
  cancelTransfer: [{ kind: 'cancelTransfer', id: N }], dismissTransfer: [{ kind: 'dismissTransfer', id: N }], revealTransfer: [{ kind: 'revealTransfer', id: N }],
  palette: [{ kind: 'palette', seed: '' }, { kind: 'palette', seed: ':' }, { kind: 'palette', seed: ':agent ' }, { kind: 'palette', seed: '?' }, { kind: 'palette', seed: `:open ${F}` }],
  sheet: [{ kind: 'sheet', sheet: 'addHost' }, { kind: 'sheet', sheet: 'openFile' }, { kind: 'sheet', sheet: 'newSession', host: H }],
  closeOverlay: [{ kind: 'closeOverlay' }], confirm: [{ kind: 'confirm', yes: false }],
  reconnect: [{ kind: 'reconnect', host: H }],
  file: [{ kind: 'file', action: 'copyPath', file }, { kind: 'file', action: 'openOnMac', file }],
  favourite: [{ kind: 'favourite', ref: r, on: true, at: 2 }, { kind: 'favourite', ref: r, on: false }],
  moveSession: [{ kind: 'moveSession', host: H, from: 1, to: 0 }], moveFavourite: [{ kind: 'moveFavourite', from: 0, to: 1 }],
  viewer: [{ kind: 'viewer', action: 'fill' }, { kind: 'viewer', action: 'unfill' }],
  viewerTab: [{ kind: 'viewerTab', id: F, action: 'reload' }],
  viewerWidth: [{ kind: 'viewerWidth', width: 400 }], hints: [{ kind: 'hints', shown: true }],
  viewerStep: [{ kind: 'viewerStep', delta: 1 }, { kind: 'viewerStep', delta: -1, repeat: true }],
  viewerSibling: [{ kind: 'viewerSibling', id: F, name: `name ${F}` }],
  markSeen: [{ kind: 'markSeen', host: H, session: N, paneID: 1 }],
  copySessionPath: [{ kind: 'copySessionPath', ref: r }], askRemoveHost: [{ kind: 'askRemoveHost', host: H }], askFullAccess: [{ kind: 'askFullAccess', host: H }],
  openInTerminal: [{ kind: 'openInTerminal', ref: r }], copyAttachCommand: [{ kind: 'copyAttachCommand', ref: r }], tryAgain: [{ kind: 'tryAgain', ref: r }],
};
const intents: Intent[] = Object.values(every).flat();
/** An id: words and fixed choices, dotted. */
const idShape = /^[a-z][A-Za-z]*(\.[A-Za-z0-9+-]+)*$/;

describe("an action's id", () => {
  test('none holds a host, a session, a path or text: only the kind and its fixed choices', () => {
    const ids = intents.map(U.actionId);
    expect(ids.filter((id) => id?.includes('SECRET') === true || id?.includes('/') === true)).toEqual([]);
    for (const id of ids) if (id !== null) expect(id).toMatch(idShape);
  });

  test.each<[Intent, string | null]>([
    [{ kind: 'neighbour', delta: -1 }, 'neighbour.previous'],
    [{ kind: 'agentStep', delta: 1 }, 'agentStep.next'],
    [{ kind: 'selectIndex', index: 0 }, 'selectIndex.1'],
    [{ kind: 'selectIndex', index: 40 }, 'selectIndex'],
    [{ kind: 'newAgentTab', ref: r, command: 'codex' }, 'newAgentTab.codex'],
    [{ kind: 'newAgentTab', ref: r, command: `rm -rf ${F}` }, 'newAgentTab'],
    [{ kind: 'terminalMove', move: { kind: 'split', direction: 'right' } }, 'terminalMove.split.right'],
    [{ kind: 'terminalMove', move: { kind: 'tabAt', place: 3 } }, 'terminalMove.tabAt.3'],
    [{ kind: 'terminalMove', move: { kind: 'tabAt', place: 12 } }, 'terminalMove.tabAt'],
    [{ kind: 'terminalMove', move: { kind: 'focus', direction: 'up' }, repeat: true }, 'terminalMove.focus.up'],
    [{ kind: 'newConversation', ref: r, agent: 'agy' }, 'newConversation.agy'],
    [{ kind: 'showAgentTab', ref: r, number: null }, 'showAgentTab.terminal'],
    [{ kind: 'agentAnswer', tab, key: 'k', approve: false }, 'agentAnswer.deny'],
    [{ kind: 'setFullAccess', host: H, on: false }, 'setFullAccess.off'],
    [{ kind: 'askInstall', host: H, agent: null }, 'askInstall.zellij'],
    [{ kind: 'install', host: H, agent: 'claude' }, 'install.claude'],
    [{ kind: 'install', host: H, agent: N }, 'install'],
    [{ kind: 'fontStep', by: 1 }, 'fontStep.+1'],
    [{ kind: 'fontStep', by: -1 }, 'fontStep.-1'],
    [{ kind: 'previewMode', mode: 'option' }, 'previewMode.option'],
    [{ kind: 'appearance', value: 'day' }, 'appearance.day'],
    [{ kind: 'sidebar', hidden: true }, 'sidebar.hide'],
    [{ kind: 'sidebar', hidden: false, width: 300 }, 'sidebar.show'],
    [{ kind: 'palette', seed: '' }, 'palette.goTo'],
    [{ kind: 'palette', seed: ':' }, 'palette.commands'],
    [{ kind: 'palette', seed: ':agent ' }, 'palette.newAgentTab'],
    [{ kind: 'palette', seed: '?' }, 'palette.shortcuts'],
    [{ kind: 'palette', seed: `:open ${F}` }, 'palette'],
    [{ kind: 'sheet', sheet: 'newSession', host: H }, 'newSession'],
    [{ kind: 'sheet', sheet: 'openFile' }, 'openFile'],
    [{ kind: 'file', action: 'copyPathWithTilde', file }, 'file.copyPathWithTilde'],
    [{ kind: 'favourite', ref: r, on: true, at: 0 }, 'favourite.add'],
    [{ kind: 'viewer', action: 'closeAll' }, 'viewer.closeAll'],
    [{ kind: 'viewerTab', id: F, action: 'keep' }, 'viewerTab.keep'],
    [{ kind: 'viewerStep', delta: 1 }, 'viewerStep.next'],
    [{ kind: 'viewerStep', delta: -1, repeat: true }, 'viewerStep.previous'],
    [{ kind: 'viewerSibling', id: F, name: 'notes-SECRET.md' }, 'viewerSibling'],
    [{ kind: 'focusAgent', host: H, session: N, paneID: 2 }, 'focusAgent'],
  ])('%j is %s', (i, id) => { expect(U.actionId(i)).toBe(id); });

  test("what isn't an action has none: text sent, a question answered, a width, an overlay or alert put away, ⌘ held", () => {
    const none: Intent[] = [
      ...every.agentSend, ...every.confirmInstall, ...every.confirm, ...every.dismissAlert, ...every.closeOverlay,
      ...every.viewerWidth, ...every.hints, ...every.sidebar.filter((i) => i.hidden === undefined),
    ];
    expect(none.map(U.actionId)).toEqual(none.map(() => null));
    const rest = intents.filter((i) => !none.includes(i));
    expect(rest.filter((i) => U.actionId(i) === null)).toEqual([]);
  });

  test("counted once done, not as asked: a step through the viewer's folder, and a pick from its name's menu; nothing else", () => {
    expect(intents.filter(U.countedWhenDone).map((i) => i.kind)).toEqual(['viewerStep', 'viewerStep', 'viewerSibling']);
  });

  test("a page's intent is taken as sent: a kind or a choice it doesn't know never becomes an id", () => {
    const odd = (x: unknown) => U.actionId(x as Intent);
    expect(odd({ kind: N })).toBeNull();
    expect(odd({ kind: 'file', action: F, file })).toBe('file');
    expect(odd({ kind: 'viewer', action: T })).toBe('viewer');
    expect(odd({ kind: 'sheet', sheet: '__proto__' })).toBe('sheet');
    expect(odd({ kind: 'sheet', sheet: 'toString' })).toBe('sheet');
    expect(odd({ kind: 'palette', seed: 'constructor' })).toBe('palette');
    expect(odd({ kind: 'terminalMove', move: { kind: N } })).toBe('terminalMove');
    expect(odd({ kind: 'terminalMove', move: { kind: 'split', direction: F } })).toBe('terminalMove.split');
    expect(odd({ kind: 'terminalMove' })).toBe('terminalMove');
    expect(odd({ kind: 'previewMode', mode: T })).toBe('previewMode');
    expect(odd({ kind: 'newConversation', agent: N })).toBe('newConversation');
    expect(odd({ kind: 'selectIndex', index: 'x' })).toBe('selectIndex');
    expect(odd({ kind: 'fontStep', by: '+' })).toBe('fontStep');
  });
});

describe('the menus', () => {
  const life = ref(MAC, '~/life-ops');
  const s = (() => {
    const w = world({
      selection: life,
      viewer: { tabs: [{ id: 'v1', host: MAC, path: '/a.md', display: '/a.md', name: 'a.md', line: null, kind: 'markdown', preview: true }], current: 'v1', shown: true, filling: false, width: 560 },
    });
    const mac = some(w.hosts[0]);
    w.hosts[0] = { ...mac, launches: { codex: true, agy: true }, zellijProblem: 'zellij not found', sessions: [{ ...some(mac.sessions[0]), shownTab: 2 }, ...mac.sessions.slice(1)] };
    return w;
  })();
  const fileRef: FileRef = { host: GPU, path: '~/code/api/main.go', line: 3, isDirectory: false, session: null };
  const items = [
    ...M.allItems(M.menuBar(s).flatMap((m) => m.items)),
    ...[life, ref(MAC, '~/zm-viewer-test'), ref(GPU, '~/code/api')].flatMap((x) => M.allItems(M.sessionMenu(s, x))),
    ...M.allItems(M.hostMenu(s, MAC)), ...M.allItems(M.hostMenu(s, GPU)), ...M.allItems(M.agentTabMenu(s, life)),
    ...M.allItems(M.agentMenu(s, MAC, life.name, 2, 'inbox')), ...M.allItems(M.addMenu(s)),
    ...M.allItems(M.pathMenu(s, fileRef)), ...M.allItems(M.pathMenu(s, { ...fileRef, host: MAC, isDirectory: true })),
    ...M.allItems(M.viewerMenu(s, 'v1')), ...M.allItems(M.folderMenu('v1', ['a.md', 'main.go'], 'a.md')),
  ];

  test('every item that does something has an id, with no host, session or path in it', () => {
    const ids = items.flatMap((it) => (it.intent !== undefined ? [U.actionId(it.intent)] : it.main !== undefined ? [U.mainActionId(it.main)] : []));
    expect(ids.length).toBeGreaterThan(80);
    expect(ids.filter((id) => id === null)).toEqual([]);
    const leaks = [MAC, GPU, 'life-ops', 'zm-viewer', 'api', 'a.md', 'main.go'];
    expect(ids.filter((id) => leaks.some((l) => id?.includes(l) === true))).toEqual([]);
    for (const id of ids) expect(id).toMatch(idShape);
  });

  test("the palette's command for a menu item has the item's id (each pair: palette.test.ts)", () => {
    const pairs: [string, string, string][] = [
      ['terminal.splitDown', 'split', 'down'], ['terminal.tab.4', 'tab', '4'], ['view.fontBigger', 'font', '+'],
      ['session.nextAgent', 'next-agent', ''], ['session.newAgentTabMenu', '', ''], ['view.previews.off', 'previews', 'off'],
      ['view.nextFile', 'next-file', ''], ['view.previousFile', 'previous-file', ''],
    ];
    for (const [id, name, arg] of pairs) {
      const it = items.find((x) => x.id === id);
      if (name === '') { expect(it?.intent).toBeUndefined(); continue; }
      expect(U.runId(P.paletteRun(s, name, arg))).toBe(U.actionId(some(it?.intent)));
    }
    expect(U.runId(P.paletteRun(s, 'codex', ''))).toBe('newAgentTab.codex');
    expect(U.runId(P.paletteRun(s, 'new', '~/somewhere-SECRET'))).toBe('newSession');
    expect(U.runId(P.paletteRun(s, 'open', F))).toBe('openFile');
    expect(U.runId(P.paletteRun(s, 'edit', F))).toBe('editFile');
    // Refused: nothing was done.
    expect(U.runId(P.paletteRun(s, 'font', 'x'))).toBeNull();
    expect(U.runId(P.paletteRun(s, 'zzz', ''))).toBeNull();
  });

  test('a menu item is the menu\'s, a key\'s by its key equivalent, or a context menu\'s', () => {
    expect([U.menuVia('bar', undefined), U.menuVia('bar', false), U.menuVia('bar', true), U.menuVia('context', true)]).toEqual(['menu', 'menu', 'key', 'context']);
    expect([U.pageVia('window'), U.pageVia('corner'), U.pageVia('overlay')]).toEqual(['mouse', 'mouse', 'palette']);
    // One drop that sends two intents counts once; only `false` itself says so.
    expect([U.pageVia('window', true), U.pageVia('window', false), U.pageVia('overlay', false), U.pageVia('window', 0)]).toEqual(['mouse', undefined, undefined, 'mouse']);
    expect(U.mainActionId('pasteAsPaths')).toBe('pasteAsPaths');
  });
});

describe('the hold page', () => {
  test.each(moves)("a ⌘ move and the page's own for it have one id: %j", (m) => {
    expect(U.pageActionId(moveIntent(m))).toBe(U.actionId({ kind: 'terminalMove', move: m }));
  });

  test.each<[PageIntent, string]>([
    [{ kind: 'close' }, 'pane.close'], [{ kind: 'focusPane', pane: 3 }, 'pane.focus'], [{ kind: 'nextPane' }, 'pane.next'],
    [{ kind: 'move', way: 'back' }, 'pane.move.back'], [{ kind: 'break' }, 'pane.break'], [{ kind: 'zoom' }, 'pane.zoom'],
    [{ kind: 'resize', dir: 'left', cells: 3, pane: 2 }, 'pane.resize'], [{ kind: 'resizes', pane: 2, steps: [{ dir: 'up', cells: 1 }] }, 'pane.resize'],
    [{ kind: 'rename', tab: 1, name: T }, 'tab.rename'], [{ kind: 'tab', place: 2 }, 'terminalMove.tabAt.2'],
  ])('%j is %s', (i, id) => { expect(U.pageActionId(i)).toBe(id); });

  test('what the page says: how, checked; an intent without it, and what is only the page\'s own, as it was', () => {
    const said = (b: unknown): PageSaid => some(pageSaid(b));
    expect(said({ kind: 'intent', intent: { kind: 'zoom' }, via: 'mouse' })).toEqual({ kind: 'intent', intent: { kind: 'zoom' }, via: 'mouse' });
    expect(said({ kind: 'intent', intent: { kind: 'zoom' }, via: 'palette' })).toEqual({ kind: 'intent', intent: { kind: 'zoom' } });
    expect(said({ kind: 'used', id: 'pane.search', via: 'key' })).toEqual({ kind: 'used', id: 'pane.search', via: 'key' });
    for (const b of [{ kind: 'used', id: 'pane.SECRET', via: 'key' }, { kind: 'used', id: 'pane.scroll' }, { kind: 'used', id: 'pane.scroll', via: 'menu' }]) expect(pageSaid(b)).toBeNull();

    expect(U.pageUse(said({ kind: 'intent', intent: { kind: 'split', dir: 'down' }, via: 'key' }))).toEqual({ id: 'terminalMove.split.down', via: 'key' });
    expect(U.pageUse(said({ kind: 'intent', intent: { kind: 'split', dir: 'down' } }))).toBeNull();
    expect(U.pageUse(said({ kind: 'scrollback', pane: 2, ask: 'copy' }))).toEqual({ id: 'pane.scrollback.copy', via: 'key' });
    expect(U.pageUse(said({ kind: 'used', id: 'pane.scroll', via: 'key' }))).toEqual({ id: 'pane.scroll', via: 'key' });
    for (const b of [{ kind: 'typed', pane: 1, data: T }, { kind: 'close', pane: 1 }, { kind: 'ready', cols: 80, rows: 24 }]) expect(U.pageUse(said(b))).toBeNull();
  });

  test('its keys: scroll mode begun, and a search made, count; moving about in them, and a mode left, don\'t', () => {
    const k = new PageKeys();
    const ctx = { focus: { tab: 1, pane: 2 }, resizes: (_p: number, s: readonly ResizeStep[]) => [...s] };
    const key = (x: string): PageInput => ({ kind: 'key', key: { key: x, code: x === ' ' ? 'Space' : '', shift: false, ctrl: x === ' ', alt: false, meta: false } satisfies KeyPress });
    const text = (t: string): PageInput => ({ kind: 'text', text: t });
    const take = (i: PageInput) => { const was = k.mode; const dos = k.take(i, ctx); return pageKeyUses(was, k.mode, dos); };
    expect([take(key(' ')), take(text('['))]).toEqual([[], ['pane.scroll']]);
    expect([take(text('k')), take(text('/')), take(text('ab')), take(key('Enter'))]).toEqual([[], [], [], ['pane.search']]);
    // n goes on with the same search; Esc out of a search typed back to scroll mode isn't a new one.
    expect([take(text('n')), take(text('/')), take(key('Escape')), take(key('Escape'))]).toEqual([[], [], [], []]);
    // Rename and resize count when written, as their intents.
    expect([take(key(' ')), take(text(',')), take(text('x')), take(key('Escape'))]).toEqual([[], [], [], []]);
    expect([take(key(' ')), take(text('[')), take(text('q'))]).toEqual([[], ['pane.scroll'], []]);
  });
});

test("a conversation page's Stop and answers say how; anything else isn't kept", () => {
  expect(parseFromPage({ kind: 'interrupt', tab: 't', via: 'key' })).toEqual({ kind: 'interrupt', tab: 't', via: 'key' });
  expect(parseFromPage({ kind: 'answer', tab: 't', key: 'k', approve: true, via: 'mouse' })).toEqual({ kind: 'answer', tab: 't', key: 'k', approve: true, via: 'mouse' });
  expect(parseFromPage({ kind: 'interrupt', tab: 't', via: 'palette' })).toEqual({ kind: 'interrupt', tab: 't' });
  expect(U.queueActId('now')).toBe('agentQueue.now');
});

test("a conversation page's own acts are counted only by their fixed ids, with how", () => {
  expect(U.conversationIds).toEqual({
    copy: 'conversation.copy', copyCode: 'conversation.copyCode', branch: 'conversation.branch', edit: 'conversation.edit',
    openPreview: 'conversation.openPreview', openPicture: 'conversation.openPicture',
  });
  expect(conversationUses).toEqual([
    'conversation.find', 'conversation.findMatch.next', 'conversation.findMatch.previous', 'conversation.jumpToEnd',
    'conversation.turn.previous', 'conversation.turn.next', 'conversation.showPreview', 'conversation.showCode',
  ]);
  for (const id of conversationUses) for (const via of ['key', 'mouse']) expect(parseFromPage({ kind: 'used', tab: 't', id, via })).toEqual({ kind: 'used', tab: 't', id, via });
  // Any other id, a way the page has none of, or none at all: nothing is counted.
  for (const b of [
    { kind: 'used', tab: 't', id: 'conversation.SECRET', via: 'key' }, { kind: 'used', tab: 't', id: T, via: 'mouse' },
    { kind: 'used', tab: 't', id: 'conversation.copy', via: 'mouse' }, { kind: 'used', tab: 't', id: 'pane.scroll', via: 'key' },
    { kind: 'used', tab: 't', id: 'conversation.find', via: 'palette' }, { kind: 'used', tab: 't', id: 'conversation.find' },
    { kind: 'used', id: 'conversation.find', via: 'key' },
  ]) expect(parseFromPage(b)).toBeNull();
});

describe('usage.json', () => {
  test('one more each time, by how; written with its ids in order, and read back', () => {
    let c = U.noUsage();
    c = U.addUse(c, 'sidebar.hide', 'menu');
    c = U.addUse(c, 'fontStep.+1', 'key');
    c = U.addUse(c, 'sidebar.hide', 'palette');
    c = U.addUse(c, 'sidebar.hide', 'menu');
    expect(c).toEqual({ 'sidebar.hide': { menu: 2, palette: 1 }, 'fontStep.+1': { key: 1 } });
    const text = U.usageText(c);
    expect(text).toBe(`${JSON.stringify({ version: 1, counts: { 'fontStep.+1': { key: 1 }, 'sidebar.hide': { menu: 2, palette: 1 } } }, null, 2)}\n`);
    expect(U.parseUsage(text)).toEqual({ counts: c, lost: false });
  });

  test("one this app doesn't read is null, to be kept aside; a count that isn't one is left out and said, a way it doesn't know kept", () => {
    for (const t of ['', 'not json', '[]', '{"counts": {}}', '{"version": 2, "counts": {}}', '{"version": 1, "counts": []}', '{"version": 1}']) expect(U.parseUsage(t)).toBeNull();
    const read = (counts: unknown, more = {}) => U.parseUsage(JSON.stringify({ version: 1, counts, ...more }));
    expect(read({ a: { key: 3 }, c: {}, d: { shortcut: 4 } })).toEqual({ counts: { a: { key: 3 }, d: { shortcut: 4 } }, lost: false });
    // Each of these loses something the file had, so the file is kept before it's written over.
    for (const bad of [{ menu: -1 }, { mouse: 1.5 }, { palette: '2' }, { menu: null }]) {
      expect(read({ a: { key: 3, ...bad }, d: { shortcut: 4 } })).toEqual({ counts: { a: { key: 3 }, d: { shortcut: 4 } }, lost: true });
    }
    expect(read({ a: { key: 3 }, b: 'x' })).toEqual({ counts: { a: { key: 3 } }, lost: true });
    expect(read({ a: { key: 3 }, b: [1] })).toEqual({ counts: { a: { key: 3 } }, lost: true });
    expect(read({ a: { key: 3 } }, { since: '2026' })).toEqual({ counts: { a: { key: 3 } }, lost: true });
  });

  test('the ways, all of them', () => {
    expect(U.vias).toEqual(['key', 'menu', 'context', 'mouse', 'palette', 'notification']);
  });
});
