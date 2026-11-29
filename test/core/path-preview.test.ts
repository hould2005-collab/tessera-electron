import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  lineCount, lineWidth, linesScript, mayHoldSecrets, previewEntries, previewLines, previewWindow,
} from '../../src/core/path-preview';
import { graphemes } from '../../src/core/text';
import { shSyntaxError } from './sh-syntax';

describe('hover preview', () => {
  test('preview from the top', () => { expect(previewWindow(null)).toEqual([1, 14]); });
  test('line near the top: from the top', () => { expect(previewWindow(3)).toEqual([1, 14]); });
  test('line 42: a few lines above it', () => { expect(previewWindow(42)).toEqual([38, 51]); });
  test('tabs, escape codes, control characters', () => {
    expect(previewLines('a\tb\n\x1b[31mred\x1b[0m\nbell\x07\n')).toEqual(['a    b', 'red', 'bell']);
  });
  test('long line cut', () => { expect(graphemes(previewLines('x'.repeat(300))[0] ?? '').length).toBe(lineWidth + 1); });
  test('at most lineCount lines', () => {
    expect(previewLines(Array.from({ length: 30 }, (_, i) => String(i + 1)).join('\n'))).toHaveLength(lineCount);
  });
  test('blank lines kept', () => { expect(previewLines('one\n\ntwo')).toEqual(['one', '', 'two']); });
  test('Windows line endings are lines too (0.2 showed one line)', () => {
    expect(previewLines('one\r\ntwo\r\n\r\nfour\r\n')).toEqual(['one', 'two', '', 'four']);
  });
  test("secret-looking files aren't previewed", () => {
    expect(['/u/.ssh/config', '/u/p/.env.local', '/u/id_ed25519', '/u/p/server.pem', '/u/.aws/credentials', '/u/.netrc']
      .filter(mayHoldSecrets)).toHaveLength(6);
  });
  test('ordinary files are', () => {
    expect(['/u/p/notes.md', '/u/.zshrc', '/u/p/src/keys.ts', '/u/p/environment.md'].filter(mayHoldSecrets)).toEqual([]);
  });
  const list = [{ name: 'b.txt', isDirectory: false }, { name: '.git', isDirectory: true }, { name: 'src', isDirectory: true },
    { name: 'a.txt', isDirectory: false }];
  test('folder entries: folders, files, hidden last', () => {
    expect(previewEntries(list, 3).shown.map((e) => e.name)).toEqual(['src', 'a.txt', 'b.txt']);
  });
  test("entries that didn't fit", () => { expect(previewEntries(list, 3).more).toBe(1); });
  test('the lines script prints the window', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zm-preview-'));
    try {
      const file = join(dir, "it's here.txt");
      writeFileSync(file, Array.from({ length: 100 }, (_, i) => `line ${i + 1}`).join('\n'));
      const script = linesScript(file, previewWindow(42));
      expect(shSyntaxError(script)).toBeNull();
      const lines = previewLines(execFileSync('/bin/sh', ['-c', script]).toString());
      expect(lines[0]).toBe('line 38');
      expect(lines).toHaveLength(14);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
