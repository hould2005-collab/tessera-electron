// The counts of what the person does in the app (`src/core/usage.ts`), kept in usage.json in
// the profile's support folder, on this Mac only. Written whole a little after a change, so a
// burst of keys is one write, and at quit.

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { isoSeconds } from '../core/logs';
import { addUse, noUsage, parseUsage, usageText, type UsageCounts, type Via } from '../core/usage';

/** How long after a change the file is written. */
export const usageWriteMs = 2000;

export interface UsageDeps {
  file: string;
  log(line: string): void;
  /** The clock, in ms: for the name a file it can't read is kept under. */
  now(): number;
  writeMs?: number;
}

export class Usage {
  private all: UsageCounts = noUsage();
  private timer: NodeJS.Timeout | null = null;
  private saving: Promise<void> = Promise.resolve();
  /** The file couldn't be read or put aside: it isn't written over. */
  private frozen = false;
  private stopped = false;

  constructor(private readonly d: UsageDeps) {}

  /** Reads the counts kept from before. A file of another version is kept aside, and counting starts again. */
  async load(): Promise<void> {
    let text: string;
    try {
      text = await readFile(this.d.file, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
      this.frozen = true;
      this.d.log(`couldn't read ${this.d.file}: ${String(e)}; it isn't written this time`);
      return;
    }
    const kept = parseUsage(text);
    if (kept !== null) { this.all = kept; return; }
    const stamp = isoSeconds(new Date(this.d.now())).replaceAll(':', '-');
    const aside = `${this.d.file.replace(/\.json$/, '')} ${stamp} unreadable.json`;
    const moved = await rename(this.d.file, aside).then(() => true, (e: unknown) => { this.d.log(`couldn't keep ${this.d.file} aside: ${String(e)}`); return false; });
    this.frozen = !moved;
    this.d.log(`couldn't read ${this.d.file}${moved ? `; kept as ${aside}` : ''}`);
  }

  get counts(): UsageCounts { return this.all; }

  add(id: string, via: Via): void {
    this.all = addUse(this.all, id, via);
    if (this.timer !== null || this.stopped) return;
    this.timer = setTimeout(() => { this.timer = null; this.save(); }, this.d.writeMs ?? usageWriteMs);
    // A write still waiting never keeps the process up: quitting writes it (`stop`).
    this.timer.unref();
  }

  /** Writes what is waiting now, and waits for it. */
  async flush(): Promise<void> {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
      this.save();
    }
    await this.saving;
  }

  /** Quitting: what is waiting is written. */
  async stop(): Promise<void> {
    this.stopped = true;
    await this.flush();
  }

  /** In order, whole: a new file renamed over the old. */
  private save(): void {
    if (this.frozen) return;
    const text = usageText(this.all);
    const file = this.d.file;
    this.saving = this.saving.then(async () => {
      await mkdir(file.slice(0, file.lastIndexOf('/')), { recursive: true });
      const part = `${file}.${String(process.pid)}.part`;
      await writeFile(part, text);
      await rename(part, file);
    }).catch((e: unknown) => { this.d.log(`couldn't save ${file}: ${String(e)}`); });
  }
}
