import type { HolderKind } from './holder';
import { count, lines, trimWhitespace } from './text';

/** A session as its holder lists it: for zellij, as `zellij list-sessions --no-formatting` reports it. */
export interface ListedSession {
  name: string;
  /** Which holder keeps it, so the host knows whom to ask about it. */
  holder: HolderKind;
  exited: boolean;
  /** "2h 45m 13s ago" */
  created: string;
  /**
   * Its holder's server speaks a protocol outside the app's window (hold-window.ts): started
   * by an older or a newer Tessera. It is listed and can be ended, not opened.
   */
  startedBy?: 'older' | 'newer';
}

/** A session as parsed from a holder's own list, which doesn't say whose it is (0.2's parser answers this). */
export type ParsedSession = Omit<ListedSession, 'holder'>;

/** A holder's parsed list, as its own. */
export function listedBy(holder: HolderKind, parsed: readonly ParsedSession[]): ListedSession[] {
  return parsed.map((s) => ({ ...s, holder }));
}

/**
 * Parses `zellij list-sessions -n`:
 *   adventurous-galaxy [Created 2h 45m 13s ago]
 *   ~∕code∕proj [Created 3s ago] (current)
 *   old [Created 1d ago] (EXITED - attach to resurrect)
 */
export function sessions(text: string): ParsedSession[] {
  const out: ParsedSession[] = [];
  for (const line of lines(text)) {
    const at = line.lastIndexOf(' [Created ');
    if (at < 0) continue;
    const name = line.slice(0, at);
    if (name === '') continue;
    const rest = line.slice(at + ' [Created '.length);
    const created = rest.split(']', 1)[0] ?? '';
    out.push({ name, exited: rest.includes('(EXITED'), created });
  }
  return out;
}

/**
 * The "NAME: TOKEN" line `zellij web --create-token` prints. zellij picks the name
 * (token_1, token_2, …): 0.46 refuses --token-name next to --create-token.
 */
export function createdToken(text: string): { name: string; token: string } | null {
  for (const raw of lines(text)) {
    const line = trimWhitespace(raw);
    const sep = line.indexOf(': ');
    if (sep < 0) continue;
    const name = line.slice(0, sep);
    const tok = line.slice(sep + 2).split(' ').find((p) => p !== '');
    if (tok === undefined || name === '' || name.includes(' ') || count(tok) < 16 || !/^[0-9a-fA-F-]+$/.test(tok)) continue;
    return { name, token: tok };
  }
  return null;
}

/** First "http(s)://host:port" port in `zellij web --status` output. */
export function portInStatus(text: string): number | null {
  const m = /https?:\/\/[^\s:/]+:(\d{2,5})/.exec(text);
  return m?.[1] === undefined ? null : Number(m[1]);
}

/** "zellij 0.46.1" -> [0, 46, 1] */
export function version(text: string): [number, number, number] | null {
  const m = /(\d+)\.(\d+)\.(\d+)/.exec(text);
  if (m?.[1] === undefined || m[2] === undefined || m[3] === undefined) return null;
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

/** key=value lines from the probe script. */
export function keyValues(text: string): Record<string, string> {
  const d: Record<string, string> = {};
  for (const line of lines(text)) {
    const eq = line.indexOf('=');
    if (eq < 0) continue;
    const k = trimWhitespace(line.slice(0, eq));
    if (k === '' || !/^[\p{Alphabetic}_]+$/u.test(k)) continue;
    d[k] = line.slice(eq + 1);
  }
  return d;
}
