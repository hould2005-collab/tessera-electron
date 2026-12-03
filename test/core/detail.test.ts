import { describe, expect, test } from 'vitest';
import { detailState, placeholderTexts, viewerFills, windowTitle } from '../../src/core/detail';
import { GPU, host, MAC, ref, session, snapshot, world } from './snapshot-fixture';

describe('what the detail shows', () => {
  test('nothing chosen: add a host, or choose a session', () => {
    expect(detailState(snapshot())).toEqual({ kind: 'placeholder', ...placeholderTexts.noHosts });
    expect(detailState(world())).toEqual({ kind: 'placeholder', ...placeholderTexts.choose });
    expect(detailState(world({ selection: { host: 'gone', name: 'x' } })).kind).toBe('placeholder');
  });
  test('a running session: its terminal', () => {
    expect(detailState(world({ selection: ref(MAC, '~/life-ops') }))).toMatchObject({ kind: 'terminal', name: ref(MAC, '~/life-ops').name });
  });
  test('closed or ended: start or resume', () => {
    expect(detailState(world({ selection: ref(MAC, '~/zm-viewer-test') }))).toMatchObject({ kind: 'start', path: '~/zm-viewer-test', exited: false });
    expect(detailState(world({ selection: ref(GPU, '~/code/api') }))).toMatchObject({ kind: 'start', exited: true });
    // A session the host doesn't list (yet): started from here.
    expect(detailState(world({ selection: ref(GPU, '~/new') }))).toMatchObject({ kind: 'start', path: '~/new', exited: false });
  });
  test('quitting comes first; then the host; then a refusal', () => {
    const quitting = session(MAC, '~/a', 'running', { ending: 'Quitting…', refused: true });
    const s = (state: 'ready' | 'connecting', attached = false) => snapshot({
      hosts: [host(MAC, 'This Mac', [quitting, session(MAC, '~/b', 'running', { refused: true, attached })],
        { state: state === 'ready' ? { kind: 'ready' } : { kind: 'connecting', step: 'Connecting…' } })],
    });
    expect(detailState({ ...s('connecting'), selection: ref(MAC, '~/a') })).toEqual({ kind: 'ending', doing: 'Quitting…' });
    expect(detailState({ ...s('connecting'), selection: ref(MAC, '~/b') }).kind).toBe('host');
    // A host reconnecting keeps the terminals it has: their pages wait for it.
    expect(detailState({ ...s('connecting', true), selection: ref(MAC, '~/b') }).kind).toBe('refused');
    expect(detailState({ ...s('ready'), selection: ref(MAC, '~/b') }).kind).toBe('refused');
  });
  test('an agent tab shown in place of the terminal: it needs the host, not the session running', () => {
    const tab = { number: 2, kind: 'codex' as const, title: 'Fix it', state: 'idle' as const, waiting: false, message: '', link: null, words: null, startAgain: null };
    const s = (o: { shownTab: number | null; status?: 'running' | 'exited'; ending?: string; ready?: boolean }) => snapshot({
      hosts: [host(MAC, 'This Mac', [session(MAC, '~/a', o.status ?? 'running', { agentTabs: [tab], shownTab: o.shownTab, ending: o.ending ?? null })],
        { state: o.ready === false ? { kind: 'connecting', step: 'Connecting…' } : { kind: 'ready' } })],
      selection: ref(MAC, '~/a'),
    });
    expect(detailState(s({ shownTab: 2 }))).toMatchObject({ kind: 'agentTab', tab: { number: 2 } });
    expect(detailState(s({ shownTab: 2, status: 'exited', ready: false })).kind).toBe('agentTab');
    // A tab that isn't there (closed meanwhile): the terminal.
    expect(detailState(s({ shownTab: 5 })).kind).toBe('terminal');
    expect(detailState(s({ shownTab: null })).kind).toBe('terminal');
    // Quitting comes first.
    expect(detailState(s({ shownTab: 2, ending: 'Quitting…' })).kind).toBe('ending');
  });
  test('the viewer filling the window covers the detail; shown beside it, or with nothing in it, it does not', () => {
    const tab = { id: 't', host: MAC, path: '/a', display: '/a', name: 'a', line: null, kind: 'code' as const, preview: false };
    const v = (o: { tabs: number; shown: boolean; filling: boolean }) => ({ viewer: { tabs: o.tabs === 0 ? [] : [tab], current: null, shown: o.shown, filling: o.filling, width: 560 } });
    expect(viewerFills(v({ tabs: 1, shown: true, filling: true }))).toBe(true);
    expect(viewerFills(v({ tabs: 1, shown: true, filling: false }))).toBe(false);
    expect(viewerFills(v({ tabs: 1, shown: false, filling: true }))).toBe(false);
    expect(viewerFills(v({ tabs: 0, shown: true, filling: true }))).toBe(false);
  });
  test("an ended session with a terminal still shows it", () => {
    const s = snapshot({ hosts: [host(MAC, 'This Mac', [session(MAC, '~/a', 'exited', { attached: true })])], selection: ref(MAC, '~/a') });
    expect(detailState(s).kind).toBe('terminal');
  });
});

test("the window's title", () => {
  expect(windowTitle(world())).toBe('Tessera');
  expect(windowTitle(world({ selection: ref(GPU, '~/train') }))).toBe('~/train — gpu');
  expect(windowTitle(world({ selection: { host: GPU, name: 'scratch' } }))).toBe('scratch — gpu');
});
