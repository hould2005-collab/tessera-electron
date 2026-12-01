import { describe, expect, test } from 'vitest';
import { nameForDisplayPath } from '../../src/core/session-name';
import * as P from '../../src/core/terminal-page';

const api = nameForDisplayPath('~/code/api');

describe("a terminal view's loads", () => {
  const url = P.sessionURL(9000, api);
  test("the session's page", () => {
    expect(url).toBe('http://127.0.0.1:9000/~%E2%88%95code%E2%88%95api');
    expect(P.navigation(url, { port: 9000, name: api, appLoad: true })).toEqual({ kind: 'allow' });
  });
  test('the page loading itself again', () => {
    expect(P.navigation(url, { port: 9000, name: api, appLoad: false })).toEqual({ kind: 'reload' });
    expect(P.navigation(`${url}?x=1#y`, { port: 9000, name: api, appLoad: false })).toEqual({ kind: 'reload' });
  });
  test("the web client's picker: another session opens beside; its own page loads nothing", () => {
    expect(P.navigation('http://127.0.0.1:9000/dev', { port: 9000, name: api, appLoad: false })).toEqual({ kind: 'switch', to: 'dev' });
    expect(P.navigation('http://127.0.0.1:9000/', { port: 9000, name: api, appLoad: true })).toEqual({ kind: 'cancel' });
    expect(P.navigation('http://127.0.0.1:9000/%E0', { port: 9000, name: api, appLoad: true })).toEqual({ kind: 'cancel' });
  });
  test("anything else isn't the app's", () => {
    for (const u of ['http://127.0.0.1:9001/dev', 'https://127.0.0.1:9000/dev', 'http://localhost:9000/dev', 'https://example.com/', 'file:///etc/passwd', 'javascript:alert(1)']) {
      expect(P.navigation(u, { port: 9000, name: api, appLoad: true })).toEqual({ kind: 'leave' });
    }
  });
  test('a view loads only at a real size', () => {
    expect([P.usableTerminal({ width: 120, height: 60 }), P.usableTerminal({ width: 119, height: 600 }), P.usableTerminal({ width: 0, height: 0 })]).toEqual([true, false, false]);
  });
});

describe('links from a terminal', () => {
  test('web pages and mail to the browser; file links to the viewer; nothing else', () => {
    expect(P.linkTarget(' https://example.com/a?b ')).toEqual({ kind: 'browser', url: 'https://example.com/a?b' });
    expect(P.linkTarget('mailto:me@example.com')).toEqual({ kind: 'browser', url: 'mailto:me@example.com' });
    expect(P.linkTarget('file://gpu-1/home/me/a%20b.md')).toEqual({ kind: 'file', path: '/home/me/a b.md' });
    expect(P.linkTarget('file:///tmp/x')).toEqual({ kind: 'file', path: '/tmp/x' });
    for (const l of ['file://host/%E0', 'file:relative', 'javascript:alert(1)', 'zmfile://x/y', 'http://', 'nonsense']) expect(P.linkTarget(l)).toBeNull();
  });
});

describe("what the page says, checked", () => {
  test('each kind', () => {
    expect(P.terminalMessage({ copy: 'x' })).toEqual({ kind: 'copy', text: 'x' });
    expect(P.terminalMessage({ open: 'https://a' })).toEqual({ kind: 'open', link: 'https://a' });
    expect(P.terminalMessage({ openPath: { path: '/a', line: 3, dir: false, row: 1 } })).toEqual({ kind: 'openPath', hit: { path: '/a', line: 3, dir: false } });
    expect(P.terminalMessage({ pathMenu: { path: '/d', dir: true } })).toEqual({ kind: 'pathMenu', hit: { path: '/d', line: null, dir: true } });
    expect(P.terminalMessage({ switched: 'dev' })).toEqual({ kind: 'switched', to: 'dev' });
    expect(P.terminalMessage({ refused: true })).toEqual({ kind: 'refused' });
    expect(P.terminalMessage({ log: 'ws', text: 'open' })).toEqual({ kind: 'log', level: 'ws', text: 'open' });
    expect(P.terminalMessage({ cell: [8.4, 17] })).toEqual({ kind: 'cell', width: 8.4, height: 17 });
  });
  test("what isn't one", () => {
    for (const b of [null, 'copy', 7, {}, { openPath: { path: 'rel' } }, { openPath: null }, { switched: '' }, { refused: 'yes' }, { cell: [1, 1] }, { cell: [8] }]) {
      expect(P.terminalMessage(b)).toBeNull();
    }
    expect(P.terminalMessage({ log: 'x'.repeat(50), text: 'y'.repeat(3000) })).toEqual({ kind: 'log', level: 'x'.repeat(20), text: 'y'.repeat(2000) });
  });
  test("the cell size from a socket's address, as 0.2 read it", () => {
    expect(P.cellFromLog('ws', 'open ws://127.0.0.1:1/ws/terminal/api?cell_width=8.43&cell_height=17')).toEqual({ width: 8.43, height: 17 });
    expect(P.cellFromLog('ws', 'open ws://127.0.0.1:1/ws/control')).toBeNull();
    expect(P.cellFromLog('error', 'open /ws/terminal/ cell_width=8 cell_height=17')).toBeNull();
  });
  test('the rows of words the page asks about', () => {
    expect(P.pathRequest({ row: 3, tokens: [{ text: 'a.md', col: 2 }, { text: 'file:///x', col: 9, fileLink: true }, { text: 4, col: 1 }] }))
      .toEqual({ row: 3, tokens: [{ text: 'a.md', column: 2, fileLink: false }, { text: 'file:///x', column: 9, fileLink: true }] });
    expect(P.pathRequest({ row: 1, tokens: Array.from({ length: 60 }, (_, i) => ({ text: 'w', col: i })) })?.tokens).toHaveLength(40);
    expect(P.pathRequest({ row: 1.5, tokens: [] })).toBeNull();
    expect(P.pathRequest({ row: 1 })).toBeNull();
  });
});

test("Turn On Sharing's size: the area in cells, or 120×36 before it is known", () => {
  expect(P.terminalGrid({ width: 1000, height: 700 }, { width: 8.4, height: 17 })).toEqual({ cols: 119, rows: 41 });
  expect(P.terminalGrid({ width: 200, height: 100 }, { width: 8, height: 17 })).toEqual({ cols: 40, rows: 10 });
  expect(P.terminalGrid(null, { width: 8, height: 17 })).toEqual({ cols: 120, rows: 36 });
  expect(P.terminalGrid({ width: 90, height: 500 }, { width: 8, height: 17 })).toEqual({ cols: 120, rows: 36 });
});

test('calls into the page', () => {
  expect(P.pageCalls.paste('a "b"\n')).toBe('window.term && window.term.paste("a \\"b\\"\\n")');
  expect(P.pageCalls.fontDelta(2.7)).toBe('window.__zmSetFontDelta && window.__zmSetFontDelta(2)');
  expect(P.hostPartition('ABCDEF01-0000-4000-8000-000000000000')).toBe('host-abcdef01-0000-4000-8000-000000000000');
});
