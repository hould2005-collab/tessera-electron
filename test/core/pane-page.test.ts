// The panes page's decisions (src/core/pane-page.ts): what it does with each event at its place
// in the output, when it answers a program, what it tells main, and the bytes of a key.
import { describe, expect, test } from 'vitest';
import type { KeyPress } from '../../src/core/keys';
import { binaryBytes, KittyKeys, PageEnds, pageLine, pageSaid, paneKeyBytes, PaneView, panesNavigation, stripTexts, usablePane, wrongPage } from '../../src/core/pane-page';

const live = (driver: boolean, redraw = false) => ({ kind: 'live' as const, cols: 90, rows: 30, driver, redraw, trimmed: false });

describe('the page, event by event', () => {
  test('a replay starts from nothing; during it the sizes are hold\'s, nothing is answered, and typing still passes', () => {
    const v = new PaneView();
    expect(v.apply({ kind: 'replay', gen: 1 })).toEqual([{ do: 'reset' }, { do: 'strip' }]);
    expect(v.apply({ kind: 'size', cols: 80, rows: 24 })).toEqual([{ do: 'resize', cols: 80, rows: 24 }]);
    expect([v.replaying, v.answers, v.sizeIsOwn, v.fits]).toEqual([true, false, false, false]);
    // A key is the person's and is kept for after; an answer or a mouse report is about old output.
    expect([v.passes(true), v.passes(false)]).toEqual([true, false]);
  });

  test("live as the pane's driver: the view's own size, hold's echo of it passed over, and the program answered", () => {
    const v = new PaneView();
    v.apply({ kind: 'replay', gen: 1 });
    expect(v.apply(live(true))).toEqual([{ do: 'fit' }]);
    expect([v.replaying, v.answers, v.passes(true), v.passes(false)]).toEqual([false, true, true, true]);
    expect(v.apply({ kind: 'size', cols: 80, rows: 24 })).toEqual([]);
  });

  test("live where another terminal has the pane: that one's sizes, and no answers; taking it back fits", () => {
    const v = new PaneView();
    v.apply({ kind: 'replay', gen: 1 });
    expect(v.apply(live(false))).toEqual([{ do: 'resize', cols: 90, rows: 30 }]);
    expect(v.answers).toBe(false);
    expect(v.apply({ kind: 'size', cols: 100, rows: 40 })).toEqual([{ do: 'resize', cols: 100, rows: 40 }]);
    // A click's report still goes: it takes the pane, as a key does.
    expect(v.passes(false)).toBe(true);
    expect(v.apply({ kind: 'driver', on: true })).toEqual([{ do: 'fit' }]);
    expect(v.answers).toBe(true);
    expect(v.apply({ kind: 'driver', on: false })).toEqual([]);
    expect(v.answers).toBe(false);
  });

  test('hold says the pane is this terminal\'s before the replay: nothing is fitted until it ends', () => {
    const v = new PaneView();
    v.apply({ kind: 'replay', gen: 1 });
    expect(v.apply({ kind: 'driver', on: true })).toEqual([]);
    expect(v.answers).toBe(false);
  });

  test('a forced redraw is noted, and forgotten at the next replay', () => {
    const v = new PaneView();
    v.apply({ kind: 'replay', gen: 1 });
    v.apply(live(true, true));
    expect(v.redraw).toBe(true);
    v.apply({ kind: 'replay', gen: 1 });
    expect(v.redraw).toBe(false);
  });

  test('the program ended: its status under its output, said to main once drawn, and Return closes', () => {
    const v = new PaneView();
    v.apply({ kind: 'replay', gen: 1 });
    v.apply(live(true));
    expect([v.strip, v.closes]).toEqual([null, false]);
    expect(v.apply({ kind: 'ended', status: 3 })).toEqual([{ do: 'strip' }, { do: 'endShown', gen: 1 }]);
    expect([v.strip, v.closes, v.answers, v.passes(true), v.passes(false)]).toEqual([stripTexts.ended(3), true, false, false, false]);
    // Nobody sizes it now: it fits the room the line under it leaves.
    expect([v.fits, v.sizeIsOwn]).toEqual([true, false]);
    expect(v.apply({ kind: 'size', cols: 80, rows: 24 })).toEqual([]);
    // Seen, the pane goes: the status stays on screen.
    expect(v.apply({ kind: 'gone' })).toEqual([{ do: 'strip' }]);
    expect(v.strip).toBe('Ended with status 3. Return closes it.');
    expect(stripTexts.ended(0)).toBe('Ended. Return closes it.');
  });

  test('the session went with no end told (killed elsewhere)', () => {
    const v = new PaneView();
    v.apply({ kind: 'replay', gen: 1 });
    v.apply(live(true));
    v.apply({ kind: 'gone' });
    expect([v.strip, v.closes, v.passes(true)]).toEqual(['This session has ended. Return closes it.', true, false]);
  });

  test('no link: the page says why, keeps what it shows, and the next replay clears the line', () => {
    const v = new PaneView();
    expect(v.apply({ kind: 'waiting', text: "hold isn't answering on box yet." })).toEqual([{ do: 'strip' }]);
    expect([v.strip, v.closes, v.answers, v.fits]).toEqual(["hold isn't answering on box yet.", false, false, false]);
    v.apply({ kind: 'replay', gen: 1 });
    v.apply(live(true));
    v.apply({ kind: 'waiting', text: 'Connecting to box…' });
    expect([v.strip, v.answers, v.sizeIsOwn]).toEqual(['Connecting to box…', false, false]);
    v.apply({ kind: 'replay', gen: 1 });
    expect(v.strip).toBeNull();
  });

  test('a refusal is a note over the terminal for a while, which takes no room from it', () => {
    const v = new PaneView();
    v.apply({ kind: 'replay', gen: 1 });
    v.apply({ kind: 'live', cols: 80, rows: 24, driver: true, redraw: false, trimmed: false });
    expect(v.apply({ kind: 'refused', what: 'input', why: 'too long', text: 'Too long to paste at once.' })).toEqual([{ do: 'strip' }, { do: 'note' }]);
    expect([v.strip, v.stripOver, v.sizeIsOwn]).toEqual(['Too long to paste at once.', true, true]);
    expect(v.noteDone()).toEqual([{ do: 'strip' }]);
    expect(v.strip).toBeNull();
  });

  test("the line while it waits lies over the terminal, whose size stays the pane's; an end's line is under it", () => {
    const v = new PaneView();
    v.apply({ kind: 'replay', gen: 1 });
    v.apply({ kind: 'live', cols: 80, rows: 24, driver: false, redraw: false, trimmed: false });
    v.apply({ kind: 'waiting', text: 'Connecting to hold on box.' });
    // Neither fitted to the view nor made smaller: nothing is resized at a reconnect.
    expect([v.strip, v.stripOver, v.fits]).toEqual(['Connecting to hold on box.', true, false]);
    v.apply({ kind: 'replay', gen: 2 });
    v.apply({ kind: 'live', cols: 80, rows: 24, driver: true, redraw: false, trimmed: false });
    expect(v.apply({ kind: 'ended', status: 0 })).toEqual([{ do: 'strip' }, { do: 'endShown', gen: 2 }]);
    expect([v.stripOver, v.fits]).toEqual([false, true]);
  });

  test("a hidden tab's terminal draws at hold's size and still answers while it drives; shown again, it fits", () => {
    const v = new PaneView();
    expect(v.setHidden(true)).toEqual([]);
    v.apply({ kind: 'replay', gen: 1 });
    // Live as a standby nobody else drives: hold's size, and the program answered.
    expect(v.apply(live(true))).toEqual([{ do: 'resize', cols: 90, rows: 30 }]);
    expect([v.answers, v.sizeIsOwn, v.fits]).toEqual([true, false, false]);
    expect(v.apply({ kind: 'size', cols: 80, rows: 24 })).toEqual([{ do: 'resize', cols: 80, rows: 24 }]);
    expect(v.setHidden(false)).toEqual([{ do: 'fit' }]);
    expect(v.setHidden(false)).toEqual([]);
    // Hidden again: it keeps the size it has, which its pane keeps.
    expect(v.setHidden(true)).toEqual([]);
    expect(v.apply({ kind: 'driver', on: true })).toEqual([]);
    // Ended while hidden: the line under it waits for it to be shown, and fits then.
    expect(v.apply({ kind: 'ended', status: 1 })).toEqual([{ do: 'strip' }, { do: 'endShown', gen: 1 }]);
    expect(v.fits).toBe(false);
    expect(v.setHidden(false)).toEqual([{ do: 'fit' }]);
  });

  test('a view made for the other kind of page is made again once its session is listed', () => {
    // Made while the name wasn't listed, as a new session's page; the list gives it to hold.
    expect(wrongPage('page', true, 'panes')).toBe(true);
    expect(wrongPage('panes', true, 'page')).toBe(true);
    expect(wrongPage('panes', true, 'panes')).toBe(false);
    // Not listed: the guess may be as wrong as the first. No view to be had now: it stays.
    expect(wrongPage('page', false, 'panes')).toBe(false);
    expect(wrongPage('panes', true, null)).toBe(false);
  });
});

