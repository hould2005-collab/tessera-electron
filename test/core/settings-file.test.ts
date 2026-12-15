import { expect, test } from 'vitest';
import { isSetting, parseSettings, settingsKeys, settingsText } from '../../src/core/settings-file';

test('read: the settings the app knows, each of its kind; the rest left out', () => {
  expect(parseSettings(JSON.stringify({
    SidebarHidden: true, SidebarWidth: 280.5, TerminalFontDelta: -2, HoverPreviewMode: 'option', LastAgent: 'codex',
    RecentSessions: ['A\tx'], FavoriteSessions: [], SessionOrder: ['A\ty'], WindowFrame: { x: 1, y: 2, width: 900, height: 600 }, Appearance: 'night',
    Newer: 1,
  }))).toEqual({
    SidebarHidden: true, SidebarWidth: 280.5, TerminalFontDelta: -2, HoverPreviewMode: 'option', LastAgent: 'codex',
    RecentSessions: ['A\tx'], FavoriteSessions: [], SessionOrder: ['A\ty'], WindowFrame: { x: 1, y: 2, width: 900, height: 600 }, Appearance: 'night',
  });
  expect(parseSettings('{"SidebarHidden":1,"SidebarWidth":"280","TerminalFontDelta":1.5,"RecentSessions":["a",1],"WindowFrame":[1,2,3,4],"Appearance":null}')).toEqual({});
  for (const text of ['', '[1]', 'null', '"x"', '{']) expect(parseSettings(text)).toBeNull();
});

test('written: the keys in the table\'s order, and read back the same', () => {
  const values = { Appearance: 'day', SidebarHidden: false, WindowFrame: { x: 0, y: 30, width: 800, height: 500 } };
  const text = settingsText(values);
  expect(text).toBe('{\n  "SidebarHidden": false,\n  "WindowFrame": {\n    "x": 0,\n    "y": 30,\n    "width": 800,\n    "height": 500\n  },\n  "Appearance": "day"\n}\n');
  expect(parseSettings(text)).toEqual(values);
  expect(settingsText({})).toBe('{}\n');
});

test('every kind in the table is one that is checked', () => {
  for (const kind of Object.values(settingsKeys)) expect(isSetting(kind, undefined)).toBe(false);
});
