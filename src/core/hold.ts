// hold on a host, as the app sees it (M7 step 5): which of its binaries a host takes, whether
// the one there is the one the app carries, and what `hold list` says. The scripts that check,
// write and run it are in hold-scripts.ts; the binary and its protocol in hold/ (Go).
//
// On a host it is `bin/hold` in the profile's config folder, beside `tessera`, and its
// sessions' sockets are in `hold/` there (AGENTS.md rule 5). The app writes the binary only
// when the build id it says differs from the one the app carries.

import { maxWrite } from './hold-frames';
import { notSpoken, serverStanding } from './hold-window';
import type { Result } from './cli';
import { succeeded, summary, transportFailed, type CommandResult } from './command-result';
import { asInt, asObject, asObjects, asString, parseJSON } from './json';
import type { ListedSession } from './parsing';

/** Where the app's own copies are: in a packaged app's Resources, else beside the built main (`out/hold`, from scripts/hold.sh). */
export function holdBinaries(o: { packaged: boolean; resources: string; main: string }): string {
  return o.packaged ? `${o.resources}/hold` : `${o.main.replace(/\/[^/]+\/*$/, '')}/hold`;
}

/**
 * The binary for a `uname -sm` ("darwin-arm64", as scripts/hold.sh names them), or why there
 * is none: the host then keeps to zellij.
 */
export function holdTarget(system: string): Result<string> {
  const to = holdTargets.find(([said]) => said === system)?.[1];
  return to === undefined ? { ok: false, message: `hold has no build for ${system === '' ? 'an unknown system' : system}.` } : { ok: true, value: to };
}

const holdTargets: readonly (readonly [string, string])[] = [
  ['Darwin arm64', 'darwin-arm64'], ['Darwin x86_64', 'darwin-amd64'],
  ['Linux aarch64', 'linux-arm64'], ['Linux arm64', 'linux-arm64'], ['Linux x86_64', 'linux-amd64'],
];

export interface HoldVersion {
  build: string;
  protocol: number;
}

export interface HoldManifest extends HoldVersion {
  /** By target ("linux-arm64"): the file's name beside the manifest. */
  targets: Readonly<Record<string, { file: string; size: number; sha256: string }>>;
}

/** `out/hold/manifest.json`, as scripts/hold.sh writes it; null when it can't be read as one. */
export function parseHoldManifest(text: string): HoldManifest | null {
  const o = asObject(parseJSON(text));
  const version = o === null ? null : versionOf(o);
  const listed = o === null ? null : asObject(o.targets);
  if (version === null || listed === null) return null;
  const targets: Record<string, { file: string; size: number; sha256: string }> = {};
  for (const [name, v] of Object.entries(listed)) {
    const t = asObject(v);
    const file = asString(t?.file), size = asInt(t?.size), sha256 = asString(t?.sha256);
    // A name only: it is joined to the manifest's folder.
    if (file === null || size === null || sha256 === null || size < 1 || !/^[A-Za-z0-9._-]+$/.test(file) || file.startsWith('.')) return null;
    targets[name] = { file, size, sha256 };
  }
  return { ...version, targets };
}

function versionOf(o: Record<string, unknown>): HoldVersion | null {
  const build = asString(o.build), protocol = asInt(o.protocol);
  return build === null || protocol === null || !/^[0-9A-Za-z._-]+$/.test(build) ? null : { build, protocol };
}

/** What `hold version` printed; null when nothing there answered as hold does. */
export function parseHoldVersion(output: string): HoldVersion | null {
  const o = asObject(parseJSON(output.trim()));
  return o === null ? null : versionOf(o);
}

/** `hold version`'s own line for a version, to compare with what a new binary says. */
export const holdVersionLine = (v: HoldVersion): string => `{"build":${JSON.stringify(v.build)},"protocol":${String(v.protocol)}}`;

/**
 * Whether the app writes its binary: only when the host's says another build id, or nothing.
 * The same id is the same bytes (scripts/hold.sh), so a connect by the same build writes nothing.
 */
