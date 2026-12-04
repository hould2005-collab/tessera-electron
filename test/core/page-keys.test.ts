// The page's keys (src/core/page-keys.ts): step 2's prefix and its modes, as the page takes them.
import { describe, expect, test } from 'vitest';
import type { KeyPress } from '../../src/core/keys';
import { findLimit, findOptions, isPrefix, mergedSteps, modeLabel, PageKeys, previewResize, type PageInput, type ResizeStep } from '../../src/core/page-keys';
import type * as L from '../../src/core/pane-layout';
import { pageSaid } from '../../src/core/pane-page';
import { intentDo, layoutNotOurs, refusedIntent } from '../../src/core/session-layout';

const key = (k: string, m: Partial<KeyPress> = {}): PageInput => ({ kind: 'key', key: { key: k, code: '', shift: false, ctrl: false, alt: false, meta: false, ...m } });
const ctrlSpace = key(' ', { code: 'Space', ctrl: true });
const text = (t: string): PageInput => ({ kind: 'text', text: t });
/** Tab 1 shown, pane 2 focused: every resize step taken. */
const all = { focus: { tab: 1, pane: 2 }, resizes: (_p: number, s: readonly ResizeStep[]) => [...s] };

/** The keys after ⌃Space: what each does, and the mode after. */
function after(i: PageInput, k = new PageKeys()) {
  k.take(ctrlSpace, all);
  return { did: k.take(i, all), mode: k.mode.kind };
}

describe('the prefix', () => {
  test('typing: every key is the program\'s, but ⌃Space, which is taken and waits for the next', () => {
    const k = new PageKeys();
    expect([k.take(text('a'), all), k.take(key('Enter'), all), k.take({ kind: 'paste', text: 'x' }, all)]).toEqual([[{ do: 'pass' }], [{ do: 'pass' }], [{ do: 'pass' }]]);
    // ⌃⇧Space and ⌥Space aren't it.
    expect([isPrefix({ key: ' ', code: 'Space', ctrl: true, shift: true, alt: false, meta: false }), isPrefix({ key: ' ', code: 'Space', ctrl: false, shift: false, alt: true, meta: false })]).toEqual([false, false]);
    expect(k.take(ctrlSpace, all)).toEqual([]);
    expect([k.mode.kind, modeLabel(k.mode)]).toEqual(['prefix', '⌃Space']);
  });

  test.each([
    ['c', { kind: 'newTab' }], ['n', { kind: 'tabBeside', way: 'next' }], ['p', { kind: 'tabBeside', way: 'previous' }],
    ['%', { kind: 'split', dir: 'right' }], ['"', { kind: 'split', dir: 'down' }], ['o', { kind: 'nextPane' }], ['z', { kind: 'zoom' }],
    ['{', { kind: 'move', way: 'back' }], ['}', { kind: 'move', way: 'on' }], ['!', { kind: 'break' }],
    ['h', { kind: 'focus', dir: 'left' }], ['j', { kind: 'focus', dir: 'down' }], ['k', { kind: 'focus', dir: 'up' }], ['l', { kind: 'focus', dir: 'right' }],
    ['1', { kind: 'tab', place: 1 }], ['9', { kind: 'tab', place: 9 }],
  ])('then %s: one move, and back to typing', (t, intent) => {
    expect(after(text(t))).toEqual({ did: [{ do: 'intent', intent }], mode: 'typing' });
  });

  test('then an arrow: the pane that way; with a modifier, nothing', () => {
    expect(after(key('ArrowUp'))).toEqual({ did: [{ do: 'intent', intent: { kind: 'focus', dir: 'up' } }], mode: 'typing' });
    expect(after(key('ArrowUp', { shift: true }))).toEqual({ did: [], mode: 'typing' });
  });

  test('twice: NUL to the program', () => {
    expect(after(ctrlSpace)).toEqual({ did: [{ do: 'write', data: '\0' }], mode: 'typing' });
  });

  test('a held ⌃Space is one press: its repeats write nothing and keep the prefix', () => {
    const k = new PageKeys();
    const held = key(' ', { code: 'Space', ctrl: true, repeat: true });
    k.take(ctrlSpace, all);
    expect([k.take(held, all), k.take(held, all), k.mode.kind]).toEqual([[], [], 'prefix']);
    // After NUL too.
    k.take(ctrlSpace, all);
    expect([k.take(held, all), k.mode.kind]).toEqual([[], 'typing']);
  });

  test("before the layout is known, the moves are said (and refused there), but no mode starts: nothing would show it", () => {
    const none = { ...all, focus: null };
    for (const c of [',', '[', 'r']) {
      const k = new PageKeys();
      k.take(ctrlSpace, none);
      expect([k.take(text(c), none), k.mode.kind]).toEqual([[], 'typing']);
    }
    const k = new PageKeys();
    k.take(ctrlSpace, none);
    expect(k.take(text('%'), none)).toEqual([{ do: 'intent', intent: { kind: 'split', dir: 'right' } }]);
  });

  test("anything else leaves it, and isn't written: a key it doesn't know, 0, an input method's word, a paste, Return, Esc", () => {
    for (const i of [text('x'), text('0'), text('あい'), { kind: 'paste', text: 'ls' } as const, key('Enter'), key('Escape'), key('Tab')]) {
      expect(after(i)).toEqual({ did: [], mode: 'typing' });
    }
    // An emoji is one character, and not a key of its.
    expect(after(text('👍🏽'))).toEqual({ did: [], mode: 'typing' });
  });
});

