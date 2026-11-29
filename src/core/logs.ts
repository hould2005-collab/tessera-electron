// The app's logs, in the profile's Logs folder, as 0.2 writes them:
//  - web.log: what the zellij pages report going wrong;
//  - commands.log: every `tessera` command and what came of it, since agents act on their own;
//  - install.log: the full output of every install.
// A log past 1 MB is started again when the app opens it.

import type { CommandResult } from './command-result';

export const logTrimAt = 1_000_000;

export type LogName = 'web' | 'commands' | 'install';

export function logFile(logsFolder: string, name: LogName): string {
  return `${logsFolder}/${name}.log`;
}

/** An ISO date in UTC with whole seconds, as Swift's `.iso8601` format writes it. */
export function isoSeconds(d: Date): string {
  return d.toISOString().replace(/\.\d+Z$/, 'Z');
}

/** web.log's lines carry milliseconds. */
export function webLogLine(d: Date, line: string): string {
  return `${d.toISOString()} ${line}\n`;
}

/** commands.log's lines. */
export function noteLine(d: Date, line: string): string {
  return `${isoSeconds(d)} ${line}\n`;
}

/** One run in install.log: a header, its output, and its stderr when it wrote any. */
export function installEntry(d: Date, host: string, what: string, r: CommandResult): string {
  const err = r.stderr === '' ? '' : `\n-- stderr --\n${r.stderr}`;
  return `==== ${isoSeconds(d)} ${what} on ${host}: exit ${String(r.status ?? -1)}\n${r.stdout}${err}\n`;
}
