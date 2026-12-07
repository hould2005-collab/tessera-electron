// The dev app's start, for its older data versions (src/core/dev-spaces.ts): its hosts taken
// from the newest, and of each older one whose app isn't running, its folders on this Mac
// removed and what it left running here ended. Hosts over ssh are seen to as they connect
// (`HostDeps.olderDev`).

import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { succeeded, summary } from '../core/command-result';
import { cleanSpacesScript, olderDevVersions, olderSpacesScript, parseOlderSpaces, removedVersions, seededState } from '../core/dev-spaces';
import { devProfile, macSocket, type Profile } from '../core/profile';
import { parseState, stateText } from '../core/state-file';
import { run } from './process';
import { socketAnswers } from './standard-check';

/** What a host needs to end older versions' things: this version, and those whose app is running. */
export interface OlderDev {
  current: number;
  keep: readonly number[];
  /** This Mac's temp folder, where its zellij socket folders are. */
  tmp: string;
}

export async function startDevData(o: {
  profile: Profile; current: number; home: string; tmp: string; env: Record<string, string>; log(line: string): void;
}): Promise<OlderDev> {
  let names: string[] = [];
  try { names = readdirSync(dirname(o.profile.folders.support)); } catch { /* none */ }
  const older = olderDevVersions(names, o.current);
  const running = await Promise.all(older.map((v) => socketAnswers(macSocket(devProfile(o.home, o.tmp, v), o.home))));
  const keep = older.filter((_v, i) => running[i] === true);

  const state = join(o.profile.folders.support, 'state.json');
  if (!existsSync(state)) {
    for (const v of [...older].reverse()) {
      let text: string;
      try { text = readFileSync(join(devProfile(o.home, o.tmp, v).folders.support, 'state.json'), 'utf8'); } catch { continue; }
      const s = parseState(text);
      if (s === null) continue;
      writeFileSync(state, stateText(seededState(s)));
      o.log(`Dev data version ${String(o.current)}: took the hosts of version ${String(v)}.`);
      break;
    }
  }

  // Only those with folders of their own (`olderDevVersions`): never this version's.
  for (const v of older.filter((x) => !keep.includes(x))) {
    for (const f of Object.values(devProfile(o.home, o.tmp, v).folders)) rmSync(f, { recursive: true, force: true });
  }
  if (keep.length > 0) o.log(`Dev data versions ${keep.join(', ')} are running, so they are left as they are.`);

  // This Mac as a host: what older versions left in ~/.config and its socket folders.
  const found = await run('/bin/sh', ['-c', olderSpacesScript(o.current, keep)], { env: o.env, timeoutMs: 30_000 });
  const spaces = parseOlderSpaces(found.stdout);
  if (spaces.length > 0) {
    const r = await run('/bin/sh', ['-c', cleanSpacesScript(spaces, null, { tmp: o.tmp })], { env: o.env, timeoutMs: 90_000 });
    if (succeeded(r)) o.log(`This Mac: ended and removed what dev data versions ${removedVersions(r.stdout).join(', ')} left.`);
    else o.log(`This Mac: couldn't end what older dev data versions left: ${summary(r)}`);
  }
  return { current: o.current, keep, tmp: o.tmp };
}
