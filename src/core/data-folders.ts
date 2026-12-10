// A profile's data on this Mac, by version (docs/ISOLATION.md): `data-v<D>` in the support
// folder holds what a later run reads back. A build whose folder isn't there makes it from the
// newest older one, a pure step a version, and never writes the older one again, so the build
// before finds its data whole after a rollback.
//
// Each folder has a stamp, a count that goes up with the first save of every run of the app.
// An import keeps the count it took. A build that finds the older folder's count changed knows
// the older build was used since (a rollback), and imports again: what was used last wins, and
// the folder it replaces is renamed aside.
//
// What to do with each folder found is `verdict`'s (spaces.ts); src/host/data-start.ts does it.

import type { Result } from './cli';
import { asInt, asObject, parseJSON } from './json';
import { isoSeconds } from './logs';
import { dataFolderName } from './profile';

/** What a data folder holds: each is read back by a later run. */
export const dataFiles = ['state.json', 'settings.json', 'agent-tabs.json', 'usage.json', 'Setup Prompt.md'] as const;
export type DataFile = (typeof dataFiles)[number];
/** A folder's files as text; one that isn't there is left out. */
export type DataTexts = Partial<Record<DataFile, string>>;

/** The folder's own two, which an import never carries over. */
export const stampFile = 'stamp.json';
export const importedFile = 'imported.json';

export interface DataFolder {
  name: string;
  version: number;
  /** Set aside by an import that replaced it ("data-v2 2026-12-08T10-00-00Z replaced"): never read. */
  replaced: boolean;
}

/** A name in the support folder as a data folder; null for anything else there. */
export function readDataFolder(name: string): DataFolder | null {
  const m = /^data-v([1-9][0-9]*)( .+ replaced)?$/.exec(name);
  return m === null ? null : { name, version: Number(m[1]), replaced: m[2] !== undefined };
}

/** The name a folder is set aside under when an import replaces it. */
export function replacedName(version: number, at: Date): string {
  return `${dataFolderName(version)} ${isoSeconds(at).replaceAll(':', '-')} replaced`;
}

// MARK: The stamp, and what an import took

/** stamp.json's count; 0 for none, or one that can't be read. */
export function readStamp(text: string | null): number {
  const n = text === null ? null : asInt(asObject(parseJSON(text))?.count);
  return n !== null && n >= 0 ? n : 0;
}

export const stampText = (count: number): string => `${JSON.stringify({ count })}\n`;

/** imported.json: the version a folder was made from, and that folder's count then. */
export interface Imported { from: number; count: number }

export function readImported(text: string | null): Imported | null {
  const o = text === null ? null : asObject(parseJSON(text));
  const from = asInt(o?.from), count = asInt(o?.count);
  return from === null || count === null ? null : { from, count };
}

export const importedText = (i: Imported): string => `${JSON.stringify(i)}\n`;

/**
 * `imported.json`'s count when an import was due and failed: made from that version at a count
 * no folder has, so the next run imports again, even once this one has saved in the folder
 * (one with no record would be taken for a first run's, and the older folders removed).
 */
export const importOwed = -1;

export interface DataStanding {
  /** The newest version below the build's that has a folder; null for none. */
  newestOlder: number | null;
  /** The version to import from, when one is due: `newestOlder`, or the one below it that was used since. */
  source: number | null;
  /** The build's folder is to be made from `source` now. */
  importDue: boolean;
  /** The version the build's folder was made from, while that folder is there: it is kept as long. */
  madeFrom: number | null;
}

/**
 * Where a profile's data stands, from what is in its support folder (folders set aside don't
 * count). An import is due when the build has no folder yet, or when the folder it would be
 * made from isn't the one it was made from, as that one was then: an older build was used
 * since (a rollback). `count` is a version's stamp now, `importedOf` what its folder was made from.
 *
 * The source is the newest older version, unless that one was itself made from one below it
 * that has changed since: then that one was used last, and it is the source.
 */
export function dataStanding(o: {
  current: number; folders: readonly DataFolder[]; count(version: number): number; importedOf(version: number): Imported | null;
}): DataStanding {
  const whole = new Set(o.folders.filter((f) => !f.replaced).map((f) => f.version));
  const older = [...whole].filter((v) => v < o.current);
  if (older.length === 0) return { newestOlder: null, source: null, importDue: false, madeFrom: null };
  const newestOlder = Math.max(...older);
  let source = newestOlder;
  for (;;) {
    const from = o.importedOf(source);
    if (from === null || from.from >= source || !whole.has(from.from) || o.count(from.from) === from.count) break;
    source = from.from;
  }
  if (!whole.has(o.current)) return { newestOlder, source, importDue: true, madeFrom: null };
  const made = o.importedOf(o.current);
  // Made by a first run with nothing older: nothing says an older folder is its source. (A run
  // whose import failed says so: `importOwed`.)
  if (made === null) return { newestOlder, source, importDue: false, madeFrom: null };
  const madeFrom = whole.has(made.from) && made.from < o.current ? made.from : null;
  if (made.from === source) return { newestOlder, source, importDue: made.count !== o.count(source), madeFrom };
  // Another folder than it was made from: one a rolled-back build made. Only if that build saved in it.
  return { newestOlder, source, importDue: o.count(source) > 0, madeFrom };
}

// MARK: The import, a step a version

/** Makes the next version's files from a version's. Pure: texts in, texts out. */
export type DataStep = (older: DataTexts) => DataTexts;

/**
 * `dataSteps[k]` makes version k + 1's files from version k's. The change that raises
 * `dataVersion` adds the step from the version before, and a sample of the new version
 * (test/fixtures/data-v<D>); test/core/versions.test.ts imports every sample up to the build's.
 * None yet: 1 is the first.
 */
export const dataSteps: Readonly<Record<number, DataStep>> = {};

/** A version's files as the build's version has them, each step in turn. */
export function importData(texts: DataTexts, from: number, to: number, steps: Readonly<Record<number, DataStep>> = dataSteps): Result<DataTexts> {
  let at = { ...texts };
  for (let v = from; v < to; v++) {
    const step = steps[v];
    if (step === undefined) return { ok: false, message: `no import from data version ${String(v)} to ${String(v + 1)}` };
    try {
      at = step(at);
    } catch (e) {
      return { ok: false, message: `the import from data version ${String(v)} to ${String(v + 1)} failed: ${e instanceof Error ? e.message : String(e)}` };
    }
  }
  return { ok: true, value: at };
}
