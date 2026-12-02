// What a `tessera` caller may see and name.
//
// This Mac's `tessera` reaches every host. A host's reaches only that host, unless the user
// gave it full access: then it is as This Mac's. The app knows the caller by the socket the
// request came in on (`sockets/hosts/<via>.sock`), never by what the request says, so a program
// on a host can't claim to be This Mac.
//
// A host's caller is given only its own host and sessions, so a match, an "any of" list or an
// absolute path never involves another host. A `word:` in front that isn't its own host is
// refused with the same words whether or not that host exists, and other hosts' names are never
// shown.

import { handle, resolveTarget, splitHost, via, type CLICommand, type CLIHost, type CLISession, type Place, type Result, type Target } from './cli';
import { hasPrefix } from './text';

export interface Caller {
  /** The host entry it runs on. This Mac's `tessera`: This Mac's entry, or null when there is none. */
  host: number | null;
  /** Every host: This Mac's `tessera` always, a host's when the user gave it full access. */
  full: boolean;
}

/** A host entry as the scope needs it. */
export interface ScopeHost { id: string; local: boolean; fullAccess: boolean }

/**
 * Who sent a request, from the socket it came in on: "mac" or a host's via. null when the
 * socket is no host's (the host was removed), or two hosts' ids start alike so it could be
 * either's (a hand-edited state.json): such a request is refused.
 */
export function callerFor(socket: string, hosts: readonly ScopeHost[]): Caller | null {
  if (socket === 'mac') {
    const local = hosts.findIndex((h) => h.local);
    return { host: local < 0 ? null : local, full: true };
  }
  const matches = hosts.flatMap((h, i) => (!h.local && via(h.id) === socket ? [i] : []));
  const i = matches[0];
  const h = i === undefined ? undefined : hosts[i];
  return h === undefined || i === undefined || matches.length > 1 ? null : { host: i, full: h.fullAccess };
}

/** Whether a caller may reach the host at `index` (for `wait`, asked again as it goes). */
export function mayReach(c: Caller, index: number): boolean {
  return c.full || c.host === index;
}

export const removedHost = 'This host is no longer in Tessera.';

export function refusal(hostName: string): string {
  return `Not allowed from ${hostName}. Give it full access in Tessera to reach other hosts.`;
}

/** The hosts a caller may see, as indexes into the app's hosts. */
export function visibleHosts(c: Caller, count: number): number[] {
  if (c.full) return Array.from({ length: count }, (_, i) => i);
  return c.host === null ? [] : [c.host];
}

/**
 * The `word:` in front of a target or path, or null when there is none. "~/x", "/x:y" and
 * "./a:b" have none; nor do a line and column ("notes.md:12", "x:3:4").
 */
export function hostWord(text: string): { word: string; rest: string } | null {
  const t = text.trim();
  const colon = t.indexOf(':');
  if (colon <= 0) return null;
  const word = t.slice(0, colon), rest = t.slice(colon + 1);
  if (word.includes('/') || hasPrefix(word, '~') || hasPrefix(word, '.')) return null;
  if (/^\d+(:\d+)?$/.test(rest)) return null;
  return { word, rest };
}

/**
 * A caller's own `host:` in front is taken off (as `splitHost` does); any other is refused.
 * For a caller with full access, nothing is refused.
 */
function refused(c: Caller, text: string, hosts: readonly CLIHost[]): string | null {
  if (c.full || c.host === null) return null;
  const w = hostWord(text);
  const own = hosts[c.host];
  if (w === null || own === undefined) return null;
  return handle(w.word) === handle(own.name) ? null : refusal(own.name);
}

/** The session (and pane) a target names, among what the caller may name. */
export function resolveFor(c: Caller, input: string, hosts: readonly CLIHost[], sessions: readonly CLISession[], here: Place): Result<Target> {
  if (c.full) return resolveTarget(input, hosts, sessions, here);
  const own = c.host === null ? undefined : hosts[c.host];
  if (c.host === null || own === undefined) return { ok: false, message: removedHost };
  const no = refused(c, input, hosts);
  if (no !== null) return { ok: false, message: no };
  const index: number[] = [];
  const mine: CLISession[] = [];
  sessions.forEach((s, i) => { if (s.host === c.host) { index.push(i); mine.push({ ...s, host: 0 }); } });
  const r = resolveTarget(input, [own], mine, { ...here, host: here.host === c.host ? 0 : null });
  return r.ok ? { ok: true, value: { ...r.value, session: index[r.value.session] ?? -1 } } : r;
}

/**
 * The host a file or folder argument is on, and the path on it: `open` and `new`. A `host:`
 * names one; else it is the caller's, else (This Mac with no entry of its own) the first that
 * is connected. A caller limited to its host never falls back to another. `relative`: relative
 * paths start from the caller's folder.
 */
export function pathFor(c: Caller, arg: string, hosts: readonly CLIHost[], firstReady: number | null):
Result<{ host: number | null; path: string; relative: boolean }> {
  const no = refused(c, arg, hosts);
  if (no !== null) return { ok: false, message: no };
  if (!c.full) {
    if (c.host === null) return { ok: false, message: removedHost };
    return { ok: true, value: { host: c.host, path: hostWord(arg)?.rest ?? arg, relative: true } };
  }
  const split = splitHost(arg, hosts);
  if (split.host !== null) return { ok: true, value: { host: split.host, path: split.rest, relative: split.host === c.host } };
  if (c.host !== null) return { ok: true, value: { host: c.host, path: arg, relative: true } };
  return { ok: true, value: { host: firstReady, path: arg, relative: false } };
}

/**
 * Every argument of a command that names a session, pane or file, so each is checked before
 * anything runs. A new command must say what it takes here (the switch is exhaustive), so none
 * slips past the scope. `everyHost`: with no target it covers every host the caller may see.
 */
export function namedBy(cmd: CLICommand): { targets: string[]; paths: string[]; everyHost: boolean } {
  const none = { targets: [], paths: [], everyHost: false };
  switch (cmd.kind) {
    case 'help': case 'context': return none;
    case 'sessions': case 'agents': return { ...none, everyHost: true };
    case 'seen': return cmd.target === null ? { ...none, everyHost: true } : { ...none, targets: [cmd.target] };
    case 'go': case 'send': case 'read': case 'wait': case 'keys': case 'type': case 'write': case 'watch':
    case 'answer': case 'interrupt':
      return { ...none, targets: [cmd.target] };
    case 'quit': case 'delete': return { ...none, targets: [cmd.session] };
    case 'tab': return { ...none, targets: cmd.in === null ? [] : [cmd.in] };
    case 'open': return { ...none, paths: [cmd.target] };
    case 'new': return { ...none, paths: [cmd.folder] };
  }
}

/** Why a host's `tessera` may not approve or deny: what an agent would run is the person's to allow. */
export const answerNeedsFull = 'Only This Mac’s tessera, or a host’s with Full Access for tessera, may approve or deny.';

/** Refuses a command up front when any of its arguments reaches past the caller's host. */
export function checkScope(c: Caller, cmd: CLICommand, hosts: readonly CLIHost[]): string | null {
  // An agent on a host answering its own questions would be no question at all.
  if (cmd.kind === 'answer' && !c.full) return answerNeedsFull;
  const n = namedBy(cmd);
  for (const t of [...n.targets, ...n.paths]) {
    const no = refused(c, t, hosts);
    if (no !== null) return no;
  }
  return null;
}