describe('what the page tells main, checked', () => {
  test('each message as itself', () => {
    expect(pageSaid({ kind: 'ready', cols: 80, rows: 24 })).toEqual({ kind: 'ready', cols: 80, rows: 24 });
    expect(pageSaid({ kind: 'resize', cols: 10, rows: 65535, more: 1 })).toEqual({ kind: 'resize', cols: 10, rows: 65535 });
    expect(pageSaid({ kind: 'typed', pane: 1, data: 'ls\r' })).toEqual({ kind: 'typed', pane: 1, data: 'ls\r', binary: false, answer: false });
    expect(pageSaid({ kind: 'typed', pane: 3, data: '\x1b[M !!', binary: true, answer: true })).toEqual({ kind: 'typed', pane: 3, data: '\x1b[M !!', binary: true, answer: true });
    expect(pageSaid({ kind: 'drawn', pane: 1, bytes: 4096 })).toEqual({ kind: 'drawn', pane: 1, bytes: 4096 });
    expect(pageSaid({ kind: 'modes', pane: 1, bracketed: true })).toEqual({ kind: 'modes', pane: 1, bracketed: true, appCursor: false });
    expect(pageSaid({ kind: 'modes', pane: 2, appCursor: true })).toEqual({ kind: 'modes', pane: 2, bracketed: false, appCursor: true });
    expect([pageSaid({ kind: 'endShown', pane: 1, gen: 2 }), pageSaid({ kind: 'close', pane: 0 })]).toEqual([{ kind: 'endShown', pane: 1, gen: 2 }, { kind: 'close', pane: 0 }]);
    expect(pageSaid({ kind: 'intent', intent: { kind: 'focusPane', pane: 2 } })).toEqual({ kind: 'intent', intent: { kind: 'focusPane', pane: 2 } });
    expect(pageSaid({ kind: 'intent', intent: { kind: 'resize', dir: 'left', cells: 3, pane: 4, more: 1 } })).toEqual({ kind: 'intent', intent: { kind: 'resize', dir: 'left', cells: 3, pane: 4 } });
    expect(pageSaid({ kind: 'intent', intent: { kind: 'tab', place: 2 } })).toEqual({ kind: 'intent', intent: { kind: 'tab', place: 2 } });
  });
  test.each([
    null, 'ready', {}, { kind: 'other' },
    { kind: 'ready', cols: 0, rows: 24 }, { kind: 'ready', cols: 2, rows: 1 }, { kind: 'resize', cols: 80, rows: 2 }, { kind: 'resize', cols: 9, rows: 24 }, { kind: 'ready', cols: 80.5, rows: 24 }, { kind: 'resize', cols: 80, rows: 65536 }, { kind: 'resize', cols: '80', rows: 24 },
    { kind: 'typed', pane: 1, data: '' }, { kind: 'typed', pane: 1, data: 7 }, { kind: 'typed', pane: 1, data: 'x'.repeat((8 << 20) + 1) }, { kind: 'typed', data: 'ls' }, { kind: 'typed', pane: -1, data: 'ls' },
    { kind: 'endShown', pane: 1 }, { kind: 'endShown', pane: 1, gen: 0 }, { kind: 'endShown', pane: 1, gen: '1' }, { kind: 'endShown', gen: 1 },
    { kind: 'drawn', pane: 1, bytes: 0 }, { kind: 'drawn', pane: 1, bytes: -5 }, { kind: 'drawn', pane: 1, bytes: 1.5 }, { kind: 'drawn', pane: 1, bytes: '9' }, { kind: 'drawn', pane: 1.5, bytes: 9 },
    { kind: 'modes' }, { kind: 'close' }, { kind: 'close', pane: 2 ** 32 },
    { kind: 'intent' }, { kind: 'intent', intent: { kind: 'resize', dir: 'in', cells: 1 } }, { kind: 'intent', intent: { kind: 'resize', dir: 'up', cells: 0 } },
    { kind: 'intent', intent: { kind: 'resize', dir: 'up', cells: 1, pane: 'x' } }, { kind: 'intent', intent: { kind: 'tab', place: 0 } }, { kind: 'intent', intent: { kind: 'split', dir: 'left' } },
    { kind: 'intent', intent: { kind: 'rename', tab: 1, name: 'x'.repeat(1025) } }, { kind: 'intent', intent: { kind: 'focusPane' } },
  ])('not taken: %j', (body) => { expect(pageSaid(body)).toBeNull(); });

  test("a page not laid out yet measures a line of two columns: that is no size for a pane", () => {
    expect([{ cols: 2, rows: 1 }, { cols: 10, rows: 3 }, { cols: 128, rows: 44 }, { cols: NaN, rows: 24 }, { cols: 80, rows: Infinity }].map(usablePane))
      .toEqual([false, true, true, false, false]);
  });

  test("the session's only pane: its end, once on screen, is seen; Return then closes the view", () => {
    const e = new PageEnds();
    e.layout([1]);
    expect(e.close(1)).toEqual({ do: 'none' });
    e.paneEnded(1);
    expect(e.toSee()).toEqual([]);
    e.endShown(1, 2);
    expect(e.toSee()).toEqual([[1, 2]]);
    expect(e.close(1)).toEqual({ do: 'close view' });
    // Its replay again: its end is said again, and the session isn't over until it is.
    e.replay(1);
    expect([e.close(1), e.toSee()]).toEqual([{ do: 'none' }, []]);
    // A replay's end that came before the pane's isn't one.
    e.endShown(1, 3);
    expect(e.toSee()).toEqual([]);
    e.gone();
    expect(e.close(7)).toEqual({ do: 'close view' });
  });

  test('a pane that ended among others waits for Return in it, which lets it go; as the one pane left, it is the end', () => {
    const e = new PageEnds();
    e.layout([1, 2]);
    e.paneEnded(2);
    e.endShown(2, 1);
    // Shown, but not seen: someone may be reading it.
    expect(e.toSee()).toEqual([]);
    expect([e.close(1), e.close(2)]).toEqual([{ do: 'none' }, { do: 'let pane go', gen: 1 }]);
    // Pane 1 ends too, and 2 is let go: 1 is the session's end, seen once on screen.
    e.paneEnded(1);
    e.endShown(1, 4);
    e.layout([1]);
    expect([e.toSee(), e.close(1)]).toEqual([[[1, 4]], { do: 'close view' }]);
  });

  test("the only pane ended, then another pane comes (an agent's tab, another Mac's split): Return lets the ended one go, not the view", () => {
    const e = new PageEnds();
    e.layout([1]);
    e.paneEnded(1);
    expect(e.close(1)).toEqual({ do: 'close view' });
    e.endShown(1, 2);
    e.layout([1, 2]);
    expect([e.close(1), e.close(2), e.toSee()]).toEqual([{ do: 'let pane go', gen: 2 }, { do: 'none' }, []]);
    // The session gone is the end whatever its panes.
    e.gone();
    expect(e.close(2)).toEqual({ do: 'close view' });
  });

  test("the page's own line: why it waits while nothing is fed, that the session has gone once nothing is shown", () => {
    const at = { gone: false, panes: 0, layoutKnown: false, waiting: 'Waiting for box.', paneSays: false };
    expect(pageLine(at)).toBe('Waiting for box.');
    expect(pageLine({ ...at, panes: 1 })).toBe('Waiting for box.');
    expect(pageLine({ ...at, panes: 1, layoutKnown: true })).toBeNull();
    expect(pageLine({ ...at, layoutKnown: true })).toBe('Waiting for box.');
    expect(pageLine({ ...at, waiting: null })).toBeNull();
    expect(pageLine({ ...at, gone: true })).toBe(stripTexts.gone);
    // The panes say the end themselves.
    expect(pageLine({ ...at, gone: true, panes: 2, layoutKnown: true })).toBeNull();
    // The one pane before the layout says why itself.
    expect(pageLine({ ...at, panes: 1, paneSays: true })).toBeNull();
  });

  test('a binary string is its bytes', () => {
    expect([...binaryBytes('\x1b[M \xff\x80')]).toEqual([0x1b, 0x5b, 0x4d, 0x20, 0xff, 0x80]);
  });

  test('the view loads the panes page when the app asks, and nothing else', () => {
    const page = 'file:///Applications/Tessera.app/Contents/Resources/app.asar/out/renderer/panes.html';
    expect(panesNavigation(page, { page, appLoad: true })).toBe('allow');
    expect(panesNavigation(`${page}#x`, { page, appLoad: true })).toBe('allow');
    // The page reloading itself, a link a program printed, a file dropped on it.
    expect(panesNavigation(page, { page, appLoad: false })).toBe('cancel');
    expect(panesNavigation('https://example.com/', { page, appLoad: true })).toBe('cancel');
    expect(panesNavigation('file:///etc/passwd', { page, appLoad: true })).toBe('cancel');
    expect(panesNavigation('http://localhost:5173/panes.html', { page: 'http://localhost:5173/panes.html', appLoad: true })).toBe('allow');
  });
});

