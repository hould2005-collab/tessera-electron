import { describe, expect, test } from 'vitest';
import type { Intent } from '../../src/core/api';
import * as M from '../../src/core/menus';
import * as P from '../../src/core/palette';
import * as U from '../../src/core/usage';
import { GPU, MAC, agent, host, ref, session, snapshot, some, world } from './snapshot-fixture';

const state = (text: string, o: Partial<P.PaletteState> = {}): P.PaletteState => ({ text, highlighted: 0, moved: false, folders: null, ...o });
const show = (rows: P.PaletteRow[]): string[] => rows.map((r) => {
  switch (r.kind) {
    case 'session': return `${r.ref.host === MAC ? 'mac' : 'gpu'} ${r.ref.name}`;
    case 'agent': return `agent ${String(r.paneID)}`;
    case 'command': return `:${r.name}`;
    case 'choice': return `=${r.value}`;
    case 'folder': return `dir ${r.path}`;
    case 'shortcut': return `key ${r.keys}`;
  }
});

describe('the commands', () => {
  const all = P.paletteCommands('codex');
  test('names are unique, and so are aliases', () => {
    const names = all.flatMap(P.names);
    expect(new Set(names).size).toBe(names.length);
  });
  test('⌘T sits on the agent it starts', () => {
    expect(all.find((c) => c.name === 'codex')?.keys).toBe('⌘T');
    expect(all.find((c) => c.name === 'claude')?.keys).toBeNull();
    expect(all.find((c) => c.name === 'claude')?.aliases).toEqual(['claude code']);
  });
  test('vim style: a unique start, an alias; delete only in full', () => {
    expect(P.resolve('q', all)?.name).toBe('quit');
    expect(P.resolve('e', all)?.name).toBe('edit');
    expect(P.resolve('op', all)?.name).toBe('open');
    expect(P.resolve('del', all)).toBeNull();
    expect(P.resolve('delete', all)?.name).toBe('delete');
    expect(P.resolve('fo', all)).toBeNull();
    expect(P.resolve('fil', all)?.name).toBe('fill');
  });
  test('every shortcut in the menus is in "?"', () => {
    for (const k of ['⌘K', '⇧⌘\\', '⌘/', '⌥⇧⌘V', '⇧⌘]  ⇧⌘[', '⌥⌘T', '⌘D  ⇧⌘D', '⌃Space', '⌃Space ,  [  r', '⌥⌘→  ⌥⌘←']) expect(P.shortcuts.some((s) => s.keys === k)).toBe(true);
  });
});

describe('going to a place', () => {
  test('nothing typed: where you were, most recent first; agents waiting; the rest; idle agents; this session last', () => {
    const s = world({ selection: ref(MAC, '~/code/api'), recent: [ref(MAC, '~/code/api'), ref(GPU, '~/train'), ref(MAC, '~/life-ops')] });
    expect(show(P.rows(s, state('')))).toEqual([
      'gpu ~∕train', 'mac ~∕life-ops', 'agent 2', 'agent 7', 'mac ~∕zm-viewer-test', 'gpu ~∕code∕api', 'agent 1', 'mac ~∕code∕api',
    ]);
  });
  test('favourites come first in the order', () => {
    const s = world({ favourites: [ref(GPU, '~/train')] });
    expect(show(P.rows(s, state(''))).filter((r) => !r.startsWith('agent')).slice(0, 2)).toEqual(['gpu ~∕train', 'mac ~∕life-ops']);
  });
  test('a few letters; the host name counts too', () => {
    expect(show(P.rows(world(), state('zvt')))).toEqual(['mac ~∕zm-viewer-test']);
    expect(show(P.rows(world(), state('api gpu')))[0]).toBe('gpu ~∕code∕api');
  });
  test('this session drops below the same name elsewhere', () => {
    const s = world({ selection: ref(MAC, '~/code/api') });
    expect(show(P.rows(s, state('api'))).slice(0, 2)).toEqual(['gpu ~∕code∕api', 'mac ~∕code∕api']);
  });
  test('agents by their name, their work, or their folder', () => {
    expect(show(P.rows(world(), state('sweep')))[0]).toBe('agent 7');
    expect(show(P.rows(world(), state('codex')))[0]).toBe('agent 2');
  });
  test("a session's agent tabs are listed even while it isn't running; its panes only while it runs", () => {
    const s = world();
    const gpu = some(s.hosts[1]);
    gpu.sessions[0] = { ...some(gpu.sessions[0]), agents: [agent({ paneID: 4, agent: 'claude', label: 'Old' }), agent({ paneID: -1, agent: 'codex', label: 'Rename the flag' })] };
    expect(show(P.rows(s, state('rename')))).toEqual(['agent -1']);
    expect(show(P.rows(s, state('old')))).toEqual([]);
  });
  test('Return goes; an agent is focused', () => {
    const s = world();
    const list = P.rows(s, state('sweep'));
    expect(P.submit(s, state('sweep'), list)).toEqual({ kind: 'go', row: { kind: 'agent', host: GPU, session: ref(GPU, '~/train').name, paneID: 7 } });
    expect(P.submit(s, state('zzzz'), P.rows(s, state('zzzz')))).toEqual({ kind: 'nothing' });
  });
});

