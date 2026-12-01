import { describe, expect, test } from 'vitest';
import { commandNote, noteLine } from '../../src/core/logs';

describe("commands.log's lines", () => {
  test('as 0.2 writes them: quoted where needed, the status, the first line of a problem', () => {
    expect(commandNote('gpu', null, ['send', 'app', 'run the tests', '', 'a"b', 'x\ny'], 200, 'ignored')).toBe(
      'gpu: tessera send app "run the tests" "" "a\\"b" "x\\ny" → 200',
    );
    expect(commandNote('This Mac', null, ['go', 'nope'], 404, '\nNo session matches “nope”.\nmore')).toBe(
      'This Mac: tessera go nope → 404 No session matches “nope”.',
    );
    expect(commandNote('gpu', null, [], 400, '')).toBe('gpu: tessera  → 400 ');
  });
  test('long arguments are cut at 200 characters, counted as people see them', () => {
    const long = 'é'.repeat(250);
    expect(commandNote('h', null, [long], 200, '')).toBe(`h: tessera ${'é'.repeat(200)}… → 200`);
    expect(commandNote('h', null, ['👍🏽'.repeat(201)], 200, '')).toBe(`h: tessera ${'👍🏽'.repeat(200)}… → 200`);
  });
  test('every kind of line break is quoted; \\n and \\r are escaped, so a command is one line', () => {
    for (const b of ['\n', '\r', '\r\n', '\u2028', '\u0085', '\u000B']) {
      const line = commandNote('h', null, [`a${b}b`], 200, '');
      expect(line.startsWith('h: tessera "a')).toBe(true);
      expect(line.split(/[\n\r]/)).toHaveLength(1);
    }
  });
  test('what a request claimed is noted when its socket says otherwise, quoted', () => {
    expect(commandNote('gpu', 'mac', ['sessions'], 200, '')).toBe('gpu (posted via "mac"): tessera sessions → 200');
    expect(commandNote('gpu', 'x\n2026 fake line', ['sessions'], 200, '')).toBe('gpu (posted via "x\\n2026 fake line"): tessera sessions → 200');
  });
  test('a note has a date in whole seconds', () => {
    expect(noteLine(new Date(Date.UTC(2026, 10, 29, 9, 8, 7, 654)), 'x')).toBe('2026-11-29T09:08:07Z x\n');
  });
});
