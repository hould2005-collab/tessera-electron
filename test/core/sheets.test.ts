import { execFileSync } from 'node:child_process';
import { describe, expect, test } from 'vitest';
import type { ScreenPath } from '../../src/core/api';
import { commandResult } from '../../src/core/command-result';
import * as Sh from '../../src/core/sheets';
import { GPU, MAC, ref, some, world } from './snapshot-fixture';
import { shSyntaxError } from './sh-syntax';

const probeOut = (o: Record<string, string>): string => Object.entries(o).map(([k, v]) => `${k}=${v}\n`).join('');
const good = { home: '/home/me', system: 'Linux x86_64', zsh: '/usr/bin/zsh', zellij: '/home/me/.local/bin/zellij', version: 'zellij 0.46.1', web: 'yes', hostname: 'gpu-1' };

describe('a key that reached a sheet with nothing focused', () => {
  const k = (key: string, mods: Partial<{ meta: boolean; ctrl: boolean; alt: boolean; composing: boolean }> = {}) =>
    Sh.strayKeyForField({ key, meta: false, ctrl: false, alt: false, composing: false, ...mods });
  test('text goes to the field', () => {
    for (const key of ['z', 'Z', ':', ' ', '中', '😀', '👩‍👩‍👧']) expect(k(key)).toBe(true);
  });
  test('shortcuts and keys that act on the sheet stay where they are', () => {
    for (const key of ['Enter', 'Tab', 'Escape', 'ArrowDown', 'Meta', 'Shift', 'Process', 'Backspace']) expect(k(key)).toBe(false);
    expect(k('c', { meta: true })).toBe(false);
    expect(k('n', { ctrl: true })).toBe(false);
    expect(k('å', { alt: true })).toBe(false);
    expect(k('a', { composing: true })).toBe(false);
  });
});

describe('Add Host', () => {
  const hosts = [{ kind: 'local' as const, target: null }, { kind: 'ssh' as const, target: 'gpu' }];
  test('refused before anything runs', () => {
    expect(Sh.addHostRefusal('local', '', hosts)).toBe('This Mac is already added.');
    expect(Sh.addHostRefusal('local', '', [])).toBeNull();
    expect(Sh.addHostRefusal('ssh', ' ', hosts)).toBe('Enter a destination, such as server or user@host.');
    expect(Sh.addHostRefusal('ssh', '-oProxyCommand=x', hosts)).toBe('Enter just the destination, such as server or user@host.');
    expect(Sh.addHostRefusal('ssh', 'a b', hosts)).toBe('Enter just the destination, such as server or user@host.');
    expect(Sh.addHostRefusal('ssh', ' gpu ', hosts)).toBe('gpu is already added.');
    expect(Sh.addHostRefusal('ssh', 'me@gpu', hosts)).toBeNull();
  });
  test('names', () => {
    expect(Sh.hostName('', 'local', 'x')).toBe('This Mac');
    expect(Sh.hostName(' ', 'ssh', ' me@gpu ')).toBe('me@gpu');
    expect(Sh.hostName('', 'ssh', '')).toBe('server');
    expect(Sh.hostName(' Lab ', 'ssh', 'gpu')).toBe('Lab');
  });
  test('the check runs the probe, then asks the host its name', () => {
    expect(shSyntaxError(Sh.addHostProbe)).toBeNull();
    const out = execFileSync('/bin/sh', ['-c', Sh.addHostProbe], { encoding: 'utf8' });
    expect(out).toMatch(/^home=/m);
    expect(out).toMatch(/^hostname=.+/m);
  });
  test('all good: what passed', () => {
    const r = Sh.addHostReport('ssh', 'gpu', commandResult({ status: 0, overSSH: true, stdout: probeOut(good) }));
    expect(r).toEqual({
      passed: ['Connected to gpu (Linux x86_64)', 'Found zellij 0.46.1 at ~/.local/bin/zellij', 'Sessions will run zsh (/usr/bin/zsh)'],
      problem: null, canInstall: false, system: 'Linux x86_64', home: '/home/me', hostname: 'gpu-1',
    });
    const mac = Sh.addHostReport('local', '', commandResult({ status: 0, stdout: probeOut({ ...good, zsh: '' }) }));
    expect(mac.passed[0]).toBe('This Mac is ready');
    expect(mac.passed).toHaveLength(2);
  });
  test("ssh's own failure, explained", () => {
    const r = Sh.addHostReport('ssh', 'gpu', commandResult({ status: 255, overSSH: true, stderr: 'ssh: Could not resolve hostname gpu: nodename nor servname provided' }));
    expect(r.problem).toMatch(/gpu/);
    expect(r.passed).toEqual([]);
    expect(Sh.addHostReport('ssh', 'gpu', commandResult({ status: null, timedOut: true, overSSH: true })).problem).toBe("gpu didn't answer in time.");
  });
  test('no shell answer', () => {
    expect(Sh.addHostReport('local', '', commandResult({ status: 1, stderr: 'sh: broken' })).problem).toBe('Could not run commands on this Mac: sh: broken');
  });
  test('no zellij: offered when it has a build, else by hand', () => {
    const none = Sh.addHostReport('ssh', 'gpu', commandResult({ status: 0, stdout: probeOut({ ...good, zellij: '' }) }));
    expect(none).toMatchObject({ problem: "zellij isn't installed on gpu.", canInstall: true });
    const odd = Sh.addHostReport('ssh', 'gpu', commandResult({ status: 0, stdout: probeOut({ ...good, zellij: '', system: 'FreeBSD amd64' }) }));
    expect(odd).toMatchObject({ canInstall: false, problem: "zellij isn't installed on gpu. zellij has no ready-made build for FreeBSD amd64, so install it there by hand." });
  });
  test('the same machine under another name gets a warning', () => {
    const others = [{ name: 'gpu', home: '/home/me', hostname: 'GPU-1' }, { name: 'mac', home: '/Users/me', hostname: null }];
    expect(Sh.sameMachine('/home/me', 'gpu-1', others)).toMatch(/^This looks like the same machine as gpu/);
    expect(Sh.sameMachine('/home/me', 'gpu-2', others)).toBeNull();
    expect(Sh.sameMachine('/home/you', 'gpu-1', others)).toBeNull();
    expect(Sh.sameMachine('/home/me', null, others)).toBeNull();
  });
  test("a new host's socket name is its own", () => {
    expect(Sh.viaTaken('ABCDEF01-0000-4000-8000-000000000000', ['abcdef01-1111-4000-8000-000000000000'])).toBe(true);
    expect(Sh.viaTaken(MAC, [GPU, MAC])).toBe(false);
  });
});