describe('rename', () => {
  test("',' starts it with no name, as zellij's did; typing and pasting add to it, Backspace takes a character off", () => {
    const k = new PageKeys();
    expect(after(text(','), k)).toEqual({ did: [], mode: 'rename' });
    expect(modeLabel(k.mode)).toBe('Rename');
    k.take(text('logs'), all);
    k.take({ kind: 'paste', text: ' and\nmore' }, all);
    k.take(text('👨‍👩‍👧'), all);
    expect(k.mode).toEqual({ kind: 'rename', tab: 1, draft: 'logs and more👨‍👩‍👧' });
    k.take(key('Backspace'), all);
    k.take(key('Backspace'), all);
    expect(k.mode).toEqual({ kind: 'rename', tab: 1, draft: 'logs and mor' });
    // Other keys do nothing here.
    expect(k.take(key('ArrowLeft'), all)).toEqual([]);
    // The tab it began on, named.
    expect(k.take(key('Enter'), all)).toEqual([{ do: 'intent', intent: { kind: 'rename', tab: 1, name: 'logs and mor' } }]);
    expect(k.mode.kind).toBe('typing');
  });

  test('Esc keeps the name there; ⌃C takes the one typed, as Return does; a draft is at most 256 characters', () => {
    const k = new PageKeys();
    after(text(','), k);
    k.take(text('x'), all);
    expect([k.take(key('Escape'), all), k.mode.kind]).toEqual([[], 'typing']);
    after(text(','), k);
    k.take(text('y'.repeat(300)), all);
    expect(k.take(key('c', { ctrl: true }), all)).toEqual([{ do: 'intent', intent: { kind: 'rename', tab: 1, name: 'y'.repeat(256) } }]);
    // Cut at a whole character: no half of a pair.
    after(text(','), k);
    k.take(text(`${'y'.repeat(255)}👍`), all);
    expect(k.mode).toEqual({ kind: 'rename', tab: 1, draft: 'y'.repeat(255) });
  });

  test('the shown tab changing (a click on another, another Mac, its last pane ending) ends it, and its name is not given to another', () => {
    const k = new PageKeys();
    after(text(','), k);
    k.take(text('x'), all);
    // Another pane of the same tab: still renaming.
    expect([k.follow({ tab: 1, pane: 3 }), k.mode.kind]).toEqual([null, 'rename']);
    expect(k.follow({ tab: 4, pane: 5 })).toEqual({ kind: 'rename', tab: 1, draft: 'x' });
    expect(k.mode.kind).toBe('typing');
    // The prefix waits wherever the focus goes.
    k.take(ctrlSpace, all);
    expect([k.follow(null), k.mode.kind]).toEqual([null, 'prefix']);
  });
});

