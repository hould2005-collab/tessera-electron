import { homedir, tmpdir } from 'node:os';
import { describe, expect, test } from 'vitest';
import { devDataVersion, devProfile, standardProfile, testProfile, type Profile } from '../../src/core/profile';
import * as sp from '../../src/core/socket-paths';

const id = '1A2B3C4D-0000-4000-8000-000000000000';
// A Mac's own: $TMPDIR is 48 bytes, and a long short name.
const mac = { home: '/Users/a-rather-long-user-name', tmp: '/var/folders/xy/abcdefghij0123456789abcdefghij/T/', uid: 501 };
const testRoot = '/tmp/zmT.AbC123';

const over = (bs: sp.SocketBudget[]) => bs.filter((b) => b.room < 0).map((b) => `${b.what}: ${b.path}`);
const sessionRoom = (p: Profile, m = mac) => sp.macSocketBudgets(p, m).find((b) => b.what === "zellij's sessions")?.room;

describe('socket paths', () => {
  test('the ssh master: in the profile\'s temp folder, by the host\'s via', () => {
    expect(sp.controlPath(standardProfile(mac.home, mac.tmp), id)).toBe('/var/folders/xy/abcdefghij0123456789abcdefghij/T/ZellijManager/ssh/1a2b3c4d');
    expect(sp.controlPath(testProfile(testRoot, 9000), id)).toBe('/tmp/zmT.AbC123/temp/ssh/1a2b3c4d');
  });
  test("a host's socket on this Mac: in hosts/, where the Mac's own tessera doesn't look", () => {
    expect(sp.callerSocket(devProfile(mac.home, mac.tmp), '/Users/me', id)).toBe(`/Users/me/.config/zellij-manager-dev-${String(devDataVersion)}/sockets/hosts/1a2b3c4d.sock`);
  });
  test("zellij's socket folder: the profile's, or zellij's own", () => {
    expect(sp.zellijSocketFolder(standardProfile(mac.home, mac.tmp), mac.tmp, 501)).toBe('/var/folders/xy/abcdefghij0123456789abcdefghij/T/zellij-501');
    expect(sp.zellijSocketFolder(testProfile(testRoot, 9000), mac.tmp, 501)).toBe('/tmp/zmT.AbC123/zellij');
  });
  test('the limits: OpenSSH binds 17 bytes past the control path, web --stop needs 98 at most', () => {
    const bs = sp.macSocketBudgets(standardProfile(mac.home, mac.tmp), mac);
    expect(bs.map((b) => [b.what, b.limit])).toEqual([
      ['mac.sock', 103], ["a host's socket", 103], ['the ssh master', 86], ["zellij's web_server_bus", 98], ["zellij's sessions", 103],
    ]);
  });
});

describe('every profile fits', () => {
  test.each([
    ['standard', standardProfile(mac.home, mac.tmp)],
    ['dev', devProfile(mac.home, mac.tmp)],
    // Test roots are under /tmp: os.tmpdir() is 48 bytes, too long for web_server_bus.
    ['test', testProfile(testRoot, 9000)],
  ])('%s', (_name, p) => { expect(over(sp.macSocketBudgets(p, mac))).toEqual([]); });

  test("dev and test leave session names as much room as zellij's own folder", () => {
    const own = sessionRoom(standardProfile(mac.home, mac.tmp)) ?? 0;
    expect(own).toBe(24);
    expect(sessionRoom(devProfile(mac.home, mac.tmp))).toBeGreaterThanOrEqual(own);
    expect(sessionRoom(testProfile(testRoot, 9000))).toBeGreaterThanOrEqual(own);
  });

  test('a test root under os.tmpdir() would not', () => {
    expect(over(sp.macSocketBudgets(testProfile(`${mac.tmp}zm-test-1`, 9000), mac))).toContain(
      "zellij's web_server_bus: /var/folders/xy/abcdefghij0123456789abcdefghij/T/zm-test-1/zellij/contract_version_1/web_server_bus",
    );
  });

  test('on this machine', () => {
    const here = { home: homedir(), tmp: tmpdir(), uid: process.getuid?.() ?? 501 };
    for (const p of [standardProfile(here.home, here.tmp), devProfile(here.home, here.tmp)]) expect(over(sp.macSocketBudgets(p, here))).toEqual([]);
  });
});