export function holdNeedsWriting(there: HoldVersion | null, carried: HoldVersion): boolean {
  return there?.build !== carried.build;
}

/**
 * Whether the app can use the hold a host has: it speaks the protocol the app does. An older
 * build left by a failed write still lists and ends its sessions when it does.
 */
export function holdUsable(there: HoldVersion | null, carried: HoldVersion): boolean {
  return there?.protocol === carried.protocol;
}

/**
 * How a check of a host's hold ended.
 *  - `ready`: there is one the app can use.
 *  - `unusable`: there is none and there won't be on this connection (no build for the system,
 *    a write that failed for good with no older hold to use). New sessions are zellij's.
 *  - `unreached`: the host didn't answer (a refused ssh session, a timeout, a lost connection),
 *    which says nothing about its hold: what was known stays, and it is asked again.
 *    `timedOut`: the command ran there and hung, which a few times in a row is an answer
 *    (`holdGaveUp`).
 */
export type HoldCheck =
  | { kind: 'ready'; version: HoldVersion; wrote: boolean; note: string | null }
  | { kind: 'unusable'; message: string }
  | { kind: 'unreached'; message: string; timedOut: boolean };

/** The command ran on the host and ended by itself, so its status is the host's own word. */
export function holdAnswered(r: CommandResult): boolean {
  return r.status !== null && !r.timedOut && !r.sessionRefused && !transportFailed(r);
}

/** After `holdVersionScript`: what it says is there, or that the host wasn't reached (the script itself never fails). */
export function afterHoldAsked(asked: CommandResult, host: string): { there: HoldVersion | null } | { kind: 'unreached'; message: string; timedOut: boolean } {
  if (!holdAnswered(asked) || asked.status !== 0) return { kind: 'unreached', message: `Couldn't ask ${host} for its hold: ${summary(asked)}`, timedOut: asked.timedOut };
  return { there: parseHoldVersion(asked.stdout) };
}

/**
 * A write that isn't made or didn't work, for `why`: an older hold that speaks the app's
 * protocol stays in use; without one, `otherwise` says whether there is no hold or no answer.
 */
export function withoutWrite(there: HoldVersion | null, carried: HoldVersion, why: string, otherwise: 'unusable' | 'unreached'): HoldCheck {
  if (there !== null && holdUsable(there, carried)) return { kind: 'ready', version: there, wrote: false, note: why };
  return otherwise === 'unusable' ? { kind: 'unusable', message: why } : { kind: 'unreached', message: why, timedOut: false };
}

/**
 * After `installHoldScript`. `failed` is a write the host itself turned down (no room, a home
 * that runs nothing, the wrong bytes) or one that timed out (a link too slow for 3 MB in the
 * time given, a binary whose `version` hangs): the same build would fail again, so it isn't
 * sent again in this run of the app, rather than at every poll. One that never reached the
 * host (a refused or lost ssh session) is tried again.
 */
export function afterHoldWrite(sent: CommandResult, there: HoldVersion | null, carried: HoldVersion, host: string): { check: HoldCheck; failed: string | null } {
  if (holdAnswered(sent) && succeeded(sent)) return { check: { kind: 'ready', version: { build: carried.build, protocol: carried.protocol }, wrote: true, note: null }, failed: null };
  const why = `Couldn't write hold on ${host}: ${summary(sent)}`;
  const definite = holdAnswered(sent) || sent.timedOut;
  return { check: withoutWrite(there, carried, why, definite ? 'unusable' : 'unreached'), failed: definite ? why : null };
}

/** How many of hold's commands may time out in a row on a host before the app stops asking. */
export const holdTimeouts = 3;

/**
 * hold's version check or its list timed out `inARow` times: the command ran and hung each
 * time, so hold isn't used on this host until the next connect, rather than every start being
 * refused for as long as it hangs. Its last list stays, so no name it held is started again.
 */
export const holdGaveUp = (inARow: number): boolean => inARow >= holdTimeouts;

