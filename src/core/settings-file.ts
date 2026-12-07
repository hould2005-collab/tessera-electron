// settings.json: what the app remembers of how it is set up, on this Mac, for every profile.
// One object, a key per setting. A key the app doesn't know isn't kept, so a new setting comes
// through this table, and with it through the check of the data's form (test/core/versions.test.ts).

/** What a setting holds: `lines` is an array of strings, `rect` an object of x, y, width and height. */
export type SettingKind = 'boolean' | 'number' | 'integer' | 'string' | 'lines' | 'rect';

export const settingsKeys = {
  SidebarHidden: 'boolean',
  SidebarWidth: 'number',
  TerminalFontDelta: 'integer',
  HoverPreviewMode: 'string',
  LastAgent: 'string',
  RecentSessions: 'lines',
  FavoriteSessions: 'lines',
  SessionOrder: 'lines',
  WindowFrame: 'rect',
  Appearance: 'string',
} as const satisfies Record<string, SettingKind>;

export type SettingsKey = keyof typeof settingsKeys;

export const isSettingsKey = (key: string): key is SettingsKey => Object.hasOwn(settingsKeys, key);

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Whether `v` is what a setting of this kind holds. */
export function isSetting(kind: SettingKind, v: unknown): boolean {
  switch (kind) {
    case 'boolean': return typeof v === 'boolean';
    case 'number': return finite(v);
    case 'integer': return finite(v) && Number.isInteger(v);
    case 'string': return typeof v === 'string';
    case 'lines': return Array.isArray(v) && v.every((x) => typeof x === 'string');
    case 'rect': {
      if (typeof v !== 'object' || v === null || Array.isArray(v)) return false;
      const r = v as Record<string, unknown>;
      return finite(r.x) && finite(r.y) && finite(r.width) && finite(r.height);
    }
  }
}

/**
 * settings.json read: the settings in it that the app knows, each of its kind. The rest is left
 * out, and so dropped at the next save: a key of a newer build's, or a value written by hand
 * in another shape. null when the text isn't an object at all.
 */
export function parseSettings(text: string): Partial<Record<SettingsKey, unknown>> | null {
  let json: unknown;
  try { json = JSON.parse(text); } catch { return null; }
  if (typeof json !== 'object' || json === null || Array.isArray(json)) return null;
  const out: Partial<Record<SettingsKey, unknown>> = {};
  for (const [k, v] of Object.entries(json)) if (isSettingsKey(k) && isSetting(settingsKeys[k], v)) out[k] = v;
  return out;
}

/** settings.json's text: the keys in the table's order. */
export function settingsText(values: Partial<Record<SettingsKey, unknown>>): string {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(settingsKeys)) if (isSettingsKey(k) && values[k] !== undefined) out[k] = values[k];
  return `${JSON.stringify(out, null, 2)}\n`;
}
