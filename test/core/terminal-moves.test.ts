import { describe, expect, test } from 'vitest';
import { appKey, terminalMoveKey, type KeyPress } from '../../src/core/app-keys';
import * as T from '../../src/core/terminal-moves';
import { shSyntaxError } from './sh-syntax';

const press = (code: string, o: Partial<KeyPress> = {}): KeyPress =>
  ({ type: 'keyDown', key: '', code, meta: true, control: false, shift: false, alt: false, isAutoRepeat: false, ...o });

describe('the keys', () => {
  test('⇧⌘] and ⇧⌘[ are the next and previous tab, by the key, whatever ⇧ types', () => {
    expect(terminalMoveKey(press('BracketRight', { shift: true, key: '}' }))).toEqual({ kind: 'nextTab' });
    expect(terminalMoveKey(press('BracketLeft', { shift: true, key: '{' }))).toEqual({ kind: 'previousTab' });
    // ⌘[ and ⌘] are the session's agents', ⌥⌘[ and ⌥⌘] Back and Forward.
    expect(terminalMoveKey(press('BracketRight'))).toBeNull();
    expect(terminalMoveKey(press('BracketLeft'))).toBeNull();
    expect(terminalMoveKey(press('BracketLeft', { alt: true, key: '“' }))).toBeNull();
  });
  test('⌃1–9 is a tab by its place, by the key; ⌘1–9 stay the sidebar\'s, and ⌥⌘1–9 are nothing now', () => {
    const ctrl = { meta: false, control: true };
    expect(terminalMoveKey(press('Digit1', { ...ctrl, key: '1' }))).toEqual({ kind: 'tabAt', place: 1 });
    expect(terminalMoveKey(press('Digit9', ctrl))).toEqual({ kind: 'tabAt', place: 9 });
    expect(terminalMoveKey(press('Digit0', ctrl))).toBeNull();
    expect(terminalMoveKey(press('Digit1'))).toBeNull();
    expect(terminalMoveKey(press('Digit1', { alt: true, key: '¡' }))).toBeNull();
    expect(terminalMoveKey(press('Digit1', { ...ctrl, shift: true }))).toBeNull();
    expect(terminalMoveKey(press('Digit1', { ...ctrl, alt: true }))).toBeNull();
    expect(terminalMoveKey(press('Digit1', { control: true }))).toBeNull();
  });
  test('⌥⌘T a shell tab, though ⌥ makes T "†"; ⌘T and ⇧⌘T stay the agents\'', () => {
    expect(terminalMoveKey(press('KeyT', { alt: true, key: '†' }))).toEqual({ kind: 'newTab' });
    expect(terminalMoveKey(press('KeyT', { key: 't' }))).toBeNull();
    expect(terminalMoveKey(press('KeyT', { shift: true, key: 'T' }))).toBeNull();
  });
  test('⌘D and ⇧⌘D split right and down', () => {
    expect(terminalMoveKey(press('KeyD', { key: 'd' }))).toEqual({ kind: 'split', direction: 'right' });
    expect(terminalMoveKey(press('KeyD', { shift: true, key: 'D' }))).toEqual({ kind: 'split', direction: 'down' });
    expect(terminalMoveKey(press('KeyD', { control: true, key: 'd' }))).toBeNull();
  });
  test('letters by the character, as the menu takes them: on Dvorak, the key marked D', () => {
    expect(terminalMoveKey(press('KeyH', { key: 'd' }))).toEqual({ kind: 'split', direction: 'right' });
    expect(terminalMoveKey(press('KeyD', { key: 'e' }))).toBeNull();
  });
  test('⌃⌘ and an arrow focus the pane that way; ⌘↑↓ are the sidebar\'s, ⌘← → the line\'s', () => {
    expect(terminalMoveKey(press('ArrowLeft', { control: true }))).toEqual({ kind: 'focus', direction: 'left' });
    expect(terminalMoveKey(press('ArrowRight', { control: true }))).toEqual({ kind: 'focus', direction: 'right' });
    expect(terminalMoveKey(press('ArrowUp', { control: true }))).toEqual({ kind: 'focus', direction: 'up' });
    expect(terminalMoveKey(press('ArrowDown', { control: true }))).toEqual({ kind: 'focus', direction: 'down' });
    expect(terminalMoveKey(press('ArrowUp'))).toBeNull();
    expect(terminalMoveKey(press('ArrowLeft'))).toBeNull();
  });
  test('nothing without ⌘, but ⌃ and a digit', () => {
    expect(terminalMoveKey(press('KeyD', { meta: false, key: 'd' }))).toBeNull();
    expect(terminalMoveKey(press('ArrowLeft', { meta: false, control: true }))).toBeNull();
  });
  test('main takes them; a key held down moves again but doesn\'t make a tab or pane per repeat', () => {
    const off = { filling: false, from: 'terminal' } as const;
    expect(appKey(press('BracketRight', { shift: true }), off)).toEqual({ kind: 'intent', intent: { kind: 'terminalMove', move: { kind: 'nextTab' }, repeat: false } });
    expect(appKey(press('BracketRight', { shift: true, isAutoRepeat: true }), off)).toEqual({ kind: 'intent', intent: { kind: 'terminalMove', move: { kind: 'nextTab' }, repeat: true } });
    // Dropped, not let go on: the menu's item would make one.
    expect(appKey(press('KeyD', { key: 'd', isAutoRepeat: true }), off)).toEqual({ kind: 'dropped' });
    expect(appKey(press('KeyT', { alt: true, key: '†', isAutoRepeat: true }), off)).toEqual({ kind: 'dropped' });
    expect(appKey(press('KeyD', { key: 'd', type: 'keyUp' }), off)).toBeNull();
    expect(appKey(press('Digit2', { meta: false, control: true, isAutoRepeat: true }), off))
      .toEqual({ kind: 'intent', intent: { kind: 'terminalMove', move: { kind: 'tabAt', place: 2 }, repeat: true } });
  });
});

