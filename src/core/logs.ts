// The app's logs, in the profile's Logs folder, as 0.2 writes them:
//  - web.log: what the zellij pages report going wrong;
//  - commands.log: every `tessera` command and what came of it, since agents act on their own;
//  - install.log: the full output of every install.
// A log past 1 MB is started again when the app opens it.

import { prettyJSON } from './cli';
import type { CommandResult } from './command-result';
import { graphemes, splitWhere } from './text';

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

// Swift's Character.isNewline.
const newlines = new Set(['\n', '\r', '\r\n', '\u000B', '\u000C', '\u0085', '\u2028', '\u2029']);

/**
 * A `tessera` command in commands.log (a `noteLine`), as 0.2 writes it: each argument cut to 200 characters
 * and quoted when it has a space, a quote or a line break (or is empty), the status, and the
 * answer's first line when it isn't 200. `place` is the caller as its socket says; what the
 * request claimed (`posted`, its via) is added, quoted, when it says otherwise, since a program
 * on a host can post anything.
 */
export function commandNote(place: string, posted: string | null, args: readonly string[], status: number, body: string): string {
  const shown = args.map((a) => {
    const g = graphemes(a);
    const cut = g.length > 200 ? `${g.slice(0, 200).join('')}…` : a;
    return cut === '' || graphemes(cut).some((c) => c === ' ' || c === '"' || newlines.has(c)) ? prettyJSON(cut) : cut;
  });
  const claim = posted === null ? '' : ` (posted via ${prettyJSON(posted)})`;
  // Swift's split(separator:): empty lines are skipped, and "\r\n" is one character, not "\n".
  const first = splitWhere(body, (c) => c === '\n')[0] ?? '';
  return `${place}${claim}: tessera ${shown.join(' ')} → ${String(status)}${status === 200 ? '' : ` ${first}`}`;
}

/** One run in install.log: a header, its output, and its stderr when it wrote any. */
export function installEntry(d: Date, host: string, what: string, r: CommandResult): string {
  const err = r.stderr === '' ? '' : `\n-- stderr --\n${r.stderr}`;
  return `==== ${isoSeconds(d)} ${what} on ${host}: exit ${String(r.status ?? -1)}\n${r.stdout}${err}\n`;
}
