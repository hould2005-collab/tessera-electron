// The app's headless terminal for a hold pane (src/core/pane-mirror.ts): when it answers the
// program, and the screens read from it, from a real @xterm/headless terminal.
import { Terminal } from '@xterm/headless';
import { describe, expect, test } from 'vitest';
import { colourAnswer, goneEnd, MirrorView, screenDump, StatusEnds, statusQueryAnswer } from '../../src/core/pane-mirror';
import { utf8Encode } from '../../src/core/utf8';

const night = { fg: 'rgb:f8f8/f8f8/f2f2', bg: 'rgb:2828/2a2a/3636', cursor: 'rgb:f8f8/f8f8/f2f2' };

describe('MirrorView', () => {
  test('it answers only live, past the replay, while it drives, and before the end', () => {
    const v = new MirrorView();
    expect(v.apply({ kind: 'replay', gen: 1 })).toEqual([{ do: 'reset' }]);
    expect(v.apply({ kind: 'size', cols: 100, rows: 30 })).toEqual([{ do: 'resize', cols: 100, rows: 30 }]);
    expect(v.answers).toBe(false);
    expect(v.apply({ kind: 'live', cols: 120, rows: 40, driver: true, redraw: false, trimmed: false })).toEqual([{ do: 'resize', cols: 120, rows: 40 }]);
    expect(v.answers).toBe(true);
    // A page took the pane: the page answers.
    v.apply({ kind: 'driver', on: false });
    expect(v.answers).toBe(false);
    v.apply({ kind: 'driver', on: true });
    expect(v.answers).toBe(true);
    v.apply({ kind: 'waiting', text: 'Connecting.' });
    expect(v.answers).toBe(false);
    v.apply({ kind: 'replay', gen: 2 });
    v.apply({ kind: 'live', cols: 120, rows: 40, driver: true, redraw: false, trimmed: false });
    v.apply({ kind: 'ended', status: 0 });
    expect(v.answers).toBe(false);
  });

  test('attached under a page that drives the pane: not its to answer', () => {
    const v = new MirrorView();
    v.apply({ kind: 'replay', gen: 1 });
    v.apply({ kind: 'live', cols: 80, rows: 24, driver: false, redraw: false, trimmed: false });
    expect(v.answers).toBe(false);
  });
});

test("OSC 10, 11 and 12 asked: the app's colours; anything else isn't answered", () => {
  expect(colourAnswer(11, '?', night)).toBe('\x1b]11;rgb:2828/2a2a/3636\x1b\\');
  expect(colourAnswer(10, '?', night)).toBe('\x1b]10;rgb:f8f8/f8f8/f2f2\x1b\\');
  expect([colourAnswer(11, 'rgb:0/0/0', night), colourAnswer(4, '?', night), colourAnswer(10, 'rgb:0/0/0;?', night)]).toEqual([null, null, null]);
  // One OSC for several: each in turn, as far as 12.
  expect(colourAnswer(10, '?;?', night)).toBe('\x1b]10;rgb:f8f8/f8f8/f2f2\x1b\\\x1b]11;rgb:2828/2a2a/3636\x1b\\');
  expect(colourAnswer(12, '?;?', night)).toBe('\x1b]12;rgb:f8f8/f8f8/f2f2\x1b\\');
});

test("OSC 7501's \"?\": the states and kinds, as zellij and hold answer; a report isn't answered", () => {
  expect(statusQueryAnswer('?')).toBe('\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x1b\\');
  expect(statusQueryAnswer(' ? ')).toBe(statusQueryAnswer('?'));
  expect([statusQueryAnswer('state=working'), statusQueryAnswer('??'), statusQueryAnswer('')]).toEqual([null, null, null]);
});

test("OSC 7501's \"?\" is answered with the end it was asked with", () => {
  expect(statusQueryAnswer('?', 'bel')).toBe('\x1b]7501;?:states=idle,working,done,blocked,error:kinds=permission,question,auth\x07');
  expect(statusQueryAnswer('?', 'st')).toBe(statusQueryAnswer('?'));
});

