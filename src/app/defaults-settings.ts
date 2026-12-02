// The standard profile's settings: UserDefaults, in 0.2's domain (the bundle id is 0.2's), with
// each key in the type 0.2 reads it as (src/core/defaults-keys.ts). Main hands it Electron's
// systemPreferences; the tests a stand-in.

import { defaultsKeys, fromDefaults, isDefaultsKey, registeredDefaults, toDefaults, type DefaultsType } from '../core/defaults-keys';
import type { Settings } from './platform';

/** What of NSUserDefaults this needs: Electron's `systemPreferences` has these. */
export interface Defaults {
  getUserDefault(key: string, type: DefaultsType): unknown;
  setUserDefault(key: string, type: DefaultsType, value: unknown): void;
  removeUserDefault(key: string): void;
  registerDefaults(defaults: Record<string, string | number | boolean>): void;
}

export class DefaultsSettings implements Settings {
  constructor(private readonly d: Defaults, private readonly log: (line: string) => void = () => undefined) {
    d.registerDefaults(registeredDefaults);
  }

  get(key: string): unknown {
    if (!isDefaultsKey(key)) throw new Error(`${key} isn't a setting`);
    const type = defaultsKeys[key];
    return fromDefaults(type, this.d.getUserDefault(key, type));
  }

  set(key: string, value: unknown): void {
    if (!isDefaultsKey(key)) throw new Error(`${key} isn't a setting`);
    if (value === undefined) { this.d.removeUserDefault(key); return; }
    const type = defaultsKeys[key];
    const v = toDefaults(type, value);
    // Never written in a type 0.2 would read wrong.
    if (v === null) { this.log(`setting ${key}: ${JSON.stringify(value)} isn't a ${type}, so it wasn't kept`); return; }
    // Electron throws for a value it can't convert; a setting not kept mustn't stop the app.
    try {
      this.d.setUserDefault(key, type, v);
    } catch (e) {
      this.log(`setting ${key} wasn't kept: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  /** UserDefaults writes as it goes. */
  flush(): void { /* nothing waits */ }
}
