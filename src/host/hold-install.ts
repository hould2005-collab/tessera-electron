// Putting the app's hold on a host (M7 step 5): the host's `bin/hold` is asked its build id
// over the shell channel, and only when that differs from the one the app carries does the
// binary go, as the input of a script in an ssh session of its own (the channel takes no
// input). The decisions are in src/core/hold.ts, the scripts in hold-scripts.ts.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterHoldAsked, afterHoldWrite, holdNeedsWriting, holdTarget, parseHoldManifest, withoutWrite, type HoldCheck } from '../core/hold';
import { holdVersionScript, installHoldScript } from '../core/hold-scripts';
import type { HolderHost } from './holder-host';

/**
 * Makes sure the host has a hold the app can use. `binaries` is the folder on this Mac with
 * the app's copies and their manifest (scripts/hold.sh); `system` is the host's `uname -sm`.
 * `failed` has the builds whose write this host turned down in this run of the app, with why:
 * such a build isn't sent again, and one turned down here is added.
 */
export async function ensureHold(host: HolderHost, binaries: string, system: string, failed: Map<string, string>): Promise<HoldCheck> {
  const target = holdTarget(system);
  if (!target.ok) return { kind: 'unusable', message: target.message };
  const manifest = parseHoldManifest(await readFile(join(binaries, 'manifest.json'), 'utf8').catch(() => ''));
  if (manifest === null) return { kind: 'unusable', message: `The app has no hold to install (${binaries}/manifest.json): scripts/hold.sh builds it.` };
  const entry = manifest.targets[target.value];
  if (entry === undefined) return { kind: 'unusable', message: `The app's hold has no ${target.value} build.` };

  const asked = afterHoldAsked(await host.run(holdVersionScript(host.side), { timeoutMs: 15_000, rerun: true }), host.name);
  if ('kind' in asked) return asked;
  const { there } = asked;
  if (there !== null && !holdNeedsWriting(there, manifest)) return { kind: 'ready', version: there, wrote: false, note: null };

  const before = failed.get(manifest.build);
  if (before !== undefined) return withoutWrite(there, manifest, `${before} (not tried again until the app starts again)`, 'unusable');
  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await readFile(join(binaries, entry.file)));
  } catch (e) {
    return withoutWrite(there, manifest, `Couldn't read the app's hold for ${target.value}: ${e instanceof Error ? e.message : String(e)}`, 'unusable');
  }
  // The bytes' own length, not the manifest's: signing the app signs its macOS binaries again.
  const sent = await host.runDirect(installHoldScript(host.side, bytes.length, manifest), { timeoutMs: 300_000, input: bytes });
  const after = afterHoldWrite(sent, there, manifest, host.name);
  if (after.failed !== null) failed.set(manifest.build, after.failed);
  return after.check;
}
