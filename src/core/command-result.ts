// What running a command gave: on this Mac, over a host's shell channel, or in an ssh session
// of its own. 0.2 folded "ssh failed" into the exit status (255, or -1 when it couldn't start),
// so a command that timed out looked like one that ran, and a local list that timed out showed
// no sessions. Here each way of failing has a field, and `transportFailed` says which of them
// mean the host wasn't reached.

import { lines, trimWhitespace } from './text';

export interface CommandResult {
  /** The exit status, or null when the command didn't exit by itself (killed, or never started). */
  status: number | null;
  /** The signal that ended it ("SIGTERM"), or null. */
  signal: string | null;
  /** Killed because it ran past its time. */
  timedOut: boolean;
  /** The program couldn't be started at all; `stderr` says why. */
  couldNotStart: boolean;
  /** It went over ssh, so a 255 is ssh's own failure. */
  overSSH: boolean;
  /** sshd refused one more session on the connection (MaxSessions). The connection is fine. */
  sessionRefused: boolean;
  stdout: string;
  stderr: string;
  /** stdout as bytes (files read from a host). */
  data: Uint8Array;
}

export function commandResult(r: Partial<CommandResult> & { status: number | null }): CommandResult {
  return {
    signal: null, timedOut: false, couldNotStart: false, overSSH: false, sessionRefused: false,
    stdout: '', stderr: '', data: new Uint8Array(), ...r,
  };
}

export const succeeded = (r: CommandResult): boolean => r.status === 0 && !r.timedOut;

/**
 * The host wasn't reached, so the answer says nothing about it: ssh failed, the command
 * couldn't start, or it timed out. A refused session isn't one: the connection is up, and
 * only that request failed.
 */
export function transportFailed(r: CommandResult): boolean {
  if (r.couldNotStart || r.timedOut) return true;
  return r.overSSH && r.status === 255 && !r.sessionRefused;
}

/** What the mux client prints when the master's connection won't take another session. */
export function sessionWasRefused(stderr: string): boolean {
  return /session open refused by peer/i.test(stderr);
}

/** The last line that says something, for error messages: stderr's, else stdout's. */
export function summary(r: CommandResult): string {
  if (r.timedOut) return 'it timed out';
  if (r.sessionRefused) return 'the host allows no more ssh sessions on this connection (MaxSessions)';
  const text = r.stderr === '' ? r.stdout : r.stderr;
  const last = lines(text).map(trimWhitespace).filter((l) => l !== '').at(-1);
  if (last !== undefined) return last;
  if (r.status !== null) return `exit status ${String(r.status)}`;
  return r.signal === null ? 'it did not run' : `it was stopped (${r.signal})`;
}
