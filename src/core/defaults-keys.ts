// The settings as UserDefaults keeps them, for the standard profile, whose domain is 0.2's
// (`local.zellij-manager`). Each key has the type 0.2 reads it as (AppModel.swift), so 0.2 reads
// what 1.0 wrote after a rollback; 1.0's own keys have types 0.2 never reads.

import { settingsDefaults } from './store-rules';

export type DefaultsType = 'boolean' | 'double' | 'integer' | 'string' | 'array' | 'dictionary';

export const defaultsKeys = {
  SidebarHidden: 'boolean',
  SidebarWidth: 'double',
  TerminalFontDelta: 'integer',
  HoverPreviewMode: 'string',
  LastAgent: 'string',
  RecentSessions: 'array',
  FavoriteSessions: 'array',
  SessionOrder: 'array',
  WindowFrame: 'dictionary',
  // 1.0's own: Day and Night.
  Appearance: 'string',
} as const satisfies Record<string, DefaultsType>;

export type DefaultsKey = keyof typeof defaultsKeys;

export const isDefaultsKey = (key: string): key is DefaultsKey => Object.hasOwn(defaultsKeys, key);

/**
 * What UserDefaults reads for a missing key is a type's zero (false, 0, "", [], {}), not
 * "missing". Registered as defaults (a domain that is never saved), 0.2's own defaults make a
 * missing key read as 0.2 would have it; the rest are those zeros already.
 */
export const registeredDefaults: Record<string, string | number | boolean> = {
  SidebarWidth: settingsDefaults.SidebarWidth,
  HoverPreviewMode: settingsDefaults.HoverPreviewMode,
  LastAgent: settingsDefaults.LastAgent,
};

/** A value read back as the store takes it: one of the wrong shape, or a string array with a non-string in it, as missing. */
export function fromDefaults(type: DefaultsType, v: unknown): unknown {
  switch (type) {
    case 'boolean': return typeof v === 'boolean' ? v : undefined;
    case 'double': case 'integer': return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
    // An empty string is how a missing string reads.
    case 'string': return typeof v === 'string' && v !== '' ? v : undefined;
    case 'array': return Array.isArray(v) && v.every((x) => typeof x === 'string') ? [...v] : undefined;
    case 'dictionary': return typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length > 0 ? { ...v } : undefined;
  }
}

/** Electron writes an integer as a C int. */
const intRange = { min: -(2 ** 31), max: 2 ** 31 - 1 } as const;

/**
 * A value to write, or null when it isn't one the key's type holds (it isn't written). The only
 * dictionary is `WindowFrame`: numbers only.
 */
export function toDefaults(type: DefaultsType, v: unknown): unknown {
  const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
  switch (type) {
    case 'boolean': return typeof v === 'boolean' ? v : null;
    case 'double': return finite(v) ? v : null;
    case 'integer': return Number.isInteger(v) && finite(v) && v >= intRange.min && v <= intRange.max ? v : null;
    case 'string': return typeof v === 'string' ? v : null;
    case 'array': return Array.isArray(v) && v.every((x) => typeof x === 'string') ? v : null;
    case 'dictionary': return typeof v === 'object' && v !== null && !Array.isArray(v) && Object.values(v).every(finite) ? { ...v } : null;
  }
}
