import { describe, expect, test } from 'vitest';
import type { ViewerTabRow } from '../../src/core/api';
import * as F from '../../src/core/viewer-folder';

const e = (name: string, isDirectory = false): F.FolderEntry => ({ name, isDirectory });

describe("the files beside the viewer's", () => {
  test("the viewer's order, files only: folders left out, hidden files kept, numbers by value", () => {
    expect(F.folderFiles([e('b.txt'), e('src', true), e('a10.md'), e('.env'), e('a9.md'), e('.git', true), e('A1.md')]))
      .toEqual(['.env', 'A1.md', 'a9.md', 'a10.md', 'b.txt']);
    expect(F.folderFiles([e('only', true)])).toEqual([]);
  });

  const names = ['a.md', 'b.ts', 'c.py'];
  test('a step goes to the next or previous name, and stops at either end', () => {
    expect(F.stepFrom(names, 'a.md', 1)).toEqual({ kind: 'to', name: 'b.ts' });
    expect(F.stepFrom(names, 'b.ts', 1)).toEqual({ kind: 'to', name: 'c.py' });
    expect(F.stepFrom(names, 'b.ts', -1)).toEqual({ kind: 'to', name: 'a.md' });
    expect(F.stepFrom(names, 'c.py', 1)).toEqual({ kind: 'end' });
    expect(F.stepFrom(names, 'a.md', -1)).toEqual({ kind: 'end' });
    expect(F.stepFrom(['one'], 'one', 1)).toEqual({ kind: 'end' });
  });

  test('a file no longer listed steps from where it was', () => {
    expect(F.stepFrom(names, 'b.md', 1)).toEqual({ kind: 'to', name: 'b.ts' });
    expect(F.stepFrom(names, 'b.md', -1)).toEqual({ kind: 'to', name: 'a.md' });
    expect(F.stepFrom(names, 'd.txt', 1)).toEqual({ kind: 'end' });
    expect(F.stepFrom(names, 'd.txt', -1)).toEqual({ kind: 'to', name: 'c.py' });
    expect(F.stepFrom(names, '0.txt', -1)).toEqual({ kind: 'end' });
    expect(F.stepFrom([], 'gone.md', 1)).toEqual({ kind: 'end' });
  });

  test('with no file on screen a step beeps; a held key waits for the last step to show', () => {
    const on = { shown: true, file: true, loading: false, repeat: false };
    expect(F.stepNow(on)).toBe('go');
    expect(F.stepNow({ ...on, shown: false })).toBe('beep');
    expect(F.stepNow({ ...on, file: false })).toBe('beep');
    expect(F.stepNow({ ...on, loading: true })).toBe('go');
    expect(F.stepNow({ ...on, loading: true, repeat: true })).toBe('skip');
    expect(F.stepNow({ ...on, repeat: true })).toBe('go');
  });

  test('a file is shown: the viewer is, and its tab on screen is no folder', () => {
    const tab = (id: string, kind: ViewerTabRow['kind']): ViewerTabRow => ({ id, host: 'H', path: `/x/${id}`, display: `/x/${id}`, name: id, line: null, kind, preview: true });
    const v = { shown: true, current: 'f', tabs: [tab('f', 'markdown'), tab('d', 'directory')] };
    expect(F.fileShown(v)).toBe(true);
    expect(F.fileShown({ ...v, shown: false })).toBe(false);
    expect(F.fileShown({ ...v, current: 'd' })).toBe(false);
    expect(F.fileShown({ ...v, current: null })).toBe(false);
  });

  test('a name beside a path: only a plain name in the same folder', () => {
    expect(F.besidePath('/home/me/a.md', 'b.ts')).toBe('/home/me/b.ts');
    expect(F.besidePath('/a.md', '.env')).toBe('/.env');
    for (const bad of ['', '.', '..', '../x', 'a/b', 'x\0']) expect(F.besidePath('/home/me/a.md', bad)).toBeNull();
    expect(F.besidePath('a.md', 'b.md')).toBeNull();
  });

  test("the name's menu: every file, or those around the shown one with how many are left out", () => {
    expect(F.menuNames(names, 'b.ts')).toEqual({ names, before: 0, after: 0 });
    const many = Array.from({ length: 10 }, (_, i) => `f${String(i)}`);
    expect(F.menuNames(many, 'f5', 4)).toEqual({ names: ['f3', 'f4', 'f5', 'f6'], before: 3, after: 3 });
    expect(F.menuNames(many, 'f0', 4)).toEqual({ names: ['f0', 'f1', 'f2', 'f3'], before: 0, after: 6 });
    expect(F.menuNames(many, 'f9', 4)).toEqual({ names: ['f6', 'f7', 'f8', 'f9'], before: 6, after: 0 });
    // Not listed: around where it would be.
    expect(F.menuNames(many, 'f4a', 4)).toEqual({ names: ['f3', 'f4', 'f5', 'f6'], before: 3, after: 3 });
  });
});