describe('scroll mode', () => {
  test("'[': the arrows, the page keys, Home and End, j k g G move the view; nothing is typed", () => {
    const k = new PageKeys();
    expect(after(text('['), k)).toEqual({ did: [], mode: 'scroll' });
    expect(k.mode).toEqual({ kind: 'scroll', pane: 2 });
    expect(modeLabel(k.mode)).toBe('Scroll');
    expect([key('ArrowUp'), key('ArrowDown'), key('PageUp'), key('PageDown'), key('Home'), key('End'), text('k'), text('j'), text('g'), text('G')].map((i) => k.take(i, all))).toEqual([
      [{ do: 'scroll', lines: -1 }], [{ do: 'scroll', lines: 1 }], [{ do: 'scroll', pages: -1 }], [{ do: 'scroll', pages: 1 }],
      [{ do: 'scroll', to: 'top' }], [{ do: 'scroll', to: 'bottom' }], [{ do: 'scroll', lines: -1 }], [{ do: 'scroll', lines: 1 }],
      [{ do: 'scroll', to: 'top' }], [{ do: 'scroll', to: 'bottom' }],
    ]);
    expect([k.take(text('x'), all), k.take({ kind: 'paste', text: 'rm -rf' }, all), k.take(key('ArrowUp', { shift: true }), all)]).toEqual([[], [], []]);
    expect(k.mode.kind).toBe('scroll');
  });

  test.each([[text('q')], [key('Escape')], [key('Enter')], [key('c', { ctrl: true })]])('%j leaves it, at the bottom', (i) => {
    const k = new PageKeys();
    after(text('['), k);
    expect([k.take(i, all), k.mode.kind]).toEqual([[{ do: 'scroll', to: 'bottom' }], 'typing']);
  });

  test('another pane focused ends it: the page takes the pane it was on back down', () => {
    const k = new PageKeys();
    after(text('['), k);
    expect(k.follow({ tab: 1, pane: 2 })).toBeNull();
    expect([k.follow({ tab: 1, pane: 3 }), k.mode.kind]).toEqual([{ kind: 'scroll', pane: 2 }, 'typing']);
  });
});

describe("scroll mode's search", () => {
  /** In scroll mode on pane 2. */
  const scrolling = () => { const k = new PageKeys(); after(text('['), k); return k; };
  const typed = (k: PageKeys, t: string) => { for (const c of Array.from(t)) k.take(text(c), all); };

  test("'/' types a query in the bar; Return looks up for it from the bottom, and n and N go on up and back down", () => {
    const k = scrolling();
    // No query yet: n and N do nothing.
    expect([k.take(text('n'), all), k.take(text('N'), all)]).toEqual([[], []]);
    k.take(text('/'), all);
    typed(k, 'needle');
    expect([k.mode, modeLabel(k.mode)]).toEqual([{ kind: 'search', pane: 2, draft: 'needle' }, '/needle']);
    // Typed, not the scroll keys': j and G are the query's.
    k.take(key('Backspace'), all);
    typed(k, 'G');
    expect(modeLabel(k.mode)).toBe('/needlG');
    k.take(key('Backspace'), all);
    typed(k, 'e');
    // A search typed starts from the bottom; n and N from the match shown.
    expect(k.take(key('Enter'), all)).toEqual([{ do: 'find', query: 'needle', back: true, fresh: true }]);
    expect(k.mode).toEqual({ kind: 'scroll', pane: 2, query: 'needle' });
    expect([k.take(text('n'), all), k.take(text('N'), all), k.take(text('k'), all)]).toEqual([
      [{ do: 'find', query: 'needle', back: true, fresh: false }], [{ do: 'find', query: 'needle', back: false, fresh: false }], [{ do: 'scroll', lines: -1 }],
    ]);
  });

  test('the bar: the query and where it is among the matches', () => {
    const m = { kind: 'scroll' as const, pane: 2, query: 'x' };
    expect([modeLabel(m), modeLabel(m, { index: 1, count: 3 }), modeLabel(m, { index: -1, count: 0 })]).toEqual(['Scroll /x', 'Scroll /x · 2 of 3', 'Scroll /x · no match']);
    // The marks' limit: past it, more than that; under it, the match shown not among those
    // counted (the scrollback moved since), only how many.
    expect([modeLabel(m, { index: -1, count: findLimit }), modeLabel(m, { index: 4, count: findLimit }), modeLabel(m, { index: -1, count: 3 }), modeLabel(m, { index: -1, count: 1 })]).toEqual([
      'Scroll /x · 1000+ matches', 'Scroll /x · 5 of 1000+', 'Scroll /x · 3 matches', 'Scroll /x · 1 match',
    ]);
  });

  test('Esc, Return with nothing typed, or Backspace with nothing left, goes back to scroll mode with the search before; ⌃C leaves, and the marks go', () => {
    const k = scrolling();
    k.take(text('/'), all);
    expect([k.take(key('Enter'), all), k.mode]).toEqual([[], { kind: 'scroll', pane: 2 }]);
    k.take(text('/'), all);
    typed(k, 'one');
    k.take(key('Enter'), all);
    k.take(text('/'), all);
    typed(k, 'two');
    expect([k.take(key('Escape'), all), k.mode]).toEqual([[], { kind: 'scroll', pane: 2, query: 'one' }]);
    k.take(text('/'), all);
    typed(k, 't');
    k.take(key('Backspace'), all);
    expect(k.mode.kind).toBe('search');
    expect([k.take(key('Backspace'), all), k.mode]).toEqual([[], { kind: 'scroll', pane: 2, query: 'one' }]);
    k.take(text('/'), all);
    expect([k.take(key('c', { ctrl: true }), all), k.mode.kind]).toEqual([[{ do: 'scroll', to: 'bottom' }, { do: 'unfind' }], 'typing']);
  });

  test.each([[text('q')], [key('Escape')], [key('Enter')], [key('c', { ctrl: true })]])('%j after a search leaves at the bottom, and the marks go', (i) => {
    const k = scrolling();
    k.take(text('/'), all);
    typed(k, 'x');
    k.take(key('Enter'), all);
    expect([k.take(i, all), k.mode.kind]).toEqual([[{ do: 'scroll', to: 'bottom' }, { do: 'unfind' }], 'typing']);
  });

  test("a paste is the query's, on one line; another pane focused ends the search; the case counts only with a capital", () => {
    const k = scrolling();
    k.take(text('/'), all);
    k.take({ kind: 'paste', text: 'a\nb' }, all);
    expect(modeLabel(k.mode)).toBe('/a b');
    expect([k.follow({ tab: 1, pane: 3 }), k.mode.kind]).toEqual([{ kind: 'search', pane: 2, draft: 'a b' }, 'typing']);
    expect([findOptions('needle').caseSensitive, findOptions('Needle').caseSensitive, findOptions('日本').caseSensitive]).toEqual([false, true, false]);
  });
});