export const holdHangs = (host: string): string =>
  `hold on ${host} didn't answer ${String(holdTimeouts)} times in a row, so it isn't used until the next connect.`;

/**
 * Whether the app speaks the protocol of the server that keeps a session: one in its window
 * (hold-window.ts). A server outside it would refuse the app's hello, or say what the app
 * can't read, so the app keeps no terminal for it and opens no channel to it.
 */
export const holdSpeaks = (s: { protocol: number }): boolean => serverStanding(s.protocol) === 'spoken';

/** Why a session whose server the app doesn't speak to can't be opened, read or written to. */
export function holdOtherProtocol(s: { name: string; protocol: number }, host: string): string {
  const standing = serverStanding(s.protocol);
  return notSpoken(standing === 'spoken' ? 'older' : standing, s.name, host);
}

/** A session as hold lists it: the app's `ListedSession`, with what else hold says of it. */
export interface HoldSession extends ListedSession {
  holder: 'hold';
  folder: string;
  /** Its socket's name in the sockets' folder, which `hold list` names a server by when it doesn't answer. */
  socket: string;
  /** Connections to its server now: the app's link, when there is one. */
  clients: number;
  /** The build of the server that keeps it, which may be older than `bin/hold`. */
  build: string;
  /** The protocol its server speaks: a session started by another build's hold may speak one outside the app's window (`holdSpeaks`, `startedBy`). */
  protocol: number;
  /** Its panes' ids: the app keeps a headless terminal for each (`PaneMirror`). */
  panes: number[];
}

export interface HoldListed {
  sessions: HoldSession[];
  /** Sockets whose server is there but didn't answer in time (`"answering": false`). */
  silent: string[];
}

/**
 * Parses `hold list`: a line of JSON per session. `now` is in seconds, for how long ago each
 * was started, said as zellij's list says it ("2h 45m 13s"). A session whose panes have all
 * ended is kept until the app has seen it: it lists as ended, as a zellij session kept to be
 * resumed does, though hold never starts one again. A server that didn't answer is a line with
 * its socket alone. A line that is neither is passed over.
 */
export function parseHoldList(text: string, now: number): HoldListed {
  const sessions: HoldSession[] = [];
  const silent: string[] = [];
  for (const line of text.split('\n')) {
    const o = asObject(parseJSON(line));
    if (o === null) continue;
    const socket = asString(o.socket) ?? '';
    if (o.answering === false) {
      if (socket !== '' && !silent.includes(socket)) silent.push(socket);
      continue;
    }
    const name = asString(o.name), created = asInt(o.created), panes = asObjects(o.panes);
    if (name === null || name === '' || created === null || panes === null) continue;
    if (sessions.some((s) => s.name === name)) continue;
    const protocol = asInt(o.protocol) ?? 0;
    const standing = serverStanding(protocol);
    sessions.push({
      name, holder: 'hold', created: ago(now - created),
      ...(standing === 'spoken' ? {} : { startedBy: standing }),
      exited: panes.every((p) => p.ended === true),
      folder: asString(o.folder) ?? '', socket, clients: asInt(o.clients) ?? 0, build: asString(o.build) ?? '',
      protocol,
      panes: panes.map((p) => asInt(p.id)).filter((id): id is number => id !== null && id > 0),
    });
  }
  return { sessions, silent: silent.filter((k) => !sessions.some((s) => s.socket === k)) };
}

/**
 * hold's sessions after a list: those that answered, and for each server that didn't, the
 * session that socket had in the list before, as it was. So a server slow for one poll keeps
 * its name, and the name isn't taken for free meanwhile. A silent socket nobody knew stays out.
 */
export function holdListAfter(before: readonly HoldSession[], listed: HoldListed): HoldSession[] {
  const kept = before.filter((s) => s.socket !== '' && listed.silent.includes(s.socket) && !listed.sessions.some((l) => l.name === s.name));
  return [...listed.sessions, ...kept];
}

