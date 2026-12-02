import { expect, test } from 'vitest';
import { linkNote, retryAfter } from '../../src/core/agent-link';

test('again at once, then after 1 s, doubling to 30 s', () => {
  expect([1, 2, 3, 4, 5, 6, 7, 8, 20].map((n) => retryAfter('failed', n))).toEqual([0, 1000, 2000, 4000, 8000, 16_000, 30_000, 30_000, 30_000]);
});

test('not on its own when the program is missing or the host is down', () => {
  expect([retryAfter('missing', 1), retryAfter('hostDown', 1), retryAfter('hostDown', 5)]).toEqual([null, null, null]);
});

test("what a tab says of its program: nothing while it runs or before it's needed", () => {
  expect([
    linkNote({ kind: 'off' }, 'Codex'), linkNote({ kind: 'on', version: null }, 'Codex'),
    linkNote({ kind: 'starting' }, 'Codex'), linkNote({ kind: 'down', message: 'Codex stopped: codex exited with 1', retrying: true }, 'Codex'),
  ]).toEqual([null, null, 'Starting Codex…', 'Codex stopped: codex exited with 1']);
});