describe('commands', () => {
  const s = world({ selection: ref(MAC, '~/life-ops') });
  test('":" lists them all; letters rank the one they name first', () => {
    expect(P.rows(s, state(':'))).toHaveLength(P.paletteCommands('claude').length);
    expect(show(P.rows(s, state(':q')))[0]).toBe(':quit');
  });
  test('Tab completes the name, with a space when it takes something', () => {
    expect(P.tabLine(s, state(':qu'), P.rows(s, state(':qu')))).toBe(':quit');
    expect(P.tabLine(s, state(':age'), P.rows(s, state(':age')))).toBe(':agent ');
    // Two names start so: the closer one first, as 0.2 ranks them.
    expect(P.tabLine(s, state(':ag'), P.rows(s, state(':ag')))).toBe(':agy');
    expect(P.tabLine(s, state('life'), P.rows(s, state('life')))).toBeNull();
  });
  test('Return runs it', () => {
    expect(P.submit(s, state(':q'), P.rows(s, state(':q')))).toEqual({ kind: 'run', command: 'quit', argument: '' });
    expect(P.submit(s, state(':e notes.md:3'), P.rows(s, state(':e notes.md:3')))).toEqual({ kind: 'run', command: 'edit', argument: 'notes.md:3' });
  });
  test("one that destroys runs only from its full name, or when picked by hand", () => {
    const list = P.rows(s, state(':dele'));
    expect(P.submit(s, state(':dele'), list)).toEqual({ kind: 'problem', text: 'Type :delete in full to run it.' });
    expect(P.submit(s, state(':dele', { moved: true }), list)).toEqual({ kind: 'run', command: 'delete', argument: '' });
    expect(P.submit(s, state(':delete'), P.rows(s, state(':delete')))).toEqual({ kind: 'run', command: 'delete', argument: '' });
  });
  test('help shows the keys; a choice asks for its value', () => {
    expect(P.submit(s, state(':help'), P.rows(s, state(':help')))).toEqual({ kind: 'text', text: '?' });
    expect(P.submit(s, state(':font'), P.rows(s, state(':font')))).toEqual({ kind: 'text', text: ':font ' });
  });
  test('no such command', () => {
    expect(P.rows(s, state(':xyz '))).toEqual([]);
    expect(P.submit(s, state(':xyz'), [])).toEqual({ kind: 'problem', text: 'No command “:xyz”.' });
    expect(P.submit(s, state(':'), [])).toEqual({ kind: 'problem', text: 'Type a command, or pick one.' });
    expect(P.emptyNote(':xyz ')).toBe('No such command.');
    expect(P.emptyNote('qqq')).toBe('Nothing matches.');
  });
  test('choices: listed, matched, picked or typed', () => {
    expect(show(P.rows(s, state(':agent ')))).toEqual(['=claude', '=codex', '=agy']);
    expect(show(P.rows(s, state(':agent co')))).toEqual(['=codex']);
    expect(P.tabLine(s, state(':agent co'), P.rows(s, state(':agent co')))).toBe(':agent codex');
    expect(P.submit(s, state(':agent co'), P.rows(s, state(':agent co')))).toEqual({ kind: 'run', command: 'agent', argument: 'codex' });
    // :chat asks which agent the same way.
    expect(show(P.rows(s, state(':chat ')))).toEqual(['=codex', '=agy']);
    expect(P.submit(s, state(':chat a'), P.rows(s, state(':chat a')))).toEqual({ kind: 'run', command: 'chat', argument: 'agy' });
    // By its name too, as `tessera new --agent Antigravity` takes it.
    expect(show(P.rows(s, state(':chat antigravity')))).toEqual(['=agy']);
    expect(P.submit(s, state(':chat Antigravity'), P.rows(s, state(':chat Antigravity')))).toEqual({ kind: 'run', command: 'chat', argument: 'agy' });
    expect(P.submit(s, state(':chat claude'), P.rows(s, state(':chat claude')))).toEqual({ kind: 'problem', text: 'Choose one of: codex, agy' });
    expect(P.submit(s, state(':font 7'), P.rows(s, state(':font 7')))).toEqual({ kind: 'problem', text: 'Choose one of: +, -, 0' });
  });
  test('what Return will do with what is typed', () => {
    const all = P.paletteCommands('claude');
    const c = (n: string) => some(all.find((x) => x.name === n));
    expect(P.commandDetail(c('new'), s, ':new gpu:~/x')).toBe('⏎ starts a session in ~/x on gpu');
    expect(P.commandDetail(c('new'), s, ':new ~/x')).toBe('⏎ starts a session in ~/x on This Mac');
    expect(P.commandDetail(c('open'), s, ':open a.md')).toBe('⏎ opens a.md');
    expect(P.commandDetail(c('edit'), s, ':e a.md')).toBe('⏎ edits a.md');
    expect(P.commandDetail(c('quit'), s, ':quit')).toBe(c('quit').summary);
  });
});

