import { describe, expect, test } from 'vitest';
import { afterWake, Connection, PollHealth } from '../../src/core/connection';

describe('a connection', () => {
  test('a flow steps, gets ready, and the backoff starts again', () => {
    const c = new Connection();
    const f = c.begin('Connecting to server');
    expect(c.step(f, 'Looking for zellij')).toBe(true);
    expect(c.state).toEqual({ kind: 'connecting', step: 'Looking for zellij' });
    expect(c.fail(f, 'nope')).toBe(1);
    const g = c.retry(f, 'Connecting to server');
    expect(g).not.toBeNull();
    expect(c.fail(g ?? 0, 'nope')).toBe(2);
    const h = c.retry(g ?? 0, 'again') ?? 0;
    expect(c.ready(h)).toBe(true);
    expect(c.state).toEqual({ kind: 'ready' });
    expect(c.fail(c.begin('x'), 'later')).toBe(1);
  });

  test('backoff: 1, 2, 4 … to 30 s', () => {
    const c = new Connection();
    const delays: number[] = [];
    for (let i = 0; i < 8; i++) delays.push(c.fail(c.begin('x'), 'no') ?? -1);
    expect(delays).toEqual([1, 2, 4, 8, 16, 30, 30, 30]);
  });

  // 0.2 bug 1: a flow that was replaced could still fail the host or make it ready.
  test('a replaced flow changes nothing', () => {
    const c = new Connection();
    const old = c.begin('Connecting');
    const fresh = c.begin('Connecting');
    expect(c.ready(old)).toBe(false);
    expect(c.fail(old, 'stale')).toBeNull();
    expect(c.step(old, 'Signing in')).toBe(false);
    expect(c.state).toEqual({ kind: 'connecting', step: 'Connecting' });
    expect(c.live(fresh)).toBe(true);
  });

  test('a retry whose time came after the user reconnected does nothing', () => {
    const c = new Connection();
    const f = c.begin('x');
    c.fail(f, 'no');
    c.begin('the user');
    expect(c.retry(f, 'x')).toBeNull();
  });

  test('the master dropping: reconnecting at once, then the backoff', () => {
    const c = new Connection();
    c.ready(c.begin('x'));
    const lost = c.lost('Reconnecting to server');
    expect(c.state).toEqual({ kind: 'connecting', step: 'Reconnecting to server' });
    expect(lost.delay).toBe(1);
    expect(c.retry(lost.flow, 'Reconnecting to server')).not.toBeNull();
  });

  test('stopping makes every flow stale', () => {
    const c = new Connection();
    const f = c.begin('x');
    c.stop();
    expect(c.ready(f)).toBe(false);
    expect(c.state).toEqual({ kind: 'idle' });
  });

  // 0.2 bug 4: after a wake, failed hosts waited out their backoff.
  test.each([
    [{ kind: 'ready' } as const, 'check'],
    [{ kind: 'failed', message: 'x' } as const, 'connect'],
    [{ kind: 'connecting', step: 'x' } as const, 'nothing'],
    [{ kind: 'idle' } as const, 'nothing'],
  ])('after a wake: %j', (s, want) => { expect(afterWake(s)).toBe(want); });
});

describe('the session poll', () => {
  test('every 4th poll asks the web server too', () => {
    const p = new PollHealth();
    expect(Array.from({ length: 8 }, () => p.next().checkWeb)).toEqual([false, false, false, true, false, false, false, true]);
  });
  test('two lists missed in a row reconnect; one is forgiven', () => {
    const p = new PollHealth();
    expect(p.record(false, null)).toBe(false);
    expect(p.record(true, null)).toBe(false);
    expect(p.record(false, null)).toBe(false);
    expect(p.record(false, null)).toBe(true);
  });

  // 0.2 counted the polls that didn't ask the web server as fine, so it never noticed one that stopped.
  test('two web checks missed reconnect, though the lists between them were fine', () => {
    const p = new PollHealth();
    const polls: string[] = [];
    for (let i = 0; i < 6; i++) {
      const { checkWeb } = p.next();
      polls.push(checkWeb ? 'web' : 'list');
      if (p.record(true, checkWeb ? false : null)) { polls.push('reconnect'); break; }
    }
    // After the first miss the next poll asks again.
    expect(polls).toEqual(['list', 'list', 'list', 'web', 'web', 'reconnect']);
  });

  test('a web check that answers again is forgiven', () => {
    const p = new PollHealth();
    for (let i = 0; i < 3; i++) p.next();
    expect([p.next().checkWeb, p.record(true, false)]).toEqual([true, false]);
    expect([p.next().checkWeb, p.record(true, true)]).toEqual([true, false]);
    expect(p.next().checkWeb).toBe(false);
  });
});
