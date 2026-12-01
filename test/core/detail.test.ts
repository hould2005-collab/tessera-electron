import { describe, expect, test } from 'vitest';
import { detailState, placeholderTexts, windowTitle } from '../../src/core/detail';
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
