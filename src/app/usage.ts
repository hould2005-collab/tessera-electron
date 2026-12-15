// The counts of what the person does in the app (`src/core/usage.ts`), kept in usage.json in
// the profile's data folder, on this Mac only. Written whole a little after a change, so a
// burst of keys is one write, and at quit; once quitting has begun, at each change.

import { mkdir, readdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { isoSeconds } from '../core/logs';
import { addUse, noUsage, parseUsage, usageText, type UsageCounts, type Via } from '../core/usage';

/** How long after a change the file is written. */
export const usageWriteMs = 2000;

export interface UsageDeps {
  file: string;
  /** Told before each write of the file (`DataStamp.saving`). */
  saving?(): void;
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

  /**
   * Reads the counts kept from before. A file of another version is kept aside, and counting
   * starts again; one read only in part is kept aside too, and counting goes on from that part.
   */
  async load(): Promise<void> {
    await this.clearParts();
    let text: string;
    try {
      text = await readFile(this.d.file, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
      this.frozen = true;
      this.d.log(`couldn't read ${this.d.file}: ${String(e)}; it isn't written this time`);
      return;
    }
    const read = parseUsage(text);
    if (read !== null) this.all = read.counts;
    if (read?.lost === false) return;
    const why = read === null ? 'unreadable' : 'partly read';
    const stamp = isoSeconds(new Date(this.d.now())).replaceAll(':', '-');
    const aside = `${this.d.file.replace(/\.json$/, '')} ${stamp} ${why}.json`;
    const moved = await rename(this.d.file, aside).then(() => true, (e: unknown) => { this.d.log(`couldn't keep ${this.d.file} aside: ${String(e)}`); return false; });
    this.frozen = !moved;
    this.d.log(`couldn't read ${read === null ? '' : 'all of '}${this.d.file}${moved ? `; kept as ${aside}` : ''}`);
  }

  /**
   * A `.part` left by a write the app quit in the middle of. One app runs per profile
   * (`requestSingleInstanceLock`), and this one hasn't written yet, so any there is stale.
   */
  private async clearParts(): Promise<void> {
    const cut = this.d.file.lastIndexOf('/');
    const dir = this.d.file.slice(0, cut);
    const name = this.d.file.slice(cut + 1);
    const names = await readdir(dir).catch(() => [] as string[]);
    for (const n of names) {
      if (!n.startsWith(`${name}.`) || !/^\.\d+\.part$/.test(n.slice(name.length))) continue;
      await unlink(`${dir}/${n}`).catch((e: unknown) => { this.d.log(`couldn't remove ${dir}/${n}: ${String(e)}`); });
    }
  }

  get counts(): UsageCounts { return this.all; }

  add(id: string, via: Via): void {
    this.all = addUse(this.all, id, via);
    // Quitting: main may stop waiting before the next timer would fire (`quitWaitMs`).
    if (this.stopped) { this.save(); return; }
    if (this.timer !== null) return;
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
      this.d.saving?.();
      await mkdir(file.slice(0, file.lastIndexOf('/')), { recursive: true });
      const part = `${file}.${String(process.pid)}.part`;
      await writeFile(part, text);
      await rename(part, file);
    }).catch((e: unknown) => { this.d.log(`couldn't save ${file}: ${String(e)}`); });
  }
}
