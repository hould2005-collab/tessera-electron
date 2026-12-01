// The dev and test profiles' settings: a JSON file standing for 0.2's UserDefaults (the
// standard profile reads those in M4). Written whole, a new file renamed over the old, a moment
// after a change, and at once on `flush`.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Settings } from './platform';

export class FileSettings implements Settings {
  private values: Record<string, unknown> = {};
  private timer: NodeJS.Timeout | null = null;
  /** What went wrong reading the file, if anything: it was set aside and the app started empty. */
  readonly problem: string | null = null;

  constructor(private readonly path: string, private readonly delayMs = 200) {
    if (!existsSync(path)) return;
    try {
      const v: unknown = JSON.parse(readFileSync(path, 'utf8'));
      if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new Error('not an object');
      this.values = v as Record<string, unknown>;
    } catch (e) {
      const aside = `${path}.unreadable`;
      renameSync(path, aside);
      this.problem = `${path} couldn't be read (${e instanceof Error ? e.message : String(e)}), so it was moved to ${aside}.`;
    }
  }

  get(key: string): unknown {
    const v = this.values[key];
    // A copy, so a caller changing what it got doesn't change the settings unsaved.
    return v === undefined ? undefined : structuredClone(v);
  }

  set(key: string, value: unknown): void {
    if (value === undefined) Reflect.deleteProperty(this.values, key);
    else this.values[key] = structuredClone(value);
    this.timer ??= setTimeout(() => { this.flush(); }, this.delayMs);
  }

  /** Writes now, if anything changed. */
  flush(): void {
    if (this.timer === null) return;
    clearTimeout(this.timer);
    this.timer = null;
    mkdirSync(dirname(this.path), { recursive: true });
    const part = `${this.path}.part`;
    writeFileSync(part, `${JSON.stringify(this.values, null, 2)}\n`);
    renameSync(part, this.path);
  }
}
