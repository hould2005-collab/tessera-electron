// What `standardConflict` decides from: the executables running, and whether `mac.sock` answers.
// Read before the store listens there, since listening takes over a socket it finds.

import { execFile } from 'node:child_process';
import { connect } from 'node:net';

/**
 * The executable path of every process of this user's (`ps -U <uid> -o comm=`), or null when
 * ps fails. Another user's 0.2 has its own socket, settings and state, and they can't quit it.
 */
export function runningExecutables(): Promise<string[] | null> {
  return new Promise((resolve) => {
    execFile('/bin/ps', ['-U', String(process.getuid?.() ?? ''), '-o', 'comm='], { maxBuffer: 8 * 1024 * 1024 }, (e, out) => {
      resolve(e === null ? out.split('\n').filter((l) => l.trim() !== '') : null);
    });
  });
}

/** Whether something accepts a connection on the socket at `path` within `ms`. */
export function socketAnswers(path: string, ms = 1000): Promise<boolean> {
  return new Promise((resolve) => {
    const c = connect(path);
    const done = (v: boolean) => { clearTimeout(timer); c.destroy(); resolve(v); };
    const timer = setTimeout(() => { done(false); }, ms);
    c.once('connect', () => { done(true); });
    c.once('error', () => { done(false); });
  });
}