describe('folders after :new', () => {
  const s = world({ selection: ref(GPU, '~/train') });
  test('listed on the host it names, else the selected session\'s', () => {
    expect(P.folderRequest(s, ':new ~/co')).toEqual({ host: GPU, path: '~/co', parent: '~/', leaf: 'co', prefix: '', key: `${GPU}\n~/` });
    expect(P.folderRequest(s, ':new this mac:~/code/a')?.host).toBe(MAC);
    expect(P.folderRequest(s, ':open ~/co')).toBeNull();
    expect(P.folderRequest(s, ':new')).toBeNull();
  });
  test('not while the host is connecting', () => {
    const off = world({ selection: ref(GPU, '~/train') });
    off.hosts[1] = { ...some(off.hosts[1]), state: { kind: 'connecting', step: 'Signing in' } };
    expect(P.folderRequest(off, ':new ~/co')).toBeNull();
  });
  const listed = { key: `${GPU}\n~/`, names: ['code', 'Corpus', 'data'] };
  test('rows once listed; the command itself before', () => {
    expect(show(P.rows(s, state(':new ~/co')))).toEqual([':new']);
    expect(show(P.rows(s, state(':new ~/co', { folders: listed })))).toEqual(['dir ~/code/', 'dir ~/Corpus/']);
    expect(show(P.rows(s, state(':new ~/zz', { folders: listed })))).toEqual([':new']);
  });
  test('Tab finishes what is certain, as a shell does; a row picked by hand goes in whole', () => {
    // Nothing more is certain: the highlighted row goes in.
    expect(P.tabLine(s, state(':new ~/co', { folders: listed }), P.rows(s, state(':new ~/co', { folders: listed })))).toBe(':new ~/code/');
    const two = { key: `${GPU}\n~/`, names: ['code', 'codex'] };
    expect(P.tabLine(s, state(':new ~/c', { folders: two }), P.rows(s, state(':new ~/c', { folders: two })))).toBe(':new ~/code');
    const one = { key: `${GPU}\n~/`, names: ['data'] };
    expect(P.tabLine(s, state(':new ~/d', { folders: one }), P.rows(s, state(':new ~/d', { folders: one })))).toBe(':new ~/data/');
    const picked = state(':new ~/co', { folders: listed, highlighted: 1, moved: true });
    expect(P.tabLine(s, picked, P.rows(s, picked))).toBe(':new ~/Corpus/');
  });
  test('Return: the row picked, else the one folder it starts, else as typed', () => {
    const picked = state(':new ~/co', { folders: listed, highlighted: 1, moved: true });
    expect(P.submit(s, picked, P.rows(s, picked))).toEqual({ kind: 'run', command: 'new', argument: '~/Corpus' });
    const one = state(':new gpu:~/da', { folders: { key: `${GPU}\n~/`, names: ['data'] } });
    expect(P.submit(s, one, P.rows(s, one))).toEqual({ kind: 'run', command: 'new', argument: 'gpu:~/data' });
    expect(P.submit(s, state(':new ~/new-thing'), P.rows(s, state(':new ~/new-thing')))).toEqual({ kind: 'run', command: 'new', argument: '~/new-thing' });
  });
});