describe("the keyboard flags a program asks for (kitty's protocol, first level)", () => {
  test('pushed and popped, each screen with its own stack', () => {
    const k = new KittyKeys();
    expect([k.flags(false), k.report(false), k.disambiguates(false)]).toEqual([0, '\x1b[?0u', false]);
    k.push(false, 1);
    expect([k.disambiguates(false), k.disambiguates(true), k.report(false)]).toEqual([true, false, '\x1b[?1u']);
    k.push(true, 1);
    k.push(true, 0);
    expect(k.disambiguates(true)).toBe(false);
    k.pop(true, 1);
    expect(k.disambiguates(true)).toBe(true);
    k.pop(true, 5);
    expect([k.flags(true), k.flags(false)]).toEqual([0, 1]);
    k.pop(false, 0);
    expect(k.flags(false)).toBe(0);
  });
  test("hold's prefix of a cut replay puts them back: the oldest set, each after it pushed, so the program's pops still find them", () => {
    // What hold/vt.go's kittyPrefix writes for a stack of 5, 1 and then 3 in effect.
    const k = new KittyKeys();
    k.set(false, 5, 1);
    k.push(false, 1);
    k.push(false, 3);
    expect(k.flags(false)).toBe(1);
    k.pop(false, 1);
    expect(k.flags(false)).toBe(1);
    k.pop(false, 1);
    expect(k.flags(false)).toBe(1);
    k.pop(false, 1);
    expect(k.flags(false)).toBe(0);
    // Claude Code's: one push on the main screen, nothing on the other.
    const c = new KittyKeys();
    c.push(false, 1);
    expect([c.disambiguates(false), c.disambiguates(true)]).toEqual([true, false]);
    // A full reset (ESC c) in the output forgets them, as hold's parser does.
    c.reset();
    expect(c.disambiguates(false)).toBe(false);
  });
  test('only the first level is taken, and a query is answered with what is', () => {
    const k = new KittyKeys();
    k.push(false, 31);
    expect(k.report(false)).toBe('\x1b[?1u');
    k.push(false, 30);
    expect(k.report(false)).toBe('\x1b[?0u');
  });
  test('set, added and taken away', () => {
    const k = new KittyKeys();
    k.set(false, 1, 1);
    expect(k.flags(false)).toBe(1);
    k.set(false, 1, 3);
    expect(k.flags(false)).toBe(0);
    k.set(false, 5, 2);
    expect(k.flags(false)).toBe(1);
    k.set(false, 0, 2);
    expect(k.flags(false)).toBe(1);
    k.set(false, 0, 1);
    expect(k.flags(false)).toBe(0);
  });
  test('the stack keeps its newest sixteen', () => {
    const k = new KittyKeys();
    k.push(false, 1);
    for (let i = 0; i < 20; i++) k.push(false, 0);
    k.pop(false, 16);
    // The entry under them all was the first push's "no flags", long gone.
    expect(k.flags(false)).toBe(0);
  });
  test('a reset forgets them', () => {
    const k = new KittyKeys();
    k.push(false, 1);
    k.push(true, 1);
    k.reset();
    expect([k.flags(false), k.flags(true)]).toEqual([0, 0]);
    k.pop(false, 1);
    expect(k.flags(false)).toBe(0);
  });
});

