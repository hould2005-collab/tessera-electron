import { expect, test } from 'vitest';
import { infoPlistString } from '../../src/core/build-info';

test("a string from an Info.plist as electron-builder writes it", () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
  <dict>
    <key>CFBundleDisplayName</key>
    <string>Tessera</string>
    <key>CFBundleIdentifier</key>
    <string>local.zellij-manager.test</string>
    <key>TesseraCommit</key>
    <string>a&amp;b&lt;c</string>
    <key>LSMinimumSystemVersion</key>
    <string>14.0</string>
  </dict>
</plist>`;
  expect(infoPlistString(xml, 'CFBundleIdentifier')).toBe('local.zellij-manager.test');
  expect(infoPlistString(xml, 'TesseraCommit')).toBe('a&b<c');
  expect(infoPlistString(xml, 'CFBundleVersion')).toBeNull();
  // A key that is part of another isn't matched.
  expect(infoPlistString(xml, 'Identifier')).toBeNull();
  expect(infoPlistString(xml, 'CFBundle.*')).toBeNull();
});
