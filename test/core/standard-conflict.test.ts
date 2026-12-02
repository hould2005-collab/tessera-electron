import { expect, test } from 'vitest';
import { standardConflict } from '../../src/core/standard-conflict';

const ps = ['/sbin/launchd', '/System/Library/CoreServices/Finder.app/Contents/MacOS/Finder', '/Applications/Tessera.app/Contents/MacOS/Tessera'];

test("0.2 running, wherever it was built from, keeps the standard profile from starting", () => {
  for (const zeroTwo of [
    '/Applications/Tessera.app/Contents/MacOS/ZellijManager',
    '/Users/me/WorkSpace/tessera/.build/release/ZellijManager',
    '/Users/me/WorkSpace/tessera/.build/arm64-apple-macosx/debug/ZellijManager',
    'ZellijManager',
  ]) {
    expect(standardConflict({ executables: [...ps, zeroTwo], socketAnswers: false })).toMatch(/^Tessera 0\.2 is running/);
  }
});

test("mac.sock answering is another app using it; otherwise nothing stands in the way", () => {
  expect(standardConflict({ executables: ps, socketAnswers: true })).toBe('Another Tessera is running. Quit it, then open Tessera again.');
  expect(standardConflict({ executables: ps, socketAnswers: false })).toBeNull();
  // ps failing: not knowing is a reason not to start.
  expect(standardConflict({ executables: null, socketAnswers: false })).toBe("Tessera couldn't check whether Tessera 0.2 is running (ps failed), so it didn't start.");
  // Names that only contain 0.2's.
  expect(standardConflict({ executables: ['/x/ZellijManagerHelper', '/x/ZellijManager.app/Contents/MacOS/Tessera', ''], socketAnswers: false })).toBeNull();
});