describe('"?" and the looks', () => {
  test('keys, filtered by what they do', () => {
    expect(P.rows(world(), state('?'))).toHaveLength(P.shortcuts.length);
    expect(show(P.rows(world(), state('? sidebar')))).toEqual(['key ⌘1 … ⌘9', 'key ⌘↓  ⌘↑', 'key ⌃⌘S']);
    expect(P.submit(world(), state('?'), [])).toEqual({ kind: 'close' });
  });
  test('by group, in the groups\' order, each group named over its first row; a group\'s name finds all of it', () => {
    const order = P.shortcuts.map((k) => P.shortcutGroups.indexOf(k.group));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(new Set(P.shortcuts.map((k) => k.group))).toEqual(new Set(P.shortcutGroups));
    const list = P.rows(world(), state('?'));
    const headings = list.map((_, i) => P.groupHeading(list, i)).filter((h) => h !== null);
    expect(headings).toEqual([...P.shortcutGroups]);
    // Filtered: a group with no row left has no heading.
    const some = P.rows(world(), state('? sidebar'));
    expect(some.map((_, i) => P.groupHeading(some, i))).toEqual(['Sessions', null, 'The window']);
    const terminal = P.rows(world(), state('? terminal tabs'));
    expect(terminal.length).toBeGreaterThanOrEqual(P.shortcuts.filter((k) => k.group === 'Terminal tabs and panes').length);
    expect(P.groupHeading(P.rows(world(), state(':')), 0)).toBeNull();
  });
  test('placeholder, mode and footer', () => {
    expect([P.modeLabel(''), P.modeLabel(':x'), P.modeLabel('?')]).toEqual(['Go to', 'Command', 'Keys']);
    expect(P.placeholder(':')).toBe('Command');
    expect(P.footer('?').left).toEqual([['⏎', 'close']]);
    expect(P.footer(':').left.map((k) => k[1])).toEqual(['move', 'complete', 'run', 'close']);
    expect(P.footer('').left.map((k) => k[1])).toContain('go');
  });
  test('short aliases beside a command', () => {
    const all = P.paletteCommands('claude');
    expect(P.shortAlias(some(all.find((c) => c.name === 'quit')))).toBe('q');
    expect(P.shortAlias(some(all.find((c) => c.name === 'seen')))).toBeNull();
  });
  test('row ids differ', () => {
    const rows = P.rows(world(), state(''));
    expect(new Set(rows.map(P.rowID)).size).toBe(rows.length);
  });
});