describe('a key press, as bytes for the program', () => {
  const key = (k: string, code = '', held: Partial<KeyPress> = {}): KeyPress => ({ key: k, code, shift: false, ctrl: false, alt: false, meta: false, ...held });
  const old = { appCursor: false, kitty: false }, kitty = { appCursor: false, kitty: true };

  test.each<[string, KeyPress, string | null]>([
    ['Return', key('Enter'), '\r'],
    ['Shift+Return is Return', key('Enter', 'Enter', { shift: true }), '\r'],
    ['Esc', key('Escape'), '\x1b'],
    ['Tab', key('Tab'), '\t'],
    ['Shift+Tab', key('Tab', 'Tab', { shift: true }), '\x1b[Z'],
    ['Backspace', key('Backspace'), '\x7f'],
    ['Ctrl+C', key('c', 'KeyC', { ctrl: true }), '\x03'],
    ['Ctrl+Shift+C', key('C', 'KeyC', { ctrl: true, shift: true }), '\x03'],
    ['Ctrl+[', key('[', 'BracketLeft', { ctrl: true }), '\x1b'],
    ['Ctrl+Space', key(' ', 'Space', { ctrl: true }), '\0'],
    ['⌥B is Meta b', key('∫', 'KeyB', { alt: true }), '\x1bb'],
    ['⌥← a word back', key('ArrowLeft', 'ArrowLeft', { alt: true }), '\x1bb'],
    ['⌘← the line\'s start', key('ArrowLeft', 'ArrowLeft', { meta: true }), '\x01'],
    ['⌘⌫ to the line\'s start', key('Backspace', 'Backspace', { meta: true }), '\x15'],
    ['Up', key('ArrowUp'), '\x1b[A'],
    ['Shift+Up', key('ArrowUp', 'ArrowUp', { shift: true }), '\x1b[1;2A'],
    ['F1', key('F1'), '\x1bOP'],
    ['F5', key('F5'), '\x1b[15~'],
    ['Delete', key('Delete'), '\x1b[3~'],
    ['a letter is text, not a key', key('a', 'KeyA'), null],
    ['⌘K is the app\'s', key('k', 'KeyK', { meta: true }), null],
    ['Shift alone', key('Shift', 'ShiftLeft', { shift: true }), null],
  ])('with nothing asked: %s', (_name, k, bytes) => { expect(paneKeyBytes(k, old)).toBe(bytes); });

  test.each<[string, KeyPress, string | null]>([
    ['Return', key('Enter'), '\r'],
    ['Shift+Return says so', key('Enter', 'Enter', { shift: true }), '\x1b[13;2u'],
    ['Esc', key('Escape'), '\x1b[27u'],
    ['Ctrl+C', key('c', 'KeyC', { ctrl: true }), '\x1b[99;5u'],
    ['Up', key('ArrowUp'), '\x1b[A'],
    ['a letter is text', key('a', 'KeyA'), null],
  ])('with the kitty form asked for: %s', (_name, k, bytes) => { expect(paneKeyBytes(k, kitty)).toBe(bytes); });

  test('application cursor keys: arrows, Home and End with nothing held are SS3, in both forms', () => {
    for (const modes of [{ appCursor: true, kitty: false }, { appCursor: true, kitty: true }]) {
      expect(['ArrowUp', 'ArrowDown', 'ArrowRight', 'ArrowLeft', 'Home', 'End'].map((k) => paneKeyBytes(key(k), modes)))
        .toEqual(['\x1bOA', '\x1bOB', '\x1bOC', '\x1bOD', '\x1bOH', '\x1bOF']);
      expect(paneKeyBytes(key('ArrowUp', 'ArrowUp', { ctrl: true }), modes)).toBe('\x1b[1;5A');
    }
  });
});
