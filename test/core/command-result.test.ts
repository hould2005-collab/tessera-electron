import { describe, expect, test } from 'vitest';
import { commandResult as r, sessionWasRefused, succeeded, summary, transportFailed } from '../../src/core/command-result';

describe('command results', () => {
  test.each([
    [r({ status: 0 }), false, 'ran'],
    [r({ status: 3 }), false, "the script's own failure"],
    [r({ status: 255 }), false, 'a local script that exits 255'],
    [r({ status: 255, overSSH: true }), true, "ssh's own failure"],
    [r({ status: 255, overSSH: true, sessionRefused: true }), false, 'a refused session: the connection is fine'],
    [r({ status: null, couldNotStart: true }), true, "couldn't start"],
    [r({ status: null, signal: 'SIGTERM', timedOut: true }), true, 'timed out (0.2 counted a local one as a run)'],
  ])('transportFailed %#: %s', (res, want, _why) => { expect(transportFailed(res)).toBe(want); });

  test('a timed-out command did not succeed, even with status 0', () => {
    expect(succeeded(r({ status: 0, timedOut: true }))).toBe(false);
    expect(succeeded(r({ status: 0 }))).toBe(true);
  });

  test.each([
    [r({ status: 1, stderr: 'first\n  oops  \n\n' }), 'oops'],
    [r({ status: 1, stdout: 'out\r\nlast\r\n' }), 'last'],
    [r({ status: 1, stdout: 'not this', stderr: 'this' }), 'this'],
    [r({ status: 7 }), 'exit status 7'],
    [r({ status: null, signal: 'SIGKILL' }), 'it was stopped (SIGKILL)'],
    [r({ status: null, timedOut: true, stderr: 'partial' }), 'it timed out'],
    [r({ status: 255, sessionRefused: true, stderr: 'x' }), 'the host allows no more ssh sessions on this connection (MaxSessions)'],
  ])('summary %#', (res, want) => { expect(summary(res)).toBe(want); });

  test("ssh's mux client refusing a session", () => {
    expect(sessionWasRefused('mux_client_request_session: session request failed: Session open refused by peer\n')).toBe(true);
    expect(sessionWasRefused('Connection closed by remote host')).toBe(false);
  });
});