describe('running a command', () => {
  const life = ref(MAC, '~/life-ops');
  const at = (r: { host: string; name: string } | null) => world({ selection: r });
  test('the sheets, when nothing is typed after :new or :open', () => {
    expect(P.paletteRun(at(null), 'new', '')).toEqual({ kind: 'intent', intent: { kind: 'sheet', sheet: 'newSession', host: null } });
    expect(P.paletteRun(at(null), 'open', '')).toEqual({ kind: 'intent', intent: { kind: 'sheet', sheet: 'openFile' } });
    expect(P.paletteRun(at(null), 'host', '')).toEqual({ kind: 'intent', intent: { kind: 'sheet', sheet: 'addHost' } });
  });
  test(':new starts on the selected session\'s host, or the one named', () => {
    expect(P.paletteRun(at(life), 'new', '~/x')).toEqual({ kind: 'newSession', host: MAC, folder: '~/x' });
    expect(P.paletteRun(at(life), 'new', 'gpu:~/y')).toEqual({ kind: 'newSession', host: GPU, folder: '~/y' });
    expect(P.paletteRun(snapshot(), 'new', '~/x')).toEqual({ kind: 'problem', text: P.problems.noHost });
    expect(P.paletteRun(at(life), 'open', 'notes.md:3')).toEqual({ kind: 'openFile', input: 'notes.md:3' });
  });
  test(':edit takes a file as :open does; with none, it asks which', () => {
    expect(P.paletteRun(at(life), 'edit', 'notes.md:3')).toEqual({ kind: 'editFile', input: 'notes.md:3' });
    expect(P.paletteRun(at(null), 'edit', '')).toEqual({ kind: 'problem', text: 'Which file?' });
  });
  test('the session commands need the right session', () => {
    expect(P.paletteRun(at(life), 'quit', '')).toEqual({ kind: 'intent', intent: { kind: 'quit', ref: life } });
    expect(P.paletteRun(at(ref(MAC, '~/zm-viewer-test')), 'quit', '')).toEqual({ kind: 'problem', text: P.problems.noRunning });
    expect(P.paletteRun(at(ref(MAC, '~/zm-viewer-test')), 'delete', '')).toEqual({ kind: 'problem', text: P.problems.noSession });
    expect(P.paletteRun(at(ref(GPU, '~/code/api')), 'delete', '')).toEqual({ kind: 'intent', intent: { kind: 'delete', ref: ref(GPU, '~/code/api') } });
    expect(P.paletteRun(at(null), 'start', '')).toEqual({ kind: 'problem', text: P.problems.chooseSession });
    expect(P.paletteRun(at(life), 'favourite', '')).toEqual({ kind: 'intent', intent: { kind: 'favourite', ref: life, on: true } });
    expect(P.paletteRun(world({ selection: life, favourites: [life] }), 'favourite', '')).toEqual({ kind: 'intent', intent: { kind: 'favourite', ref: life, on: false } });
    expect(P.paletteRun(at(ref(MAC, '~/zm-viewer-test')), 'forget', '')).toEqual({ kind: 'intent', intent: { kind: 'forget', host: MAC, path: '~/zm-viewer-test' } });
    expect(P.paletteRun(at(life), 'forget', '')).toEqual({ kind: 'problem', text: P.problems.cantForget });
    expect(P.paletteRun(at({ host: MAC, name: 'dev' }), 'copy-path', '')).toEqual({ kind: 'problem', text: P.problems.noFolder });
  });
  test('agent tabs: by name, or :agent with one of them', () => {
    expect(P.paletteRun(at(life), 'codex', '')).toEqual({ kind: 'agentTab', ref: life, command: 'codex' });
    expect(P.paletteRun(at(life), 'agent', 'claude')).toEqual({ kind: 'agentTab', ref: life, command: 'claude' });
    expect(P.paletteRun(at(life), 'agent', 'vim')).toEqual({ kind: 'problem', text: P.problems.whichAgent });
    expect(P.paletteRun(at(null), 'claude', '')).toEqual({ kind: 'problem', text: P.problems.chooseSession });
  });
  test('conversations: one made in this session; the terminal back, or the one shown closed', () => {
    expect(P.paletteRun(at(life), 'chat', 'codex')).toEqual({ kind: 'intent', intent: { kind: 'newConversation', ref: life, agent: 'codex' } });
    expect(P.paletteRun(at(life), 'chat', 'agy')).toEqual({ kind: 'intent', intent: { kind: 'newConversation', ref: life, agent: 'agy' } });
    // Only the agents the app can draw; as :agent, it asks which.
    expect(P.paletteRun(at(life), 'chat', 'Antigravity')).toEqual({ kind: 'intent', intent: { kind: 'newConversation', ref: life, agent: 'agy' } });
    expect(P.paletteRun(at(life), 'chat', 'claude')).toEqual({ kind: 'problem', text: P.problems.whichAgent });
    expect(P.paletteRun(at(life), 'chat', '')).toEqual({ kind: 'problem', text: P.problems.whichAgent });
    expect(P.paletteRun(at(null), 'chat', 'agy')).toEqual({ kind: 'problem', text: P.problems.chooseSession });
    expect(P.paletteRun(at(life), 'terminal', '')).toEqual({ kind: 'problem', text: P.problems.noConversation });
    expect(P.paletteRun(at(life), 'close', '')).toEqual({ kind: 'problem', text: P.problems.noConversation });
    const shown = at(life);
    const mac = some(shown.hosts[0]);
    mac.sessions[0] = { ...some(mac.sessions[0]), shownTab: 2 };
    expect(P.paletteRun(shown, 'terminal', '')).toEqual({ kind: 'intent', intent: { kind: 'showAgentTab', ref: life, number: null } });
    expect(P.paletteRun(shown, 'close', '')).toEqual({ kind: 'intent', intent: { kind: 'closeAgentTab', tab: { host: MAC, session: life.name, number: 2 } } });
  });
  test('the rest are intents; the viewer\'s need something open', () => {
    expect(P.paletteRun(at(life), 'font', '-')).toEqual({ kind: 'intent', intent: { kind: 'fontStep', by: -1 } });
    expect(P.paletteRun(at(life), 'font', 'x')).toEqual({ kind: 'problem', text: P.problems.font });
    expect(P.paletteRun(at(life), 'previews', 'off')).toEqual({ kind: 'intent', intent: { kind: 'previewMode', mode: 'off' } });
    expect(P.paletteRun(at(life), 'sidebar', '')).toEqual({ kind: 'intent', intent: { kind: 'sidebar', hidden: true } });
    expect(P.paletteRun(at(life), 'viewer', '')).toEqual({ kind: 'problem', text: P.problems.noViewer });
    expect(P.paletteRun(at(life), 'next-file', '')).toEqual({ kind: 'problem', text: P.problems.noFile });
    expect(P.resolve('prev-file', P.paletteCommands(null))?.name).toBe('previous-file');
    expect(P.paletteRun(at(ref(GPU, '~/train')), 'reconnect', '')).toEqual({ kind: 'intent', intent: { kind: 'reconnect', host: GPU } });
    expect(P.paletteRun(at(null), 'reconnect', '')).toEqual({ kind: 'intent', intent: { kind: 'reconnect', host: MAC } });
    expect(P.paletteRun(snapshot(), 'reconnect', '')).toEqual({ kind: 'problem', text: P.problems.noHostAtAll });
    expect(P.paletteRun(at(life), 'nope', '')).toEqual({ kind: 'problem', text: 'No command “:nope”.' });
  });
  test('every command has a way to run', () => {
    for (const c of P.paletteCommands('claude')) expect(P.paletteRun(at(life), c.name, '')).not.toEqual({ kind: 'problem', text: `No command “:${c.name}”.` });
  });
});

