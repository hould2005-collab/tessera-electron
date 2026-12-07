// The data folder's stamp (src/core/data-folders.ts): a count that goes up with the first save
// of every run of the app. A newer build's import keeps the count it took, and so knows, when
// it is started again after a rollback, that this folder was used since.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readStamp, stampFile, stampText } from '../core/data-folders';

export class DataStamp {
  private stamped = false;

  constructor(private readonly folder: string, private readonly log: (line: string) => void) {}

  /** Before anything is written in the folder: this run's first raises the count. */
  readonly saving = (): void => {
    if (this.stamped) return;
    this.stamped = true;
    const file = join(this.folder, stampFile);
    try {
      mkdirSync(this.folder, { recursive: true });
      let was: string | null = null;
      try { was = readFileSync(file, 'utf8'); } catch { /* the first */ }
      writeFileSync(`${file}.part`, stampText(readStamp(was) + 1));
      renameSync(`${file}.part`, file);
    } catch (e) {
      // The save goes on: at worst a later import doesn't see this run.
      this.log(`couldn't stamp ${this.folder}: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
}
