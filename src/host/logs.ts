// The app's log files (core/logs.ts has what goes in them). Writes to one file go one after
// another, so lines never interleave; a write that fails is dropped, since a log must never
// stop the app.

import { appendFile, mkdir, rm, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { logFile, logTrimAt, type LogName } from '../core/logs';
import { abbreviate } from '../core/session-name';

export class LogFile {
  private chain: Promise<void> = Promise.resolve();
  private opened = false;

  /** `displayPath` is what messages show, e.g. "~/Library/Logs/ZellijManager/install.log". */
  constructor(readonly path: string, readonly displayPath: string) {}

  write(text: string): Promise<void> {
    this.chain = this.chain.then(async () => {
      if (!this.opened) {
        this.opened = true;
        await mkdir(dirname(this.path), { recursive: true });
        const size = await stat(this.path).then((s) => s.size, () => 0);
        if (size > logTrimAt) await rm(this.path, { force: true });
      }
      await appendFile(this.path, text);
    }).catch(() => undefined);
    return this.chain;
  }
}

export type Logs = Record<LogName, LogFile>;

export function appLogs(logsFolder: string, home: string): Logs {
  const file = (n: LogName) => { const p = logFile(logsFolder, n); return new LogFile(p, abbreviate(p, home)); };
  return { web: file('web'), commands: file('commands'), install: file('install') };
}