/** What starting a session says while the host's hold hasn't been checked on this connection. */
export const holdNotAnswering = (host: string): string => `hold isn't answering on ${host} yet: try again in a moment.`;

function ago(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const parts = [[Math.floor(s / 86400), 'd'], [Math.floor(s / 3600) % 24, 'h'], [Math.floor(s / 60) % 60, 'm'], [s % 60, 's']] as const;
  const from = parts.findIndex(([n]) => n > 0);
  return `${parts.slice(from < 0 ? 3 : from).map(([n, unit]) => `${String(n)}${unit}`).join(' ')} ago`;
}

/** What a hold session can't do yet, said plainly (commits 4 and 5, steps 6 and 7 bring them). */
export const notYet = (what: string): string => `${what} isn't there yet for this kind of session.`;

/**
 * What a hold session's terminal says while it has no link to its pane (M7 step 5, commit 4):
 * the host isn't connected, its hold hasn't answered yet or can't be used, or the link is
 * being started.
 */
export function holdWaiting(o: { host: string; connected: boolean; state: 'unknown' | 'ready' | 'unusable'; problem: string | null }): string {
  if (!o.connected) return `Not connected to ${o.host}.`;
  switch (o.state) {
    case 'unknown': return `hold isn't answering on ${o.host} yet.`;
    case 'unusable': return o.problem ?? `${o.host} has no hold.`;
    case 'ready': return o.problem ?? `Connecting to hold on ${o.host}.`;
  }
}

/** Why hold didn't take what a verb wrote to a pane (`tessera send`, `keys`, `type`, `write`), from its refusal. */
export function holdRefused(what: string, why: string, session: string, pane: number): string {
  if (why === 'no pane') return `${session} has no pane ${String(pane)}.`;
  if (what === 'input' && why === 'full') return `The program in pane ${String(pane)} of ${session} isn't reading: only part of that was written.`;
  if (what === 'input' && why === 'too long') return `That is too long to write at once: ${String(maxWrite >> 10)} KB is the most.`;
  if (what === 'input' && why === 'busy') return `The terminal showing pane ${String(pane)} of ${session} is still drawing it: try again.`;
  if (what === 'input' && why === 'ended') return `Pane ${String(pane)} of ${session} has ended.`;
  if (what === 'open') return `hold couldn't open a pane in ${session}: ${why}`;
  return `hold refused ${what === '' ? 'it' : what}: ${why}`;
}

/**
 * Why a verb's channel to a session closed before its work was done. `wrote`: its input had
 * gone out by then, so nobody knows whether the program got it, and the message says so: a
 * caller told "didn't answer" sends it again.
 */
export function holdChannelClosed(why: 'no session' | 'ended' | 'refused' | 'link' | 'timeout', session: string, host: string, wrote = false): string {
  const unsure = wrote ? ' It may have been written.' : '';
  switch (why) {
    case 'no session': return `${session} isn't running in hold on ${host}.`;
    case 'ended': return `${session} ended.${unsure}`;
    case 'timeout': return `hold on ${host} didn't answer for ${session}.${unsure}`;
    case 'refused': case 'link': return `The link to hold on ${host} dropped.${unsure}`;
  }
}

/** How long after a paste its Return is written: a program reading a paste takes a Return that comes with it as part of the text (zellij's `paneSend` waits as long). */
export const sendReturnAfterMs = 200;

/** How long a pane opened for a tab is waited for after its job gave up, to close it: nobody would. */
export const lateTabMs = 60_000;

/**
 * What `tessera send` writes: the paste, then Return on its own after `sendReturnAfterMs`.
 * As zellij's path has it: no text, no paste; and text that ends in a line end with `enter`
 * gives one Return, not two.
 */
export function sendParts(text: string, enter: boolean, bracketed: boolean): { paste: string | null; enter: boolean } {
  // Inside the marks a line end is text, as in zellij's paste; outside it is a Return already.
  const body = enter && !bracketed ? text.replace(/(\r\n|\r|\n)$/, '') : text;
  return { paste: body === '' ? null : body, enter };
}
