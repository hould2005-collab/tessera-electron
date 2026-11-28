import { describe, expect, test } from 'vitest';
import * as FC from '../../src/core/folder-completion';
import {
  fuzzyScore, fuzzyTerms, ghostText, NavHistory, parsePaletteInput, resolveCommandName,
} from '../../src/core/navigation';

const score = (q: string, t: string): number => {
  const s = fuzzyScore(q, t);
  if (s === null) throw new Error(`no match: ${q} in ${t}`);
  return s;
};

describe('palette: ranking', () => {
  test('fuzzy ranking order', () => {
    const prefix = score('lif', 'life-ops'), word = score('ops', 'life-ops');
    const initials = score('zvt', 'zm-viewer-test'), inside = score('fe-o', 'life-ops');
    const scattered = score('lps', 'life-ops');
    expect([prefix > word, word > initials, initials > inside, inside > scattered]).toEqual([true, true, true, true]);
  });
  test('word starts running on', () => { expect(fuzzyScore('zmvt', 'zm-viewer-test')).not.toBeNull(); });
  test('no match', () => { expect(fuzzyScore('xyz', 'life-ops')).toBeNull(); });
  test('empty query matches', () => { expect(fuzzyScore('', 'x')).toBe(0); });
  test('several words', () => { expect(fuzzyTerms('server lif', 'life-ops', '~/life-ops server')).not.toBeNull(); });
  test('every word must match', () => { expect(fuzzyTerms('mac lif', 'life-ops', '~/life-ops server')).toBeNull(); });
  test('a match in the name beats one in the path', () => {
    expect((fuzzyTerms('lif', 'life-ops', 'x') ?? 0) > (fuzzyTerms('lif', 'notes', '~/life/notes') ?? 0)).toBe(true);
  });
  test('exact scores', () => {
    expect([score('life-ops', 'Life-Ops'), score('lif', 'life-ops'), score('ops', 'life-ops'), score('zvt', 'zm-viewer-test'),
      score('fe-o', 'life-ops'), score('lps', 'life-ops')]).toEqual([1000, 895, 795, 700, 598, 375]);
  });
});

describe('folder completion', () => {
  const pair = (p: { parent: string; leaf: string }): string[] => [p.parent, p.leaf];
  test('split a path', () => { expect(pair(FC.splitTyped('~/code/li'))).toEqual(['~/code/', 'li']); });
  test('no slash is in home', () => { expect(pair(FC.splitTyped('li'))).toEqual(['~/', 'li']); });
  test('~ is home', () => { expect(pair(FC.splitTyped('~'))).toEqual(['~/', '']); });
  test('nothing is home', () => { expect(pair(FC.splitTyped(''))).toEqual(['~/', '']); });
  test('under the root', () => { expect(pair(FC.splitTyped('/us'))).toEqual(['/', 'us']); });
  test('spaces around', () => { expect(pair(FC.splitTyped(' ~/code/ '))).toEqual(['~/code/', '']); });
  test('what to list', () => { expect([FC.listed('~/'), FC.listed('~/code/'), FC.listed('/')]).toEqual(['~', '~/code', '/']); });

  const home = ['cce_reverse', 'cv', 'code', 'Downloads', 'Documents', 'life-ops', 'macbook-battery-rule',
    'zm-viewer-test', 'zm-viewer-test2', '.config', '.cache'];
  test('starting with it first, then loose matches', () => {
    expect(FC.matches(home, 'c')).toEqual(['cv', 'code', 'cce_reverse', 'Documents', 'macbook-battery-rule']);
  });
  test('hidden folders stay hidden', () => { expect(FC.matches(home, '')).not.toContain('.config'); });
  test('unless the name starts with a dot', () => { expect(FC.matches(home, '.c')).toEqual(['.cache', '.config']); });
  test('a word inside a name', () => { expect(FC.matches(home, 'rev')).toEqual(['cce_reverse']); });
  test('limit', () => { expect(FC.matches(home, '', 2)).toHaveLength(2); });

  const tab = (typed: string): string | null => FC.tab(typed, FC.matches(home, FC.splitTyped(typed).leaf));
  test.each([
    ['~/macb', '~/macbook-battery-rule/', 'one fits: the whole name and a slash'],
    ['~/down', '~/Downloads/', "case is the folder's"],
    ['~/zm-v', '~/zm-viewer-test', 'as far as all of them agree'],
    ['~/zm-viewer-test', null, 'nothing more to add: the list takes over'],
    ['~/c', null, 'c could be several'],
    ['~/do', null, 'only the case would change'],
    ['~/cv', '~/cv/', 'a whole name gets its slash'],
    ['~/rev', '~/cce_reverse/', 'the only loose match'],
    ['~/xyz', null, 'no match'],
    ['~', '~/', '~ becomes ~/'],
    ['lif', '~/life-ops/', 'no slash completes in home'],
  ])('tab %s: %s (%s)', (typed, want, _why) => { expect(tab(typed)).toBe(want); });
  test('the only folder inside', () => { expect(FC.tab('~/code/', ['tessera'])).toBe('~/code/tessera/'); });
  test('an empty folder', () => { expect(FC.tab('/', [])).toBeNull(); });

  const target = (typed: string, picked: number | null = null): string =>
    FC.target(typed, FC.matches(home, FC.splitTyped(typed).leaf), picked);
  test('Return opens the one folder starting with it', () => { expect(target('~/macb')).toBe('~/macbook-battery-rule'); });
  test('two start with it: as typed', () => { expect(target('~/zm')).toBe('~/zm'); });
  test('a loose match is never opened for a missing name', () => { expect(target('~/rev')).toBe('~/rev'); });
  test('a whole name', () => { expect(target('~/cv')).toBe('~/cv'); });
  test('the row picked by hand', () => { expect(target('~/c', 1)).toBe('~/code'); });
  test('a stale pick is ignored', () => { expect(target('~/c', 99)).toBe('~/c'); });
  test('home', () => { expect(target(' ~/ ')).toBe('~/'); });
  test('numbers sort by value, as in Finder', () => {
    expect(['v10', 'v9', 'V2'].sort(FC.finderCompare)).toEqual(['V2', 'v9', 'v10']);
  });
});

