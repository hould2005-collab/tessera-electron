// hold on a host, as the app sees it (M7 step 5): which of its binaries a host takes, whether
// the one there is the one the app carries, and what `hold list` says. The scripts that check,
// write and run it are in hold-scripts.ts; the binary and its protocol in hold/ (Go).
//
// On a host it is `bin/hold` in the profile's config folder, beside `tessera`, and its
// sessions' sockets are in `hold/` there (AGENTS.md rule 5). The app writes the binary only
// when the build id it says differs from the one the app carries.

import type { Result } from './cli';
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

/** A session as hold lists it: the app's `ListedSession`, with what else hold says of it. */
export interface HoldSession extends ListedSession {
  holder: 'hold';
  folder: string;
  /** Connections to its server now: the app's link, when there is one. */
  clients: number;
  /** The build of the server that keeps it, which may be older than `bin/hold`. */
  build: string;
}

/**
 * Parses `hold list`: a line of JSON per session. `now` is in seconds, for how long ago each
 * was started, said as zellij's list says it ("2h 45m 13s"). A session whose panes have all
 * ended is kept until the app has seen it: it lists as ended, as a zellij session kept to be
 * resumed does, though hold never starts one again. A line that isn't a session is passed over.
 */
export function parseHoldList(text: string, now: number): HoldSession[] {
  const out: HoldSession[] = [];
  for (const line of text.split('\n')) {
    const o = asObject(parseJSON(line));
    const name = asString(o?.name), created = asInt(o?.created), panes = asObjects(o?.panes);
    if (o === null || name === null || name === '' || created === null || panes === null) continue;
    if (out.some((s) => s.name === name)) continue;
    out.push({
      name, holder: 'hold', created: ago(now - created),
      exited: panes.every((p) => p.ended === true),
      folder: asString(o.folder) ?? '', clients: asInt(o.clients) ?? 0, build: asString(o.build) ?? '',
    });
  }
  return out;
}

function ago(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const parts = [[Math.floor(s / 86400), 'd'], [Math.floor(s / 3600) % 24, 'h'], [Math.floor(s / 60) % 60, 'm'], [s % 60, 's']] as const;
  const from = parts.findIndex(([n]) => n > 0);
  return `${parts.slice(from < 0 ? 3 : from).map(([n, unit]) => `${String(n)}${unit}`).join(' ')} ago`;
}

/** What a hold session can't do yet, said plainly (commits 4 and 5, steps 6 and 7 bring them). */
export const notYet = (what: string): string => `${what} isn't there yet for this kind of session.`;
