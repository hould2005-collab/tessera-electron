import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { holdProtocol } from '../../src/core/hold-frames';
import { holdWindow, notSpoken, oldestSpoken, serverStanding, startedByOther } from '../../src/core/hold-window';
import { sessionItems } from '../../src/core/store-rules';
import { startedByHelp, startedByTag } from '../../src/core/sidebar';
import { sampleFolder, sampleScript, sentNow, understood, type HoldSample } from '../support/hold-sample';

describe("the window of hold's protocols", () => {
  test("the app's own and at most the one before", () => {
    expect(holdWindow).toEqual({ from: oldestSpoken, to: holdProtocol });
    expect([holdProtocol, holdProtocol - 1]).toContain(oldestSpoken);
  });
  test('a server in it is spoken to; one below was started by an older Tessera, one above by a newer', () => {
    const w = { from: 4, to: 5 };
    expect([0, 3, 4, 5, 6, 99].map((p) => serverStanding(p, w))).toEqual(['older', 'older', 'spoken', 'spoken', 'newer', 'newer']);
    expect(serverStanding(holdProtocol)).toBe('spoken');
    expect(serverStanding(holdProtocol + 1)).toBe('newer');
    expect(serverStanding(oldestSpoken - 1)).toBe('older');
  });
  test('what it is called, and why it is not opened', () => {
    expect([startedByOther('older'), startedByOther('newer')]).toEqual(['Started by an older Tessera', 'Started by a newer Tessera']);
    expect(notSpoken('older', '~/x', 'server')).toContain('started by an older Tessera');
    expect(notSpoken('newer', '~/x', 'server')).toContain('started by a newer Tessera');
  });
  test("in the sidebar: the row says so, and stays a session that can be ended", () => {
    const items = sessionItems([{ path: '~/a', lastOpened: null }], [
      { name: '~∕a', exited: false, startedBy: 'older' }, { name: '~∕b', exited: false, startedBy: 'newer' }, { name: '~∕c', exited: false },
    ]);
    expect(items.map((i) => [i.displayPath, i.status, i.startedBy])).toEqual([['~/a', 'running', 'older'], ['~/b', 'running', 'newer'], ['~/c', 'running', undefined]]);
    expect([startedByTag('older'), startedByTag('newer')]).toEqual(['older Tessera', 'newer Tessera']);
    expect(startedByHelp('older')).toBe('Started by an older Tessera: it can be ended, not opened here');
  });
});

// Each protocol in the window has a session recorded with a server of it
// (test/fixtures/hold-p<k>/, test/support/hold-sample.ts). The app's side is run against it.
describe("the app's side, against a recorded session of each protocol it speaks", () => {
  const fixtures = join(import.meta.dirname, '../fixtures');
  const kept = readdirSync(fixtures).filter((n) => /^hold-p[0-9]+$/.test(n) && existsSync(join(fixtures, n, 'session.json')));

  test.each(kept)('%s: what the app sends is what it sent then, and it reads what the server said as it did then', (name) => {
    const sample = JSON.parse(readFileSync(join(fixtures, name, 'session.json'), 'utf8')) as HoldSample;
    expect(`hold-p${String(sample.protocol)}`).toBe(name);
    expect(serverStanding(sample.protocol)).toBe('spoken');
    // An older protocol's sample is the start of the script: its steps, in order.
    expect(sample.steps.map((s) => s.name)).toEqual(sampleScript.slice(0, sample.steps.length).map((s) => s.name));
    const now = sentNow(sampleFolder(sample));
    for (const step of sample.steps) expect(now[step.name], step.name).toBe(step.sent);
    const read = understood(sample);
    expect(read).toEqual(JSON.parse(readFileSync(join(fixtures, name, 'understood.json'), 'utf8')));
    // And none of it is passed over unread.
    expect(Object.values(read).flat().filter((l) => / unread$|^\S unknown$/.test(l))).toEqual([]);
    expect(read.problem).toBeUndefined();
  });
});
