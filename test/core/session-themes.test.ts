import { describe, expect, test } from 'vitest';
import { SessionThemes, themeState, themeTries, type ThemeState } from '../../src/core/session-themes';

const states = (m: Record<string, ThemeState>) => (k: string): ThemeState => m[k] ?? 'wait';

describe("which sessions' zellij to tell Day or Night", () => {
  test('only those whose terminal has loaded, once per look', () => {
    const t = new SessionThemes();
    expect(t.due(false, () => 'tell')).toEqual([]);
    t.loaded('a');
    expect(t.due(true, () => 'tell')).toEqual(['a']);
    expect(t.due(true, () => 'tell')).toEqual([]);
    expect(t.due(false, () => 'tell')).toEqual(['a']);
    expect(t.due(false, () => 'tell')).toEqual([]);
  });

  test('a page loading again, or moved to it, tells it again: it may be a new session of the same name', () => {
    const t = new SessionThemes();
    t.loaded('a');
    expect(t.due(false, () => 'tell')).toEqual(['a']);
    t.loaded('a');
    expect(t.due(false, () => 'tell')).toEqual(['a']);
  });

  test('one not running yet (resumed by its page) is told once it runs', () => {
    const t = new SessionThemes();
    t.loaded('a');
    expect(t.due(false, states({ a: 'wait' }))).toEqual([]);
    expect(t.due(false, states({ a: 'tell' }))).toEqual(['a']);
  });

  test('one that stopped running, or whose host went away, is told again once it is back', () => {
    const t = new SessionThemes();
    t.loaded('a');
    expect(t.due(false, () => 'tell')).toEqual(['a']);
    expect(t.due(false, () => 'wait')).toEqual([]);
    expect(t.due(false, () => 'tell')).toEqual(['a']);
  });

  test("a removed host's sessions are forgotten", () => {
    const t = new SessionThemes();
    t.loaded('a');
    t.loaded('b');
    expect(t.due(false, states({ a: 'gone', b: 'tell' }))).toEqual(['b']);
    expect(t.due(true, () => 'tell')).toEqual(['b']);
  });

  test('each session as it is', () => {
    const t = new SessionThemes();
    for (const k of ['a', 'b', 'c']) t.loaded(k);
    expect(t.due(true, states({ a: 'tell', b: 'wait', c: 'tell' }))).toEqual(['a', 'c']);
    expect(t.due(true, () => 'tell')).toEqual(['b']);
  });

  test("a terminal gone (quit, ended, refused, moved to another session) is forgotten: a session of that name started by hand isn't told", () => {
    const t = new SessionThemes();
    t.loaded('a');
    expect(t.due(false, () => 'tell')).toEqual(['a']);
    t.forget('a');
    expect(t.due(true, () => 'tell')).toEqual([]);
    t.failed('a', true);
    expect(t.due(true, () => 'tell')).toEqual([]);
  });

  test(`a failed tell is due again, ${String(themeTries)} tries a look, until the page loads again`, () => {
    const t = new SessionThemes();
    t.loaded('a');
    for (let i = 1; i <= themeTries; i++) {
      expect(t.due(false, () => 'tell'), `try ${String(i)}`).toEqual(['a']);
      t.failed('a', false);
    }
    expect(t.due(false, () => 'tell')).toEqual([]);
    // Another look starts its tries afresh.
    expect(t.due(true, () => 'tell')).toEqual(['a']);
    t.failed('a', true);
    expect(t.due(true, () => 'tell')).toEqual(['a']);
    t.loaded('a');
    expect(t.due(false, () => 'tell')).toEqual(['a']);
  });

  test("a failure of a look no longer asked for doesn't undo the new one", () => {
    const t = new SessionThemes();
    t.loaded('a');
    expect(t.due(false, () => 'tell')).toEqual(['a']);
    expect(t.due(true, () => 'tell')).toEqual(['a']);
    t.failed('a', false);
    expect(t.due(true, () => 'tell')).toEqual([]);
  });
});

describe("a session's state, as the store sees it", () => {
  const host = { ready: true, outdated: false, status: 'running' } as const;
  test('told when running, ours, on a ready host whose zellij switches', () => {
    expect(themeState({ host, refused: false })).toBe('tell');
  });
  test.each([
    ['its host not ready', { ...host, ready: false }, false],
    ["its host's zellij older than the app's (Night only)", { ...host, outdated: true }, false],
    ['ended, to be resumed by its page', { ...host, status: 'exited' }, false],
    ['not listed yet', { ...host, status: 'closed' }, false],
    ['its terminal refused: someone else\'s', host, true],
  ] as const)('waits: %s', (_what, h, refused) => {
    expect(themeState({ host: h, refused })).toBe('wait');
  });
  test('gone with its host', () => {
    expect(themeState({ host: undefined, refused: false })).toBe('gone');
  });
});