describe("the menus' actions in the palette", () => {
  const life = ref(MAC, '~/life-ops');
  // A conversation shown, a file in the viewer, Antigravity on This Mac: every item has its intent.
  const s = (() => {
    const w = world({
      selection: life,
      viewer: { tabs: [{ id: 'v1', host: MAC, path: '/a.md', display: '/a.md', name: 'a.md', line: null, kind: 'markdown', preview: false }], current: 'v1', shown: true, filling: false, width: 560 },
    });
    const mac = some(w.hosts[0]);
    w.hosts[0] = { ...mac, launches: { codex: true, agy: true }, zellijProblem: 'zellij not found', sessions: [{ ...some(mac.sessions[0]), shownTab: 2 }, ...mac.sessions.slice(1)] };
    return w;
  })();
  /** What a palette command does, as the menu item's intent. */
  const asIntent = (name: string, arg: string): Intent | P.PaletteRun => {
    const r = P.paletteRun(s, name, arg);
    switch (r.kind) {
      case 'intent': return r.intent;
      case 'move': return { kind: 'terminalMove', move: r.move };
      case 'agentTab': return { kind: 'newAgentTab', ref: r.ref, command: r.command };
      default: return r;
    }
  };
  const p = (line: string): [string, string] => { const [n = '', ...a] = line.split(' '); return [n, a.join(' ')]; };
  // Each menu item that does something: the palette's command for it, or why there is none.
  const palette: [RegExp, string | ((id: string) => string)][] = [
    [/^(file|ctx\.add)\.addHost$|^host\.addHost$/, ':host'],
    [/^file\.newSession$/, ':new'],
    [/^file\.openFile$/, ':open'],
    [/^view\.sidebar$/, ':sidebar'], [/^view\.viewer$/, ':viewer'], [/^view\.fill$/, ':fill'],
    [/^view\.nextFile$/, ':next-file'], [/^view\.previousFile$/, ':previous-file'],
    [/^view\.fontBigger$/, ':font +'], [/^view\.fontSmaller$/, ':font -'], [/^view\.fontReset$/, ':font 0'],
    [/^view\.previews\./, (id) => `:previews ${id.split('.')[2] ?? ''}`],
    [/^view\.appearance\./, (id) => `:appearance ${id.split('.')[2] ?? ''}`],
    [/^session\.last$/, ':last'], [/^session\.back$/, ':back'], [/^session\.forward$/, ':forward'],
    [/^session\.nextWaiting$/, ':waiting'], [/^session\.markAllSeen$/, ':seen'],
    [/^session\.nextAgent$/, ':next-agent'], [/^session\.previousAgent$/, ':previous-agent'],
    [/\.newTab\.(claude|codex|agy)$/, (id) => `:${id.split('.').pop() ?? ''}`],
    [/\.newConversation\./, (id) => `:${id.split('.').pop() ?? ''}-chat`],
    [/^session\.showTerminal$/, ':terminal'],
    [/^(session|ctx\.agent)\.close(Conversation)?$/, ':close'],
    [/^session\.next$/, ':next'], [/^session\.previous$/, ':previous'],
    [/\.favourite$/, ':favourite'], [/\.quit$/, ':quit'], [/\.delete$/, ':delete'],
    [/^ctx\.session\.copyPath$/, ':copy-path'],
    [/^terminal\.nextTab$/, ':next-tab'], [/^terminal\.previousTab$/, ':previous-tab'],
    [/^terminal\.tab\.\d$/, (id) => `:tab ${id.split('.')[2] ?? ''}`],
    [/^terminal\.newTab$/, ':shell'],
    [/^terminal\.splitRight$/, ':split right'], [/^terminal\.splitDown$/, ':split down'],
    [/^terminal\.focus\./, (id) => `:focus ${id.split('.')[2] ?? ''}`],
    [/\.reconnect$/, ':reconnect'],
    [/\.installZellij$/, ':install zellij'],
    [/\.installAgent\./, (id) => `:install ${id.split('.').pop() ?? ''}`],
    [/\.fullAccess$/, ':full-access'],
    [/\.copySetupPrompt$/, ':setup-prompt copy'], [/\.editSetupPrompt$/, ':setup-prompt edit'],
    [/^ctx\.host\.remove$/, ':remove-host'],
    [/^help\.shortcuts$/, ':help'],
  ];
  const leftOut: [RegExp, string][] = [
    [/^session\.(goTo|runCommand|newAgentTab)$/, 'the palette itself'],
    [/^session\.newTab$/, "its agent's command, marked ⌘T"],
    [/^session\.place\.\d$/, '⌘1–9, and Go to'],
    [/^(host|ctx\.host|ctx\.add)\.newSession/, ':new takes the host as name:'],
    [/^ctx\.session\.open$|^ctx\.agent\.show$/, 'Go to'],
    [/^ctx\.agent\.dismiss$/, "one agent's: :seen clears them all"],
  ];
  const all = [
    ...M.allItems(M.menuBar(s).flatMap((m) => m.items)),
    ...M.allItems(M.sessionMenu(s, life)), ...M.allItems(M.hostMenu(s, MAC)), ...M.allItems(M.agentTabMenu(s, life)),
    ...M.allItems(M.agentMenu(s, MAC, life.name, 2, 'inbox')), ...M.allItems(M.addMenu(s)),
  ].filter((it) => it.intent !== undefined);
  test.each(all.map((it) => [it.id, it] as const))('%s', (id, it) => {
    const own = palette.find(([re]) => re.test(id));
    if (own === undefined) {
      expect(leftOut.some(([re]) => re.test(id)), `${id} has no palette command and no reason`).toBe(true);
      return;
    }
    const line = typeof own[1] === 'string' ? own[1] : own[1](id);
    expect(asIntent(...p(line.slice(1)))).toEqual(it.intent);
    // Counted as one action, from the menu or the palette (src/core/usage.ts).
    expect(U.runId(P.paletteRun(s, ...p(line.slice(1))))).toBe(U.actionId(some(it.intent)));
  });
});

