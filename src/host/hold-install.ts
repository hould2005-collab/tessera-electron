// Putting the app's hold on a host (M7 step 5), on connect: the host's `bin/hold` is asked its
// build id over the shell channel, and only when that differs from the one the app carries
// does the binary go, as the input of a script in an ssh session of its own (the channel takes
// no input). The decisions are in src/core/hold.ts, the scripts in hold-scripts.ts.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Result } from '../core/cli';
import { succeeded, summary, transportFailed } from '../core/command-result';
import { holdNeedsWriting, holdTarget, holdUsable, parseHoldManifest, parseHoldVersion, type HoldVersion } from '../core/hold';
import { holdVersionScript, installHoldScript } from '../core/hold-scripts';
import type { HolderHost } from './holder-host';

export interface HoldReady {
  /** What the host's `bin/hold` now says of itself. */
  version: HoldVersion;
  /** The binary was written on this connect. */
  wrote: boolean;
  /** A write that failed while the hold already there can still be used, or null. */
  note: string | null;
}

/**
 * Makes sure the host has a hold the app can use. `binaries` is the folder on this Mac with
 * the app's copies and their manifest (scripts/hold.sh); `system` is the host's `uname -sm`.
 * A problem leaves the host to zellij; it never fails the connect.
 */
export async function ensureHold(host: HolderHost, binaries: string, system: string): Promise<Result<HoldReady>> {
  const target = holdTarget(system);
  if (!target.ok) return target;
  const manifest = parseHoldManifest(await readFile(join(binaries, 'manifest.json'), 'utf8').catch(() => ''));
  if (manifest === null) return { ok: false, message: `The app has no hold to install (${binaries}/manifest.json): scripts/hold.sh builds it.` };
  const entry = manifest.targets[target.value];
  if (entry === undefined) return { ok: false, message: `The app's hold has no ${target.value} build.` };

  const asked = await host.run(holdVersionScript(host.side), { timeoutMs: 15_000, rerun: true });
  if (transportFailed(asked) || asked.sessionRefused || !succeeded(asked)) return { ok: false, message: `Couldn't ask ${host.name} for its hold: ${summary(asked)}` };
  const there = parseHoldVersion(asked.stdout);
  if (there !== null && !holdNeedsWriting(there, manifest)) return { ok: true, value: { version: there, wrote: false, note: null } };

  // The older one stays in use when the new one can't be written and they speak alike.
  const kept = (why: string): Result<HoldReady> => there !== null && holdUsable(there, manifest)
    ? { ok: true, value: { version: there, wrote: false, note: why } }
    : { ok: false, message: why };
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await readFile(join(binaries, entry.file)));
  } catch (e) {
    return kept(`Couldn't read the app's hold for ${target.value}: ${e instanceof Error ? e.message : String(e)}`);
  }
  // The bytes' own length, not the manifest's: signing the app signs its macOS binaries again.
  const sent = await host.runDirect(installHoldScript(host.side, bytes.length, manifest), { timeoutMs: 300_000, input: bytes });
  if (!succeeded(sent)) return kept(`Couldn't write hold on ${host.name}: ${summary(sent)}`);
  return { ok: true, value: { version: { build: manifest.build, protocol: manifest.protocol }, wrote: true, note: null } };
}
