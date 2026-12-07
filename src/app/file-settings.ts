// The settings, for every profile: settings.json in the profile's data folder
// (src/core/settings-file.ts). Read when first asked, which is after the data folder is made
// ready; written whole, a new file renamed over the old, a moment after a change, and at once
// on `flush`.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { isSetting, isSettingsKey, parseSettings, settingsKeys, settingsText, type SettingsKey } from '../core/settings-file';
import type { Settings } from './platform';

export class FileSettings implements Settings {
  private values: Partial<Record<SettingsKey, unknown>> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private trouble: string | null = null;

  /** `saving`: told before each write (`DataFolder.changing`). */
  constructor(private readonly path: string, private readonly delayMs = 200, private readonly saving: () => void = () => undefined) {}

  /** What went wrong reading the file, if anything: it was set aside and the app started with none. */
  get problem(): string | null {
    this.read();
    return this.trouble;
  }

  private read(): Partial<Record<SettingsKey, unknown>> {
    if (this.values !== null) return this.values;
    this.values = {};
    if (!existsSync(this.path)) return this.values;
    let why = "it isn't an object";
    try {
      const v = parseSettings(readFileSync(this.path, 'utf8'));
      if (v !== null) { this.values = v; return v; }
    } catch (e) {
      why = e instanceof Error ? e.message : String(e);
    }
    const aside = `${this.path}.unreadable`;
    renameSync(this.path, aside);
    this.trouble = `${this.path} couldn't be read (${why}), so it was moved to ${aside}.`;
    return this.values;
  }

  get(key: string): unknown {
    if (!isSettingsKey(key)) throw new Error(`${key} isn't a setting`);
    const v = this.read()[key];
    // A copy, so a caller changing what it got doesn't change the settings unsaved.
    return v === undefined ? undefined : structuredClone(v);
  }

  set(key: string, value: unknown): void {
    if (!isSettingsKey(key)) throw new Error(`${key} isn't a setting`);
    const values = this.read();
    if (value === undefined) Reflect.deleteProperty(values, key);
    // A value of another kind would be dropped at the next read: it isn't kept now either.
    else if (isSetting(settingsKeys[key], value)) values[key] = structuredClone(value);
    else return;
    this.timer ??= setTimeout(() => { this.flush(); }, this.delayMs);
  }

  /** Writes now, if anything changed. */
  flush(): void {
    if (this.timer === null) return;
    clearTimeout(this.timer);
    this.timer = null;
    this.saving();
    mkdirSync(dirname(this.path), { recursive: true });
    const part = `${this.path}.part`;
    writeFileSync(part, settingsText(this.read()));
    renameSync(part, this.path);
  }
}
