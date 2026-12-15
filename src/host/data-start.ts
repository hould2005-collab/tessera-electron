// The app's start, for its data (docs/ISOLATION.md): the profile's `data-v<D>` folder made
// ready before anything reads it, and the older versions' seen to. What to do with each folder
// is `verdict`'s (src/core/spaces.ts); this carries it out.
//
// - The standard and test profiles: the build's folder is made from an older one when that is
//   due (`dataStanding`: none yet, or the older one was used since), a pure step a version
//   (`importData`), written beside and renamed into place; a folder it replaces is renamed
//   aside. Then the folders no build needs any more are removed: none while an import is owed
//   (one that failed, noted in the build's folder and tried again at the next run).
// - The dev profile takes only the hosts of the newest older version, removes the older
//   versions' data, and ends what they left running on this Mac. Hosts over ssh are seen to as
//   they connect (`HostDeps.olderDev`). A version whose app is running is left alone.

import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { succeeded, summary } from '../core/command-result';
import {
  dataFiles, dataStanding, importData, importedFile, importedText, importOwed, readDataFolder, readImported, readStamp, replacedName, stampFile,
  type DataFolder, type DataStanding, type DataStep, type DataTexts,
} from '../core/data-folders';
import { holdWindow } from '../core/hold-window';
import { dataFolderName, devProfile, firstNamedDevVersion, macSocket, type Profile } from '../core/profile';
import { cleanSpacesScript, olderDevVersions, olderSpacesScript, parseOlderSpaces, removedVersions, seededState, verdict, type Standing } from '../core/spaces';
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

export interface DataStartOptions {
  profile: Profile;
  home: string;
  tmp: string;
  env: Record<string, string>;
  log: (line: string) => void;
  /** The clock, in ms: for the name a replaced folder is kept under. */
  now: () => number;
}

/** Makes the profile's data folder ready. For dev, also what its hosts need (`OlderDev`); null otherwise. */
export async function startData(o: DataStartOptions): Promise<OlderDev | null> {
  if (o.profile.name === 'dev') return startDevData(o);
  startVersionedData(o);
  return null;
}

function dataFolders(support: string): DataFolder[] {
  let names: string[] = [];
  try { names = readdirSync(support); } catch { /* none */ }
  return names.map(readDataFolder).filter((f): f is DataFolder => f !== null);
}

const readText = (file: string): string | null => { try { return readFileSync(file, 'utf8'); } catch { return null; } };