describe('StatusEnds: how each OSC 7501 in the output ended, as xterm.js reads it', () => {
  /** The ends read from `text`, beside what a real terminal's handler was told: one end for each. */
  const both = async (text: string, chunk = 0) => {
    const ends = new StatusEnds(), term = new Terminal({ allowProposedApi: true });
    const told: string[] = [], taken: string[] = [];
    term.parser.registerOscHandler(7501, (d) => { told.push(d); taken.push(ends.take()); return true; });
    const bytes = utf8Encode(text);
    const parts = chunk === 0 ? [bytes] : Array.from({ length: Math.ceil(bytes.length / chunk) }, (_, i) => bytes.subarray(i * chunk, (i + 1) * chunk));
    for (const part of parts) {
      ends.read(part);
      await new Promise<void>((r) => { term.write(part, r); });
    }
    // Nothing is left over: each OSC the terminal was told of had its end, and no more were read.
    return { told, taken, left: ends.take() };
  };
  const esc = '\x1b';
  test.each([
    ['BEL, then ST', `${esc}]7501;?\x07${esc}]7501;?${esc}\\`, ['?', '?'], ['bel', 'st']],
    ['a report between two questions', `${esc}]7501;?${esc}\\x${esc}]7501;state=working:app=a\x07${esc}]7501;?\x07`, ['?', 'state=working:app=a', '?'], ['st', 'bel', 'bel']],
    ['other OSCs are not counted', `${esc}]0;title\x07${esc}]17501;?\x07${esc}]750;?\x07${esc}]7501;?\x07`, ['?'], ['bel']],
    ['zeros in front, and no text at all', `${esc}]007501;?\x07${esc}]7501\x07`, ['?', ''], ['bel', 'bel']],
    ["a number that isn't one", `${esc}]7501x;?\x07${esc}]75 01;?\x07${esc}];7501;?\x07${esc}]7501;?${esc}\\`, ['?'], ['st']],
    ['dropped by CAN and SUB', `${esc}]7501;?\x18\x07${esc}]7501;?\x1a${esc}\\${esc}]7501;?\x07`, ['?'], ['bel']],
    ['ended by the ESC of another sequence, which is read on', `${esc}]7501;?${esc}]7501;?\x07`, ['?', '?'], ['st', 'bel']],
    ["C1's OSC and ST", '\u009d7501;?\u009c\u009d7501;?\x07', ['?', '?'], ['st', 'bel']],
    ['dropped by another C1 control', `${esc}]7501;?\u0085\x07${esc}]7501;?\u009b0m\x07${esc}]7501;?\x07`, ['?'], ['bel']],
    ["inside other strings, where ESC ] starts one all the same", `${esc}P1$r${esc}]7501;?\x07${esc}_x${esc}]7501;?${esc}\\`, ['?', '?'], ['bel', 'st']],
    ["ESC, an intermediate, then ]: not an OSC", `${esc}(]7501;?\x07${esc}\x07]7501;?\x07`, ['?'], ['bel']],
    ['other text around it, and characters of several bytes', `é中${esc}[1m${esc}]7501;é?\x07x${esc}]7501; ? ${esc}\\`, ['é?', ' ? '], ['bel', 'st']],
  ])('%s', async (_what, text, told, taken) => {
    expect(await both(text)).toEqual({ told, taken, left: 'st' });
    // The same however the output is cut into writes.
    for (const n of [1, 2, 3, 5]) expect(await both(text, n)).toEqual({ told, taken, left: 'st' });
  });

  test("a replay begins: a sequence half read is forgotten, as the terminal's reset forgets it", () => {
    const ends = new StatusEnds();
    ends.read(utf8Encode(`${esc}]7501;?`));
    ends.reset();
    ends.read(utf8Encode(`\x07${esc}]7501;?\x07`));
    expect([ends.take(), ends.take()]).toEqual(['bel', 'st']);
  });

  test('ends nobody takes are not kept without end', () => {
    const ends = new StatusEnds();
    for (let i = 0; i < 1000; i++) ends.read(utf8Encode(`${esc}]7501;?\x07`));
    ends.read(utf8Encode(`${esc}]7501;?${esc}\\`));
    let n = 0, last = '';
    for (let t = ends.take(); n < 2000; t = ends.take()) { n += 1; last = t; if (t === 'st') break; }
    expect([n, last]).toEqual([256, 'st']);
  });
});

test('a watch on a pane whose terminal went: as the list says, lost while it still has the pane', () => {
  expect([goneEnd(true, false), goneEnd(false, false), goneEnd(true, true)]).toEqual(['paneGone', 'sessionGone', 'lost']);
});

describe('screenDump', () => {
  const term = async (data: string, cols = 20, rows = 3) => {
    const t = new Terminal({ cols, rows, scrollback: 100, allowProposedApi: true });
    await new Promise<void>((r) => { t.write(data, r); });
    return { t, dump: (o: { full: boolean; ansi: boolean }) => screenDump(t.buffer.active, t.rows, o) };
  };

  test('the screen, or with full the scrollback too; blanks at the ends of lines go', async () => {
    const { dump } = await term('one\r\ntwo   \r\nthree\r\nfour\r\nfive');
    expect(dump({ full: false, ansi: false })).toBe('three\nfour\nfive');
    expect(dump({ full: true, ansi: false })).toBe('one\ntwo\nthree\nfour\nfive');
  });

  test('a screen not yet filled has its empty rows', async () => {
    const { dump } = await term('$ ');
    expect(dump({ full: false, ansi: false })).toBe('$\n\n');
  });

  test('ansi: each run after the SGR that draws it, a reset where a line set any', async () => {
    const { dump } = await term('\x1b[1;31mred\x1b[0m plain\r\n\x1b[38;5;208mo\x1b[48;2;1;2;3mx\x1b[m\r\nnone');
    expect(dump({ full: false, ansi: true }).split('\n')).toEqual([
      '\x1b[0;1;31mred\x1b[0m plain',
      '\x1b[0;38;5;208mo\x1b[0;38;5;208;48;2;1;2;3mx\x1b[0m',
      'none',
    ]);
  });

  test('ansi: blanks with a background are kept; plain blanks at the end go', async () => {
    const { dump } = await term('a\x1b[44m  \x1b[m   ');
    expect(dump({ full: false, ansi: true }).split('\n')[0]).toBe('a\x1b[0;44m  \x1b[0m');
  });

  test('wide characters once; the alternate screen when the program is on it', async () => {
    const { t, dump } = await term('中文 ok');
    expect(dump({ full: false, ansi: true }).split('\n')[0]).toBe('中文 ok');
    expect(dump({ full: false, ansi: false }).split('\n')[0]).toBe('中文 ok');
    await new Promise<void>((r) => { t.write('\x1b[?1049h\x1b[Hfull screen', r); });
    expect(dump({ full: true, ansi: false })).toBe('full screen\n\n');
  });
});
