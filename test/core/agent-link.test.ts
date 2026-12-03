import { describe, expect, test } from 'vitest';
import { lastWords, linkNote, retryAfter, startAgainAsk, startAgainOffer, stuckNote, type LinkState } from '../../src/core/agent-link';

test('again at once, then after 1 s, doubling to 30 s', () => {
  expect([1, 2, 3, 4, 5, 6, 7, 8, 20].map((n) => retryAfter('failed', n))).toEqual([0, 1000, 2000, 4000, 8000, 16_000, 30_000, 30_000, 30_000]);
});

test('not on its own when the program is missing or the host is down', () => {
  expect([retryAfter('missing', 1), retryAfter('hostDown', 1), retryAfter('hostDown', 5)]).toEqual([null, null, null]);
});

test("what a tab says of its program: nothing while it runs or before it's needed", () => {
  expect([
    linkNote({ kind: 'off' }, 'Codex'), linkNote({ kind: 'on', version: null }, 'Codex'),
    linkNote({ kind: 'starting' }, 'Codex'), linkNote({ kind: 'down', message: 'Codex stopped: codex exited with 1', retrying: true, words: null }, 'Codex'),
  ]).toEqual([null, null, 'Starting Codex…', 'Codex stopped: codex exited with 1']);
});

describe('the last lines a program wrote, as its tab shows them', () => {
  test('the last eight that say something, without trailing space', () => {
    expect(lastWords('')).toBeNull();
    expect(lastWords('\n  \n\t\n')).toBeNull();
    expect(lastWords('one  \n\n two\n')).toBe('one\n two');
    const many = Array.from({ length: 12 }, (_, i) => `line ${String(i)}`).join('\n');
    expect(lastWords(many)).toBe(Array.from({ length: 8 }, (_, i) => `line ${String(i + 4)}`).join('\n'));
  });
  test('no more than 2,000 characters, cut from the front', () => {
    const w = lastWords(`${'a'.repeat(3000)}\nend`) ?? '';
    expect([w.length, w.startsWith('…'), w.endsWith('a\nend')]).toEqual([2000, true, true]);
  });
});

describe('a stuck tab', () => {
  const missing = "Antigravity (agy) isn't installed on This Mac. Install it from the Host menu, then try again.";
  const down: LinkState = { kind: 'down', message: missing, retrying: false, words: null };
  test('says why, over Start Again', () => {
    expect(stuckNote('missing', 'agy', down)).toBe(missing);
    expect(stuckNote('missing', 'codex', { kind: 'off' })).toBe('Codex isn’t installed here.');
    expect(stuckNote('held', 'agy', { kind: 'on', version: null })).toBe('Antigravity hasn’t said it stopped the last prompt, so this conversation takes no prompt.');
    expect(stuckNote('slow', 'agy', { kind: 'on', version: null })).toBe('Antigravity didn’t open this conversation in time.');
  });
  test('asks first when the program carries other tabs, and says which turns it cuts off', () => {
    expect(startAgainAsk('agy', 'This Mac', 0, 0)).toBeNull();
    expect(startAgainAsk('agy', 'This Mac', 1, 0)).toBe('Starting Antigravity again on This Mac reloads its 1 other conversation.');
    expect(startAgainAsk('agy', 'box', 1, 1)).toBe('Starting Antigravity again on box reloads its 1 other conversation, and cuts off its running turn.');
    expect(startAgainAsk('codex', 'box', 3, 3)).toBe('Starting Codex again on box reloads its 3 other conversations, and cuts off the turns running in them.');
    expect(startAgainAsk('codex', 'box', 3, 1)).toBe('Starting Codex again on box reloads its 3 other conversations, and cuts off the turn running in 1 of them.');
    expect(startAgainOffer('held', 'agy', 'box', { kind: 'on', version: null }, { others: 2, running: 0 }))
      .toEqual({ note: 'Antigravity hasn’t said it stopped the last prompt, so this conversation takes no prompt.', ask: 'Starting Antigravity again on box reloads its 2 other conversations.' });
    // Not found: no program runs, so nothing to ask.
    expect(startAgainOffer('missing', 'agy', 'box', down, { others: 2, running: 1 })).toEqual({ note: missing, ask: null });
    expect(startAgainAsk('codex', 'box', 3, 2)).toBe('Starting Codex again on box reloads its 3 other conversations, and cuts off the turns running in 2 of them.');
  });
});