/** The standard and test profiles: import when due, then remove what no build needs. */
export function startVersionedData(o: Pick<DataStartOptions, 'profile' | 'log' | 'now'> & { steps?: Readonly<Record<number, DataStep>> }): void {
  const { profile, log } = o;
  const support = profile.folders.support, current = profile.dataVersion;
  const part = `${profile.dataFolder}.part`;
  // Left by an import the app quit in the middle of: one app runs per profile, so it is stale.
  rmSync(part, { recursive: true, force: true });
  const text = (version: number, file: string) => readText(join(support, dataFolderName(version), file));
  const stand = (): { folders: DataFolder[]; at: Standing } => {
    const folders = dataFolders(support);
    const standing: DataStanding = dataStanding({
      current, folders, count: (v) => readStamp(text(v, stampFile)), importedOf: (v) => readImported(text(v, importedFile)),
    });
    return { folders, at: { profile: profile.name, data: current, standing, window: holdWindow } };
  };

  const before = stand();
  const source = before.folders.find((f) => verdict({ kind: 'data', ...f }, before.at) === 'import');
  // An import that was due and failed: nothing is removed, in this run or a later one, until it
  // is made; the build's folder records it as owed, so the next run tries again.
  let failed = false;
  if (source !== undefined) {
    const texts: DataTexts = {};
    for (const f of dataFiles) { const t = text(source.version, f); if (t !== null) texts[f] = t; }
    const made = importData(texts, source.version, current, o.steps);
    if (!made.ok) {
      failed = true;
      log(`Data version ${String(current)}: ${made.message}; nothing was imported.`);
    } else {
      let aside: string | null = null;
      try {
        mkdirSync(part, { recursive: true });
        for (const f of dataFiles) { const t = made.value[f]; if (t !== undefined) writeFileSync(join(part, f), t); }
        writeFileSync(join(part, importedFile), importedText({ from: source.version, count: readStamp(text(source.version, stampFile)) }));
        if (existsSync(profile.dataFolder)) {
          aside = replacedName(current, new Date(o.now()));
          renameSync(profile.dataFolder, join(support, aside));
        }
        renameSync(part, profile.dataFolder);
        log(`Data version ${String(current)}: imported from version ${String(source.version)}${aside === null ? '' : `, used since; what was here is kept as “${aside}”`}.`);
      } catch (e) {
        failed = true;
        rmSync(part, { recursive: true, force: true });
        log(`Data version ${String(current)}: couldn't import from version ${String(source.version)}: ${e instanceof Error ? e.message : String(e)}`);
        // What was moved aside for the import comes back, so the build starts with what it had.
        if (aside !== null && !existsSync(profile.dataFolder)) {
          try { renameSync(join(support, aside), profile.dataFolder); } catch { log(`Data version ${String(current)}: what was here is kept as “${aside}”.`); }
        }
      }
    }
    if (failed) {
      try {
        mkdirSync(profile.dataFolder, { recursive: true });
        writeFileSync(join(profile.dataFolder, importedFile), importedText({ from: source.version, count: importOwed }));
      } catch (e) {
        log(`Data version ${String(current)}: couldn't note the import as owed: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  }

  if (failed) { log(`Data version ${String(current)}: no older data folder is removed until the import is made.`); return; }
  // With the import done.
  const after = stand();
  for (const f of after.folders) {
    if (verdict({ kind: 'data', ...f }, after.at) !== 'remove') continue;
    rmSync(join(support, f.name), { recursive: true, force: true });
    log(`Data version ${String(current)}: removed “${f.name}”, which no build reads any more.`);
  }
}

async function startDevData(o: DataStartOptions): Promise<OlderDev> {
  const { profile, log } = o;
  const current = profile.dataVersion;
  const at = (v: number): Profile => devProfile(o.home, o.tmp, v);
  // The versions before Tessera's own names had support folders of their own; those since, a data folder in this one.
  let names: string[] = [];
  try { names = readdirSync(dirname(profile.folders.support)); } catch { /* none */ }
  const named = dataFolders(profile.folders.support).filter((f) => !f.replaced && f.version >= firstNamedDevVersion && f.version < current).map((f) => f.version);
  const older = [...new Set([...olderDevVersions(names, current), ...named])].sort((a, b) => a - b);
  const answers = await Promise.all(older.map((v) => socketAnswers(macSocket(at(v), o.home))));
  const running = (v: number): boolean => answers[older.indexOf(v)] === true;
  const newest = older.at(-1) ?? null;
  const standing = (importDue: boolean): Standing => ({
    profile: 'dev', data: current, window: holdWindow, standing: { newestOlder: newest, source: newest, importDue, madeFrom: null },
  });

  // The hosts of the newest older version; one whose state can't be read is passed over for the one before.
  const due = !existsSync(join(profile.dataFolder, 'state.json'));
  if (newest !== null && due && verdict({ kind: 'data', version: newest, replaced: false, running: running(newest) }, standing(due)) === 'import') {
    for (const v of [...older].reverse()) {
      const text = readText(join(at(v).dataFolder, 'state.json'));
      const s = text === null ? null : parseState(text);
      if (s === null) continue;
      mkdirSync(profile.dataFolder, { recursive: true });
      writeFileSync(join(profile.dataFolder, 'state.json'), stateText(seededState(s)));
      log(`Dev data version ${String(current)}: took the hosts of version ${String(v)}.`);
      break;
    }
  }

  const keep: number[] = [];
  for (const v of older) {
    if (verdict({ kind: 'data', version: v, replaced: false, running: running(v) }, standing(false)) !== 'remove') { keep.push(v); continue; }
    const p = at(v);
    // Never this version's own folders: from the names on, only the data folder is a version's.
    const gone = v < firstNamedDevVersion ? Object.values(p.folders) : [p.dataFolder];
    for (const f of gone) rmSync(f, { recursive: true, force: true });
  }
  if (keep.length > 0) log(`Dev data versions ${keep.join(', ')} are running, so they are left as they are.`);

  // This Mac as a host: what older versions left in ~/.config and its socket folders.
  const found = await run('/bin/sh', ['-c', olderSpacesScript(current, keep)], { env: o.env, timeoutMs: 30_000 });
  const spaces = parseOlderSpaces(found.stdout);
  if (spaces.length > 0) {
    const r = await run('/bin/sh', ['-c', cleanSpacesScript(spaces, null, { tmp: o.tmp })], { env: o.env, timeoutMs: 90_000 });
    if (succeeded(r)) log(`This Mac: ended and removed what dev data versions ${removedVersions(r.stdout).join(', ')} left.`);
    else log(`This Mac: couldn't end what older dev data versions left: ${summary(r)}`);
  }
  return { current, keep, tmp: o.tmp };
}