describe('ghost text', () => {
  test('the rest', () => { expect(ghostText('~/macb', '~/macbook-battery-rule/')).toBe('ook-battery-rule/'); });
  test('case aside', () => { expect(ghostText('~/down', '~/Downloads/')).toBe('loads/'); });
  test('only an ending', () => { expect(ghostText('~/rev', '~/cce_reverse/')).toBeNull(); });
  test('nothing to add', () => { expect(ghostText('~/cv/', '~/cv/')).toBeNull(); });
  test('Tab adds nothing', () => { expect(ghostText('~/c', null)).toBeNull(); });
  test('a command name', () => { expect(ghostText(':q', ':quit')).toBe('uit'); });
});

describe('palette input', () => {
  test('command with argument', () => { expect(parsePaletteInput(':new ~/x y')).toEqual({ mode: 'command', query: 'new', argument: '~/x y' }); });
  test('command without argument', () => { expect(parsePaletteInput('  :q')).toEqual({ mode: 'command', query: 'q', argument: null }); });
  test('> works like :', () => { expect(parsePaletteInput('>agent  claude')).toEqual({ mode: 'command', query: 'agent', argument: 'claude' }); });
  test('space starts the argument', () => { expect(parsePaletteInput(':new ')).toEqual({ mode: 'command', query: 'new', argument: '' }); });
  test('help', () => { expect(parsePaletteInput('?font')).toEqual({ mode: 'help', query: 'font', argument: null }); });
  test('go to', () => { expect(parsePaletteInput('lif ops')).toEqual({ mode: 'goTo', query: 'lif ops', argument: null }); });
});

describe('command names', () => {
  const cmds = [{ names: ['quit', 'q'], exact: false }, { names: ['delete'], exact: true }, { names: ['start', 'resume'], exact: false },
    { names: ['seen', 'dismiss'], exact: false }, { names: ['sidebar'], exact: false }];
  test.each([
    ['q', 0, 'alias'], ['qu', 0, 'unique prefix'], ['del', null, 'destructive needs its full name'], ['delete', 1, 'full name'],
    ['s', null, 'ambiguous prefix'], ['res', 2, 'prefix of an alias'], ['di', 3, 'dismiss'],
  ])('%s → %s (%s)', (w, want, _why) => { expect(resolveCommandName(w, cmds)).toBe(want); });
});

describe('history', () => {
  test('back, forward, last place, most recent first', () => {
    const h = new NavHistory<string>();
    h.visit(null, 'a'); h.visit('a', 'b'); h.visit('b', 'c');
    const all = (): boolean => true;
    expect(h.goBack('c', all)).toBe('b');
    expect(h.goBack('b', all)).toBe('a');
    expect(h.goForward('a', all)).toBe('b');
    h.visit('b', 'd');
    expect(h.goForward('d', all)).toBeNull();
    expect(h.alternate('d', all)).toBe('b');
    expect(h.alternate('d', (p) => p !== 'b')).toBe('a');
    expect(h.goBack('d', (p) => p !== 'b')).toBe('a');
    expect(h.recent).toEqual(['a', 'd', 'b', 'c']);
  });
});
