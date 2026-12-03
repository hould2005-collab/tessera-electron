import { describe, expect, test } from 'vitest';
import { ShownTabs, tabShown } from '../../src/core/tabs';

const tabsJSON = (shown: number[], all = [0, 1, 2]) =>
  JSON.stringify(all.map((id) => ({ tab_id: id, other_focused_clients: shown.includes(id) ? [1] : [] })));
const answer = (session: string, shown: number[]) => ({ session, tabs: tabsJSON(shown) });

describe('the tabs a session shows', () => {
  test("a poll's answer", () => {
    const t = new ShownTabs();
    expect(t.polled(0, ['x'], [answer('x', [1])])).toBe(true);
    expect([...t.tabs('x') ?? []]).toEqual([1]);
    expect(t.polled(10, ['x'], [answer('x', [1])])).toBe(false);
  });

  // "⌘J cleared two" (0.2, by hand): the poll still had the tab from before the switch.
  test("the app's own switch counts at once; a poll begun before it doesn't", () => {
    const t = new ShownTabs();
    t.polled(0, ['x'], [answer('x', [0])]);
    t.willShow('x', 2, 100);
    expect([...t.tabs('x') ?? []]).toEqual([2]);
    expect(t.polled(90, ['x'], [answer('x', [0])])).toBe(false);
    expect([...t.tabs('x') ?? []]).toEqual([2]);
    t.polled(110, ['x'], [answer('x', [2])]);
    expect([...t.tabs('x') ?? []]).toEqual([2]);
  });

  test('while a switch waits for the terminal to join, polls are not taken; nor those begun before it ended', () => {
    const t = new ShownTabs();
    t.willShow('x', 2, 100);
    t.switchBegan('x');
    t.switchBegan('x');
    expect(t.polled(200, ['x'], [answer('x', [0])])).toBe(false);
    t.switchEnded('x', 300);
    expect(t.polled(250, ['x'], [answer('x', [0])])).toBe(false);
    t.switchEnded('x', 400);
    expect(t.polled(350, ['x'], [answer('x', [0])])).toBe(false);
    expect(t.polled(450, ['x'], [answer('x', [2])])).toBe(false);
    expect(t.polled(500, ['x'], [answer('x', [1])])).toBe(true);
    expect([...t.tabs('x') ?? []]).toEqual([1]);
  });

  // ⇧⌘] and the rest (M7): the app doesn't know which tab it shows next.
  test('a switch to a tab it can\'t name: none counts as shown until a poll after it says', () => {
    const t = new ShownTabs();
    t.polled(0, ['x'], [answer('x', [0])]);
    t.switchBegan('x');
    t.willShowUnknown('x', 100);
    expect([...t.tabs('x') ?? ['none']]).toEqual([]);
    expect(t.polled(150, ['x'], [answer('x', [0])])).toBe(false);
    t.switchEnded('x', 200);
    expect(t.polled(180, ['x'], [answer('x', [0])])).toBe(false);
    expect([...t.tabs('x') ?? ['none']]).toEqual([]);
    expect(t.polled(250, ['x'], [answer('x', [1])])).toBe(true);
    expect([...t.tabs('x') ?? []]).toEqual([1]);
  });

  test('other sessions are taken while one switches', () => {
    const t = new ShownTabs();
    t.switchBegan('x');
    t.polled(0, ['x', 'y'], [answer('x', [0]), answer('y', [1])]);
    expect(t.tabs('x')).toBeUndefined();
    expect([...t.tabs('y') ?? []]).toEqual([1]);
  });

  test('a session that stopped running is forgotten; an answer that isn\'t the JSON clears it', () => {
    const t = new ShownTabs();
    t.polled(0, ['x', 'y'], [answer('x', [0]), answer('y', [0])]);
    expect(t.polled(1, ['y'], [{ session: 'y', tabs: 'not json' }])).toBe(true);
    expect(t.tabs('x')).toBeUndefined();
    expect(t.tabs('y')).toBeUndefined();
  });

  test("an agent's tab: by the clients' tabs, else by its own focus", () => {
    expect(tabShown(new Set([1]), { tabID: 1, focused: false })).toBe(true);
    expect(tabShown(new Set([1]), { tabID: 0, focused: true })).toBe(false);
    // A conversation in front of the terminal: no pane is on screen.
    expect(tabShown(new Set([1]), { tabID: 1, focused: true }, true)).toBe(false);
    expect(tabShown(undefined, { tabID: 0, focused: true })).toBe(true);
  });
});