describe('the commands added for the menus', () => {
  const life = ref(MAC, '~/life-ops');
  const at = (r: { host: string; name: string } | null, o: Parameters<typeof world>[0] = {}) => world({ selection: r, ...o });
  const all = P.paletteCommands('claude');
  test('found by the agent, by "conversation", or by their names; the old short names still go', () => {
    const s = at(life);
    expect(show(P.rows(s, state(':codex'))).slice(0, 2)).toEqual([':codex', ':codex-chat']);
    expect(P.resolve('antigravity-chat', all)?.name).toBe('agy-chat');
    expect(show(P.rows(s, state(':conv')))).toEqual(expect.arrayContaining([':chat', ':codex-chat', ':agy-chat']));
    expect(P.resolve('sp', all)?.name).toBe('split');
    expect(P.resolve('sh', all)?.name).toBe('shell');
    expect(P.resolve('new-tab', all)?.name).toBe('shell');
    // Still: ":ed x" edits, ":nex" goes to the next session.
    expect(P.submit(s, state(':ed a.md'), P.rows(s, state(':ed a.md')))).toEqual({ kind: 'run', command: 'edit', argument: 'a.md' });
    expect(P.submit(s, state(':nex'), P.rows(s, state(':nex')))).toEqual({ kind: 'run', command: 'next', argument: '' });
    expect(show(P.rows(s, state(':tab ')))).toHaveLength(9);
    expect(show(P.rows(s, state(':focus ')))).toEqual(['=left', '=right', '=up', '=down']);
  });
  test('a conversation by its command: as :chat', () => {
    expect(P.paletteRun(at(life), 'codex-chat', '')).toEqual({ kind: 'intent', intent: { kind: 'newConversation', ref: life, agent: 'codex' } });
    expect(P.paletteRun(at(life), 'agy-chat', '')).toEqual({ kind: 'intent', intent: { kind: 'newConversation', ref: life, agent: 'agy' } });
    expect(P.paletteRun(at(null), 'codex-chat', '')).toEqual({ kind: 'problem', text: P.problems.chooseSession });
  });
  test("the terminal's moves: on a running session, made once the palette has gone", () => {
    expect(P.paletteRun(at(life), 'next-tab', '')).toEqual({ kind: 'move', move: { kind: 'nextTab' } });
    expect(P.paletteRun(at(life), 'tab', '3')).toEqual({ kind: 'move', move: { kind: 'tabAt', place: 3 } });
    expect(P.paletteRun(at(life), 'shell', '')).toEqual({ kind: 'move', move: { kind: 'newTab' } });
    expect(P.paletteRun(at(life), 'split', 'down')).toEqual({ kind: 'move', move: { kind: 'split', direction: 'down' } });
    expect(P.paletteRun(at(life), 'focus', 'up')).toEqual({ kind: 'move', move: { kind: 'focus', direction: 'up' } });
    expect(P.paletteRun(at(life), 'tab', '0')).toEqual({ kind: 'problem', text: P.problems.tabPlace });
    expect(P.paletteRun(at(life), 'split', 'left')).toEqual({ kind: 'problem', text: P.problems.split });
    expect(P.paletteRun(at(life), 'focus', 'in')).toEqual({ kind: 'problem', text: P.problems.direction });
    expect(P.paletteRun(at(ref(MAC, '~/zm-viewer-test')), 'shell', '')).toEqual({ kind: 'problem', text: P.problems.noRunning });
    expect(P.paletteRun(at(null), 'next-tab', '')).toEqual({ kind: 'problem', text: P.problems.noRunning });
  });
  test("the host's: the selected session's host, or the only one", () => {
    expect(P.paletteRun(at(null), 'full-access', '')).toEqual({ kind: 'problem', text: P.problems.chooseHost });
    const one = snapshot({ hosts: [host(GPU, 'gpu', [session(GPU, '~/train')])] });
    expect(P.paletteRun(one, 'full-access', '')).toEqual({ kind: 'intent', intent: { kind: 'askFullAccess', host: GPU } });
    const on = snapshot({ hosts: [host(GPU, 'gpu', [], { fullAccess: true })] });
    expect(P.paletteRun(on, 'full-access', '')).toEqual({ kind: 'intent', intent: { kind: 'setFullAccess', host: GPU, on: false } });
    expect(P.paletteRun(at(ref(GPU, '~/train')), 'remove-host', '')).toEqual({ kind: 'intent', intent: { kind: 'askRemoveHost', host: GPU } });
    // Editing the prompt is the app's: no host needed.
    expect(P.paletteRun(at(null), 'setup-prompt', 'edit')).toEqual({ kind: 'intent', intent: { kind: 'editSetupPrompt' } });
    expect(P.paletteRun(at(life), 'setup-prompt', 'copy')).toEqual({ kind: 'intent', intent: { kind: 'copySetupPrompt', host: MAC } });
    expect(P.paletteRun(snapshot({ hosts: [host(GPU, 'gpu', [], { hasHome: false })] }), 'setup-prompt', 'copy')).toEqual({ kind: 'problem', text: P.problems.noHome });
    expect(P.paletteRun(at(life), 'setup-prompt', '')).toEqual({ kind: 'problem', text: P.problems.setupPrompt });
  });
  test(':install asks first, and only for what the host lacks', () => {
    const gpu = (o: Parameters<typeof host>[3]) => snapshot({ hosts: [host(GPU, 'gpu', [], o)] });
    expect(P.paletteRun(at(life), 'install', 'agy')).toEqual({ kind: 'intent', intent: { kind: 'askInstall', host: MAC, agent: 'agy' } });
    expect(P.paletteRun(at(life), 'install', 'Antigravity')).toEqual({ kind: 'intent', intent: { kind: 'askInstall', host: MAC, agent: 'agy' } });
    expect(P.paletteRun(at(life), 'install', 'codex')).toEqual({ kind: 'problem', text: 'Codex is installed there.' });
    expect(P.paletteRun(gpu({ tools: { claude: { kind: 'offPath', path: '/opt/claude' } } }), 'install', 'claude')).toEqual({ kind: 'problem', text: 'Claude Code is installed there, not on PATH.' });
    expect(P.paletteRun(at(life), 'install', 'zellij')).toEqual({ kind: 'problem', text: P.problems.zellijThere });
    expect(P.paletteRun(gpu({ zellijOutdated: true }), 'install', 'zellij')).toEqual({ kind: 'intent', intent: { kind: 'askInstall', host: GPU, agent: null } });
    expect(P.paletteRun(gpu({ zellijProblem: 'none', canInstallZellij: false }), 'install', 'zellij')).toEqual({ kind: 'problem', text: P.problems.noZellijInstall });
    expect(P.paletteRun(gpu({ installing: 'codex' }), 'install', 'agy')).toEqual({ kind: 'problem', text: P.problems.installing });
    expect(P.paletteRun(gpu({ state: { kind: 'connecting', step: 'ssh' } }), 'install', 'agy')).toEqual({ kind: 'problem', text: P.problems.notConnected });
    expect(P.paletteRun(at(life), 'install', 'vim')).toEqual({ kind: 'problem', text: P.problems.whatInstall });
  });
});