describe('what the store does', () => {
  const facts: T.MoveFacts = { status: 'running', refused: false, covered: false, conversationShown: false, repeat: false, busy: false };
  test('only in a running session; a conversation in front gives way to the terminal', () => {
    expect(T.moveSteps(facts)).toEqual({ showTerminal: false });
    expect(T.moveSteps({ ...facts, conversationShown: true })).toEqual({ showTerminal: true });
    expect(T.moveSteps({ ...facts, status: 'exited' })).toBe('beep');
    expect(T.moveSteps({ ...facts, status: 'closed' })).toBe('beep');
    expect(T.moveSteps({ ...facts, status: null })).toBe('beep');
  });
  test('not on a refused session, whose terminal is someone else\'s, nor one out of sight', () => {
    expect(T.moveSteps({ ...facts, refused: true })).toBe('beep');
    expect(T.moveSteps({ ...facts, covered: true })).toBe('beep');
  });
  test('a key held down waits for the last move; a press doesn\'t', () => {
    expect(T.moveSteps({ ...facts, repeat: true, busy: true })).toBe('skip');
    expect(T.moveSteps({ ...facts, repeat: true })).toEqual({ showTerminal: false });
    expect(T.moveSteps({ ...facts, busy: true })).toEqual({ showTerminal: false });
  });
  test('which moves make something, and which change the tab shown', () => {
    expect(T.makesSomething({ kind: 'newTab' })).toBe(true);
    expect(T.makesSomething({ kind: 'split', direction: 'down' })).toBe(true);
    expect(T.makesSomething({ kind: 'nextTab' })).toBe(false);
    expect(T.changesTab({ kind: 'tabAt', place: 2 })).toBe(true);
    expect(T.changesTab({ kind: 'newTab' })).toBe(true);
    expect(T.changesTab({ kind: 'split', direction: 'right' })).toBe(false);
    expect(T.changesTab({ kind: 'focus', direction: 'up' })).toBe(false);
  });
  test('a refusal names the session as the sidebar does', () => {
    expect(T.moveFailed('~∕code∕api', 'no such tab')).toBe("Couldn't do that in ~/code/api: no such tab");
  });
});

describe('the scripts', () => {
  const all: T.TerminalMove[] = [
    { kind: 'nextTab' }, { kind: 'previousTab' }, { kind: 'tabAt', place: 3 }, { kind: 'newTab' },
    { kind: 'split', direction: 'right' }, { kind: 'split', direction: 'down' },
    { kind: 'focus', direction: 'left' }, { kind: 'focus', direction: 'down' },
  ];
  const last = (script: string): string => script.trimEnd().split('\n').pop() ?? '';

  test('each is zellij\'s action on the session, once its terminal is attached', () => {
    const lines = all.map((m) => last(T.moveScript('/z', '~∕code∕api', m, '/Users/me/code/api')));
    expect(lines).toEqual([
      "'/z' --session '~∕code∕api' action go-to-next-tab 2>&1",
      "'/z' --session '~∕code∕api' action go-to-previous-tab 2>&1",
      "'/z' --session '~∕code∕api' action go-to-tab 3 2>&1",
      "'/z' --session '~∕code∕api' action new-tab --cwd='/Users/me/code/api' 2>&1",
      "'/z' --session '~∕code∕api' action new-pane --direction=right --cwd='/Users/me/code/api' 2>&1",
      "'/z' --session '~∕code∕api' action new-pane --direction=down --cwd='/Users/me/code/api' 2>&1",
      "'/z' --session '~∕code∕api' action move-focus left 2>&1",
      "'/z' --session '~∕code∕api' action move-focus down 2>&1",
    ]);
    expect(T.moveScript('/z', 's', { kind: 'nextTab' }, null)).toContain('list-clients');
  });
  test('without a folder, zellij picks; a place is a whole number from 1', () => {
    expect(last(T.moveScript('/z', 's', { kind: 'newTab' }, null))).toBe("'/z' --session 's' action new-tab 2>&1");
    expect(last(T.moveScript('/z', 's', { kind: 'tabAt', place: 0 }, null))).toContain('go-to-tab 1 ');
    expect(last(T.moveScript('/z', 's', { kind: 'tabAt', place: 2.7 }, null))).toContain('go-to-tab 2 ');
  });
  test('names and folders are quoted, and every script is sh and dash', () => {
    const odd = T.moveScript("/opt/it's/zellij", "~∕it's; rm -rf ∕", { kind: 'split', direction: 'down' }, "/Users/me/it's -n $(x)");
    expect(odd).toContain(`--cwd='/Users/me/it'\\''s -n $(x)'`);
    expect(odd).toContain(`--session '~∕it'\\''s; rm -rf ∕'`);
    for (const m of all) expect(shSyntaxError(T.moveScript("/opt/it's/zellij", "it's", m, "/a b/it's"))).toBeNull();
  });
});
