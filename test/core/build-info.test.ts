import { expect, test } from 'vitest';
import { buildStamp, infoPlistString, parseBuildInfo } from '../../src/core/build-info';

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

test("build-info.json, as scripts/build.sh writes it", () => {
  expect(parseBuildInfo('{"version":"1.0.0","build":"412","commit":"1a2b3c4-dirty"}\n')).toEqual({ version: '1.0.0', build: '412', commit: '1a2b3c4-dirty' });
  for (const t of ['', 'nope', 'null', '[]', '{"version":"1.0.0","build":"412"}', '{"version":"1.0.0","build":412,"commit":"x"}', '{"version":"","build":"1","commit":"x"}', '{"version":"1.0.0\\n// x","build":"1","commit":"x"}', '{"version":"1.0.0","build":"1","commit":"a\u2028b"}']) {
    expect(parseBuildInfo(t)).toBeNull();
  }
});

test("the stamp: 0.2's form for a release build, the profile for any other", () => {
  const info = { version: '1.0.0', build: '412', commit: '1a2b3c4' };
  expect(buildStamp(info, '1.0.0', 'standard')).toEqual({
    writtenBy: 'Tessera 1.0.0 (build 412, 1a2b3c4)', about: { applicationVersion: '1.0.0', version: 'build 412, 1a2b3c4' },
  });
  expect(buildStamp(info, '1.0.0', 'test').writtenBy).toBe('Tessera 1.0.0 (build 412, 1a2b3c4, test profile)');
  // Unpackaged: no build number or commit to tell.
  expect(buildStamp(null, '1.0.0-dev', 'dev')).toEqual({
    writtenBy: 'Tessera 1.0.0-dev (dev)', about: { applicationVersion: '1.0.0-dev', version: 'dev profile' },
  });
});