describe('New Session', () => {
  const names = ['code', 'Corpus', 'data', '.hidden'];
  const field = (folder: string, picked: number | null = null, listed: readonly string[] | null = names): Sh.FolderField => ({ folder, picked, names: listed });
  test('Tab: the name finished, or the picked row, with a slash', () => {
    expect(Sh.tabResult(field('~/da'))).toBe('~/data/');
    expect(Sh.tabResult(field('~/co'))).toBeNull();
    expect(Sh.tabResult(field('~/co', 1))).toBe('~/Corpus/');
    expect(Sh.tabResult(field('~/co', null, null))).toBeNull();
  });
  test('keys', () => {
    expect(Sh.folderKey('down', field('~/co'))?.field.picked).toBe(0);
    expect(Sh.folderKey('down', field('~/co', 1))?.field.picked).toBe(1);
    expect(Sh.folderKey('up', field('~/co', 0))?.field.picked).toBeNull();
    expect(Sh.folderKey('up', field('~/co'))?.field.picked).toBeNull();
    expect(Sh.folderKey('backTab', field('~/co'))).toBeNull();
    expect(Sh.folderKey('tab', field('~/da'))?.field).toEqual(field('~/data/'));
    expect(Sh.folderKey('tab', field('~/co'))?.field.picked).toBe(0);
    expect(Sh.folderKey('tab', field('~/zz'))?.beep).toBe(true);
    expect(Sh.folderKey('tab', field('~/zz', null, null))?.beep).toBe(false);
    expect(Sh.folderKey('acceptGhost', field('~/da'))?.field.folder).toBe('~/data/');
  });
  test('Open: the picked row, the one folder a partial name starts, or as typed', () => {
    expect(Sh.folderTarget(field('~/co', 1))).toBe('~/Corpus');
    expect(Sh.folderTarget(field('~/da'))).toBe('~/data');
    expect(Sh.folderTarget(field(' ~/new '))).toBe('~/new');
  });
  test('the empty list says why', () => {
    expect(Sh.emptyFolderNote('~/code/')).toBe('No folders in ~/code/');
    expect(Sh.emptyFolderNote('~/code/zz')).toBe('No folder in ~/code/ fits.');
  });
});

describe('Open File', () => {
  const p = (display: string, line: number | null = null, isDirectory = false): ScreenPath => ({ path: `/x/${display}`, display, line, isDirectory });
  test('the host and the folder: the selected session\'s', () => {
    const s = world({ selection: ref(GPU, '~/train') });
    expect(Sh.openFileHost(s)).toBe(GPU);
    expect(Sh.openFileBase(s, GPU)).toBe('~/train');
    expect(Sh.openFileBase(s, MAC)).toBeNull();
    expect(Sh.openFileHost(world())).toBe(MAC);
    expect(Sh.openFileNote('gpu', '~/train')).toBe('A file or folder on gpu, relative to ~/train.');
    expect(Sh.openFileNote(null, null)).toBe('Add a host first.');
  });
  test('the paths on screen, filtered, at most 14', () => {
    const list = [p('src/app.ts', 42), p('docs', null, true), ...Array.from({ length: 20 }, (_, i) => p(`f${String(i)}.md`))];
    expect(Sh.screenLabel(some(list[0]))).toBe('src/app.ts:42');
    expect(Sh.screenLabel(some(list[1]))).toBe('docs/');
    expect(Sh.openFileMatches(list, '')).toHaveLength(14);
    expect(Sh.openFileMatches(list, 'APP.TS:4').map(Sh.screenLabel)).toEqual(['src/app.ts:42']);
    expect(Sh.openFileMatches(list, 'docs/')).toHaveLength(1);
  });
  test('↑↓ go round', () => {
    expect([Sh.moveChosen(0, -1, 3), Sh.moveChosen(2, 1, 3), Sh.moveChosen(0, 1, 0)]).toEqual([2, 0, 0]);
  });
});
