// When a path's hover preview comes up and goes (src/core/hover-rest.ts), and where its card
// goes: the rules zellij's page has in its shim, for the app's own page.
import { describe, expect, test } from 'vitest';
import type { PreviewMode } from '../../src/core/path-preview';
import { cardPlace, HoverRest, linkHint, quietMs, stillMs, type PointerMove } from '../../src/core/hover-rest';

const make = (mode: PreviewMode = 'automatic') => {
  const clock = { ms: 1000, mode };
  const h = new HoverRest(() => clock.mode, () => clock.ms);
  const at = (word: string | null, x = 10, y = 10, o: Partial<PointerMove> = {}) => h.move({ word, x, y, alt: false, held: false, ...o });
  return { h, clock, at };
};
const hide = { do: 'hide' }, show = { do: 'show' }, wait = (ms: number) => ({ do: 'wait', ms });

describe('automatic', () => {
  test('still on a word for a moment: shown; moves of 3 px don\'t count, more wait again; another word hides first', () => {
    const { h, at } = make();
    expect(at('a.md')).toEqual([hide, wait(stillMs)]);
    expect(at('a.md', 12, 11)).toEqual([]);
    expect(at('a.md', 20, 10)).toEqual([wait(stillMs)]);
    expect(h.due(false)).toEqual([show]);
    h.drawn();
    // Drawn: moving on it changes nothing, and a late wait shows nothing more.
    expect([at('a.md', 40, 10), h.due(false)]).toEqual([[], []]);
    expect(at('b.md', 50, 10)).toEqual([hide, wait(stillMs)]);
    expect(at(null, 60, 10)).toEqual([hide]);
    expect(h.due(false)).toEqual([]);
  });

  test('not over a selection, nor while a button is held', () => {
    const { h, at } = make();
    at('a.md');
    expect(h.due(true)).toEqual([]);
    expect(at('a.md', 30, 10, { held: true })).toEqual([hide]);
    expect(h.due(false)).toEqual([]);
  });

  test('a key, a click or a scroll hides it, and none comes for a moment; the pointer moved again starts the wait', () => {
    const { h, clock, at } = make();
    at('a.md');
    h.due(false);
    h.drawn();
    expect(h.quiet()).toEqual([hide]);
    // Typing with the pointer parked on a word: nothing.
    expect(h.due(false)).toEqual([]);
    expect(at('a.md', 11, 10)).toEqual([hide, wait(stillMs)]);
    clock.ms += 100;
    expect(h.due(false)).toEqual([wait(quietMs - 100)]);
    clock.ms += quietMs;
    expect(h.due(false)).toEqual([show]);
  });

  test('the word under the card changes (new output, another screen): it goes', () => {
    const { h, at } = make();
    at('a.md');
    expect(h.under('b.md')).toEqual([]);
    h.due(false);
    h.drawn();
    expect(h.under('a.md')).toEqual([]);
    expect(h.under('b.md')).toEqual([hide]);
    expect(h.under(null)).toEqual([]);
  });
});

describe('⌥, and the other modes', () => {
  test('⌥ shows the word under the pointer at once, in any mode but off; held, it repeats nothing', () => {
    for (const mode of ['automatic', 'option'] as const) {
      const { h, at } = make(mode);
      expect(h.option(true)).toEqual([]);
      at('a.md');
      expect([h.option(true, true), h.option(true)]).toEqual([[], [show]]);
      // Moved onto a word with ⌥ held: at once.
      expect(at('b.md', 30, 10, { alt: true })).toEqual([hide, show]);
    }
    const { h, at } = make('off');
    at('a.md');
    expect([h.option(true), at('a.md', 30, 10, { alt: true })]).toEqual([[], []]);
  });

  test('option: nothing comes by itself, and letting ⌥ go hides it; in automatic it stays', () => {
    const { h, at } = make('option');
    expect(at('a.md')).toEqual([hide]);
    expect(h.due(false)).toEqual([]);
    h.option(true);
    h.drawn();
    expect(h.option(false)).toEqual([hide]);
    const auto = make();
    auto.at('a.md');
    auto.h.option(true);
    auto.h.drawn();
    expect(auto.h.option(false)).toEqual([]);
  });

  test('after a key, ⌥ still shows the word the pointer is on; not once the pointer has left the page', () => {
    const { h, at } = make();
    at('a.md');
    h.quiet();
    expect(h.option(true)).toEqual([show]);
    h.drawn();
    // The card's word is the pointer's: its own redraw keeps it.
    expect(h.under('a.md')).toEqual([]);
    expect(h.left()).toEqual([hide]);
    expect(h.option(true)).toEqual([]);
    // The window let go, or the mode changed: hidden, the pointer still where it was.
    at('b.md');
    expect([h.stop(), h.option(true)]).toEqual([[hide], [show]]);
  });
});

test("the card: under the word's row, or over it when there is no room under; inside the window", () => {
  const word = { left: 100, top: 200, bottom: 216 }, win = { w: 800, h: 600 };
  expect(cardPlace(word, { w: 300, h: 100 }, win)).toEqual({ left: 100, top: 220 });
  expect(cardPlace({ ...word, top: 500, bottom: 516 }, { w: 300, h: 100 }, win)).toEqual({ left: 100, top: 396 });
  // No room either way: under it, from the top's margin at most.
  expect(cardPlace({ left: 700, top: 50, bottom: 66 }, { w: 300, h: 590 }, win)).toEqual({ left: 492, top: 70 });
  expect(cardPlace({ left: 2, top: 0, bottom: 0 }, { w: 300, h: 10 }, win)).toEqual({ left: 8, top: 8 });
  expect(linkHint('https://example.test/')).toBe('Click to open https://example.test/');
});
