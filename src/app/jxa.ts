// JavaScript for Automation (osascript): the Mac's AppKit pieces Electron has none of.

import { execFile } from 'node:child_process';

/** What the script returned; osascript adds a line break, which goes. */
export function jxa(script: string, args: readonly string[], timeoutMs = 10_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script, ...args], { timeout: timeoutMs, maxBuffer: 256 << 20 }, (e, out) => {
      if (e !== null) reject(new Error(e.message)); else resolve(out.endsWith('\n') ? out.slice(0, -1) : out);
    });
  });
}
