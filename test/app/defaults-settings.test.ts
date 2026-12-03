import { expect, test } from 'vitest';
import { DefaultsSettings, type Defaults } from '../../src/app/defaults-settings';
import { defaultsKeys, type DefaultsType } from '../../src/core/defaults-keys';
import { previewModes } from '../../src/core/path-preview';
import { recentLines, settingsDefaults } from '../../src/core/store-rules';

/** NSUserDefaults as Electron shows it: a missing key reads as its type's zero, or as its registered default. */
class FakeDefaults implements Defaults {
  saved = new Map<string, { type: DefaultsType; value: unknown }>();
  registered: Record<string, string | number | boolean> = {};
  getUserDefault(key: string, type: DefaultsType): unknown {
    const v = this.saved.get(key)?.value ?? this.registered[key];
    const zero = { boolean: false, double: 0, integer: 0, string: '', array: [], dictionary: {} }[type];
    if (v === undefined) return zero;
    // As NSUserDefaults converts: a number for a number type, otherwise the type's zero.
    if (type === 'integer') return typeof v === 'number' ? Math.trunc(v) : zero;
    if (type === 'double') return typeof v === 'number' ? v : zero;
    if (type === 'array') return Array.isArray(v) ? v : zero;
    if (type === 'dictionary') return typeof v === 'object' && !Array.isArray(v) ? v : zero;
    return typeof v === typeof zero ? v : zero;
  }
  setUserDefault(key: string, type: DefaultsType, value: unknown): void { this.saved.set(key, { type, value }); }
  removeUserDefault(key: string): void { this.saved.delete(key); }
  registerDefaults(d: Record<string, string | number | boolean>): void { this.registered = { ...this.registered, ...d }; }
}

test("0.2's keys in the types 0.2 reads them as (AppModel.swift), and 1.0's own", () => {
  expect(defaultsKeys).toEqual({
    SidebarHidden: 'boolean', SidebarWidth: 'double', TerminalFontDelta: 'integer', HoverPreviewMode: 'string',
    LastAgent: 'string', RecentSessions: 'array', FavoriteSessions: 'array', SessionOrder: 'array', WindowFrame: 'dictionary',
    Appearance: 'string',
  });
  for (const k of Object.keys(settingsDefaults)) expect(Object.keys(defaultsKeys)).toContain(k);
});

test("what 1.0 writes in 0.2's keys is what 0.2 writes there", () => {
  // PathPreview.Mode's raw values (ZMCore/PathPreview.swift).
  expect(previewModes).toEqual(['automatic', 'option', 'off']);
  // "UUID\tname", the UUID as uuidString has it (upper case), at most 20 (AppModel.swift).
  const host = '0F6B1C2D-3E4F-4A5B-8C6D-7E8F9A0B1C2D';
  const lines = recentLines(Array.from({ length: 25 }, (_, i) => ({ host, name: `s${String(i)}` })));
  expect(lines).toHaveLength(20);
  expect(lines[0]).toBe(`${host}\ts0`);
});

test('a missing key reads as 0.2 would have it, and nothing is written for it', () => {
  const d = new FakeDefaults();
  const s = new DefaultsSettings(d);
  expect(s.get('SidebarWidth')).toBe(260);
  expect(s.get('LastAgent')).toBe('claude');
  expect(s.get('HoverPreviewMode')).toBe('automatic');
  expect(s.get('SidebarHidden')).toBe(false);
  expect(s.get('TerminalFontDelta')).toBe(0);
  expect(s.get('RecentSessions')).toEqual([]);
  expect(s.get('WindowFrame')).toBeUndefined();
  expect(d.saved.size).toBe(0);
});

test('each value is written in its key type, and read back', () => {
  const d = new FakeDefaults();
  const s = new DefaultsSettings(d);
  s.set('SidebarHidden', true);
  s.set('SidebarWidth', 312.5);
  s.set('TerminalFontDelta', -2);
  s.set('LastAgent', 'codex');
  s.set('RecentSessions', ['A\tx', 'B\ty']);
  s.set('WindowFrame', { x: 1, y: 2, width: 900, height: 600 });
  expect([...d.saved].map(([k, v]) => [k, v.type])).toEqual([
    ['SidebarHidden', 'boolean'], ['SidebarWidth', 'double'], ['TerminalFontDelta', 'integer'], ['LastAgent', 'string'],
    ['RecentSessions', 'array'], ['WindowFrame', 'dictionary'],
  ]);
  expect(s.get('SidebarWidth')).toBe(312.5);
  expect(s.get('RecentSessions')).toEqual(['A\tx', 'B\ty']);
  expect(s.get('WindowFrame')).toEqual({ x: 1, y: 2, width: 900, height: 600 });
  s.set('LastAgent', undefined);
  expect(s.get('LastAgent')).toBe('claude');
});

test("a value of the wrong type isn't written, and one stored wrong reads as missing", () => {
  const lines: string[] = [];
  const d = new FakeDefaults();
  const s = new DefaultsSettings(d, (l) => lines.push(l));
  s.set('TerminalFontDelta', 1.5);
  s.set('RecentSessions', ['a', 2]);
  s.set('SidebarHidden', 'yes');
  // What Electron couldn't write: an integer beyond a C int, a frame with anything but numbers.
  s.set('TerminalFontDelta', 2 ** 31);
  s.set('WindowFrame', { x: 1, y: 2, width: 900, height: '600' });
  s.set('WindowFrame', { x: 1, y: 2, width: 900, height: Number.NaN });
  expect(d.saved.size).toBe(0);
  expect(lines).toHaveLength(6);
  d.saved.set('RecentSessions', { type: 'array', value: ['a', 2] });
  expect(s.get('RecentSessions')).toBeUndefined();
  d.saved.set('LastAgent', { type: 'string', value: '' });
  expect(s.get('LastAgent')).toBeUndefined();
});

test("a value Electron refuses to write is logged, and the app goes on", () => {
  const lines: string[] = [];
  const d = new FakeDefaults();
  d.setUserDefault = () => { throw new Error('Unable to convert'); };
  const s = new DefaultsSettings(d, (l) => lines.push(l));
  expect(() => { s.set('SidebarWidth', 300); }).not.toThrow();
  expect(lines).toEqual(["setting SidebarWidth wasn't kept: Unable to convert"]);
});

test('a key that is no setting is a mistake in the app', () => {
  const s = new DefaultsSettings(new FakeDefaults());
  expect(() => s.get('Nope')).toThrow();
  expect(() => { s.set('Nope', 1); }).toThrow();
});
