import { describe, expect, test } from 'vitest';
import * as P from '../../src/core/palette';
import { GPU, MAC, ref, some, world } from './snapshot-fixture';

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
    for (const k of ['⌘K', '⇧⌘\\', '⌘/', '⌥⇧⌘V']) expect(P.shortcuts.some((s) => s.keys === k)).toBe(true);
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
    expect(show(P.rows(world(), state('? sidebar')))).toEqual(['key ⌥⌘↓  ⌥⌘↑', 'key ⌘1 … ⌘9', 'key ⌃⌘S']);
    expect(P.submit(world(), state('?'), [])).toEqual({ kind: 'close' });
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