describe('resize mode', () => {
  const row: L.Layout = { tabs: [{ id: 1, name: '', root: { axis: 'row', parts: [{ share: 1, node: { pane: 1 } }, { share: 1, node: { pane: 2 } }] }, zoomed: null }], focus: null };
  const area = { cols: 100, rows: 30 };

  test("'r': the arrows and h j k l move the focused pane's border on the page; Return or Esc writes them once, merged", () => {
    const k = new PageKeys();
    expect(after(text('r'), k)).toEqual({ did: [], mode: 'resize' });
    expect(modeLabel(k.mode)).toBe('Resize');
    for (const i of [key('ArrowRight'), key('ArrowRight'), text('l'), key('ArrowLeft'), text('j'), text('x'), key('Tab')]) expect(k.take(i, all)).toEqual([]);
    expect(k.mode).toEqual({ kind: 'resize', pane: 2, steps: [{ dir: 'right', cells: 1 }, { dir: 'right', cells: 1 }, { dir: 'right', cells: 1 }, { dir: 'left', cells: 1 }, { dir: 'down', cells: 1 }] });
    // On the pane it began on.
    expect(k.take(key('Enter'), all)).toEqual([{ do: 'intent', intent: { kind: 'resizes', pane: 2, steps: [{ dir: 'right', cells: 3 }, { dir: 'left', cells: 1 }, { dir: 'down', cells: 1 }] } }]);
    expect(k.mode.kind).toBe('typing');
    // None made: nothing written.
    after(text('r'), k);
    expect(k.take(key('Escape'), all)).toEqual([]);
  });

  test('a step the layout refuses is dropped as it is made, so the page shows what will be written', () => {
    const f = { tab: 1, pane: 1 };
    const keep = { focus: f, resizes: (_p: number, s: readonly ResizeStep[]) => previewResize(row, f, s, area).steps };
    const k = new PageKeys();
    k.take(ctrlSpace, keep);
    k.take(text('r'), keep);
    // Pane 1 has no border up or down; right moves the line between 1 and 2.
    for (const i of [key('ArrowUp'), key('ArrowRight'), key('ArrowDown')]) k.take(i, keep);
    expect(k.mode).toEqual({ kind: 'resize', pane: 1, steps: [{ dir: 'right', cells: 1 }] });
    const p = previewResize(row, f, [{ dir: 'right', cells: 39 }, { dir: 'right', cells: 5 }], area);
    // The second would leave pane 2 under 10 columns.
    expect(p.steps).toEqual([{ dir: 'right', cells: 39 }]);
    expect(mergedSteps([{ dir: 'up', cells: 1 }, { dir: 'up', cells: 2 }, { dir: 'left', cells: 1 }, { dir: 'up', cells: 1 }])).toEqual([{ dir: 'up', cells: 3 }, { dir: 'left', cells: 1 }, { dir: 'up', cells: 1 }]);
  });

  test('no more steps than are written at once: past them, a step is not made', () => {
    const k = new PageKeys();
    after(text('r'), k);
    // Back and forth: each a step of its own, merged or not.
    for (let n = 0; n < 300; n++) k.take(key(n % 2 === 0 ? 'ArrowRight' : 'ArrowLeft'), all);
    const m = k.mode;
    expect(m.kind === 'resize' && mergedSteps(m.steps).length).toBe(256);
    const did = k.take(key('Enter'), all)[0];
    expect(did?.do === 'intent' && pageSaid({ kind: 'intent', intent: did.intent })).not.toBeNull();
  });

  test('another pane focused ends it, and its steps are dropped, not made on that pane', () => {
    const k = new PageKeys();
    after(text('r'), k);
    k.take(key('ArrowRight'), all);
    expect([k.follow({ tab: 1, pane: 3 }), k.mode.kind]).toEqual([{ kind: 'resize', pane: 2, steps: [{ dir: 'right', cells: 1 }] }, 'typing']);
  });

  test('written once: the steps in one layout, on the pane they began on, the focus left as it is', () => {
    const d = intentDo({ kind: 'resizes', pane: 1, steps: [{ dir: 'right', cells: 10 }, { dir: 'up', cells: 1 }, { dir: 'left', cells: 4 }] }, row, { tab: 1, pane: 2 }, area, () => undefined);
    if (d.do !== 'layout') throw new Error(d.do);
    const c = d.intent(row);
    expect(c.ok && c.focus).toBeNull();
    expect(c.ok && c.layout.tabs[0]?.root).toMatchObject({ parts: [{ share: 1.12 }, { share: 0.88 }] });
    // None that applies: nothing. A pane gone: nothing, and nothing to say.
    expect(intentDo({ kind: 'resizes', pane: 1, steps: [{ dir: 'up', cells: 1 }] }, row, { tab: 1, pane: 1 }, area, () => undefined)).toEqual({ do: 'none', why: '' });
    expect(intentDo({ kind: 'resizes', pane: 9, steps: [{ dir: 'right', cells: 1 }] }, row, { tab: 1, pane: 1 }, area, () => undefined)).toEqual({ do: 'none', why: 'gone' });
    expect(refusedIntent('gone').note).toBeNull();
  });

  test('a rename names the tab it began on, wherever the focus is now, and leaves the focus', () => {
    const two: L.Layout = { tabs: [...row.tabs, { id: 7, name: 'b', root: { pane: 3 }, zoomed: null }], focus: null };
    const d = intentDo({ kind: 'rename', tab: 1, name: 'logs' }, two, { tab: 7, pane: 3 }, area, () => undefined);
    if (d.do !== 'layout') throw new Error(d.do);
    const c = d.intent(two);
    expect(c.ok && [c.layout.tabs.map((t) => t.name), c.focus]).toEqual([['logs', 'b'], null]);
    expect(intentDo({ kind: 'rename', tab: 9, name: 'x' }, two, { tab: 7, pane: 3 }, area, () => undefined)).toEqual({ do: 'none', why: 'gone' });
    expect(pageSaid({ kind: 'intent', intent: { kind: 'rename', name: 'x' } })).toBeNull();
  });

  test("the page's resizes, checked", () => {
    expect(pageSaid({ kind: 'intent', intent: { kind: 'resizes', pane: 2, steps: [{ dir: 'left', cells: 2, x: 1 }] } })).toEqual({ kind: 'intent', intent: { kind: 'resizes', pane: 2, steps: [{ dir: 'left', cells: 2 }] } });
    for (const steps of [[], [{ dir: 'in', cells: 1 }], [{ dir: 'left', cells: 0 }], [null], 'x', Array.from({ length: 257 }, () => ({ dir: 'up', cells: 1 }))]) {
      expect(pageSaid({ kind: 'intent', intent: { kind: 'resizes', pane: 2, steps } })).toBeNull();
    }
    expect(pageSaid({ kind: 'intent', intent: { kind: 'resizes', steps: [{ dir: 'left', cells: 2 }] } })).toBeNull();
  });
});

describe('a refused intent, for the person', () => {
  test('a ⌘ move says why; the page says what is worth saying', () => {
    expect(refusedIntent('too small')).toEqual({ reason: 'too small', note: 'No room for that here.' });
    expect(refusedIntent(layoutNotOurs).reason).toBe("its layout is a newer Tessera's");
    expect(refusedIntent('no page')).toEqual({ reason: "its terminal isn't open yet", note: null });
    expect(refusedIntent('no focus')).toEqual({ reason: 'no focus', note: null });
  });
});
