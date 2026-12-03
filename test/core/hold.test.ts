// hold as the app sees it (src/core/hold.ts, hold-scripts.ts): which binary a host takes, when
// it is written, the scripts, and `hold list`. The install script runs here against a stand-in for the
// binary (an sh script that says a version), under sh and dash; the real one goes to This Mac
// in test/thismac and to the Docker hosts in test/hosts.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import * as holdCore from '../../src/core/hold';
import type { HoldVersion } from '../../src/core/hold';
import * as holdScripts from '../../src/core/hold-scripts';
import { chooseProfile, chosenHolder, devProfile, hostSide, standardProfile } from '../../src/core/profile';
import { shSyntaxError } from './sh-syntax';

const hold = { ...holdCore, ...holdScripts };
const dev = hostSide(devProfile('/Users/me', '/tmp/'), 'Tessera 1.0.0-dev');
const std = hostSide(standardProfile('/Users/me', '/tmp/'), 'Tessera 1.0.0');
const carried = { build: '4dbdd0eefb4f9c96', protocol: 1 };

describe('the switch', () => {
  const o = { home: '/Users/me', tmp: '/tmp', packaged: false, bundleId: null };
  const test_ = { TESSERA_PROFILE: 'test', TESSERA_TEST_ROOT: '/r', TESSERA_TEST_PORT: '9000' };
  const holder = (env: Record<string, string>, packaged = false, bundleId: string | null = null) => {
    const l = chooseProfile(env, { ...o, packaged, bundleId });
    return typeof l === 'string' ? l : l.holder;
  };
  test('zellij unless TESSERA_HOLDER=hold asks the dev or test profile', () => {
    expect([holder({}), holder(test_), holder({ TESSERA_HOLDER: 'zellij' }), holder({ TESSERA_HOLDER: '' })]).toEqual(['zellij', 'zellij', 'zellij', 'zellij']);
    expect([holder({ TESSERA_HOLDER: 'hold' }), holder({ ...test_, TESSERA_HOLDER: 'hold' })]).toEqual(['hold', 'hold']);
    expect(holder({ TESSERA_PROFILE: 'dev', TESSERA_HOLDER: 'hold' }, true, 'local.zellij-manager')).toBe('hold');
  });
  test('the standard profile never reads it', () => {
    expect(holder({ TESSERA_HOLDER: 'hold' }, true, 'local.zellij-manager')).toBe('zellij');
    expect(holder({ TESSERA_PROFILE: 'standard', TESSERA_HOLDER: 'tmux' }, true, 'local.zellij-manager')).toBe('zellij');
    expect(chosenHolder('hold', 'standard')).toEqual({ ok: true, value: 'zellij' });
  });
  test('another value is said, not passed over', () => {
    expect(holder({ TESSERA_HOLDER: 'tmux' })).toBe('TESSERA_HOLDER is tmux: it can be zellij or hold.');
    expect(holder({ ...test_, TESSERA_HOLDER: 'Hold' })).toBe('TESSERA_HOLDER is Hold: it can be zellij or hold.');
  });
  test("the app's copies: in a packaged app's Resources, else out/hold beside the built main", () => {
    expect(hold.holdBinaries({ packaged: true, resources: '/A/Tessera.app/Contents/Resources', main: '/x/app.asar/out/main' })).toBe('/A/Tessera.app/Contents/Resources/hold');
    expect(hold.holdBinaries({ packaged: false, resources: '/e/Resources', main: '/repo/out/main' })).toBe('/repo/out/hold');
    expect(hold.holdBinaries({ packaged: false, resources: '/e/Resources', main: '/repo/out/main/' })).toBe('/repo/out/hold');
  });
});

describe('the binary for a host', () => {
  test.each([
    ['Darwin arm64', 'darwin-arm64'], ['Darwin x86_64', 'darwin-amd64'],
    ['Linux aarch64', 'linux-arm64'], ['Linux arm64', 'linux-arm64'], ['Linux x86_64', 'linux-amd64'],
  ])('%s: %s', (system, target) => { expect(hold.holdTarget(system)).toEqual({ ok: true, value: target }); });
  test.each(['Linux armv7l', 'Linux riscv64', 'FreeBSD amd64', 'Linux amd64', 'Darwin', 'Linux x86_64 extra', 'linux x86_64', 'Linux constructor', 'Darwin toString'])(
    'none for %s, with why', (system) => { expect(hold.holdTarget(system)).toEqual({ ok: false, message: `hold has no build for ${system}.` }); });
  test('nor for a probe that said no system', () => {
    expect(hold.holdTarget('')).toEqual({ ok: false, message: 'hold has no build for an unknown system.' });
  });
  test('every target is one scripts/hold.sh builds', () => {
    const sh = readFileSync(join(import.meta.dirname, '../../scripts/hold.sh'), 'utf8');
    expect(sh).toContain('for os in darwin linux; do');
    expect(sh).toContain('for arch in arm64 amd64; do');
  });
});

describe('the manifest and what a hold says of itself', () => {
  const manifest = `{
  "build": "4dbdd0eefb4f9c96",
  "protocol": 1,
  "go": "go1.26.3",
  "targets": {
    "darwin-arm64": { "file": "hold-darwin-arm64", "size": 3083090, "sha256": "8f68" },
    "linux-arm64": { "file": "hold-linux-arm64", "size": 3080318, "sha256": "d5fb" }
  }
}`;
  test('as scripts/hold.sh writes it', () => {
    expect(hold.parseHoldManifest(manifest)).toEqual({
      ...carried,
      targets: { 'darwin-arm64': { file: 'hold-darwin-arm64', size: 3083090, sha256: '8f68' }, 'linux-arm64': { file: 'hold-linux-arm64', size: 3080318, sha256: 'd5fb' } },
    });
  });
  test.each([
    ['no JSON', 'x'], ['no build', manifest.replace('"build"', '"b"')], ['no targets', '{"build":"a","protocol":1}'],
    ['a protocol that is no number', manifest.replace('"protocol": 1', '"protocol": "1"')],
    ['a file elsewhere', manifest.replace('hold-linux-arm64"', '../hold"')], ['a hidden file', manifest.replace('"hold-linux-arm64"', '".hold"')],
    ['a size of nothing', manifest.replace('3080318', '0')], ['a build id the scripts would have to quote', manifest.replace('4dbdd0eefb4f9c96', "a'b")],
  ])('%s: not a manifest', (_what, text) => { expect(hold.parseHoldManifest(text)).toBeNull(); });

  test('hold version', () => {
    expect(hold.parseHoldVersion('{"build":"4dbdd0eefb4f9c96","protocol":1}\n')).toEqual(carried);
    expect(hold.holdVersionLine(carried)).toBe('{"build":"4dbdd0eefb4f9c96","protocol":1}');
    expect(['', 'sh: hold: not found', '{"build":1}', '[]'].map((t) => hold.parseHoldVersion(t))).toEqual([null, null, null, null]);
  });
  test('written only when the build id differs, or nothing answered', () => {
    expect(hold.holdNeedsWriting(carried, carried)).toBe(false);
    expect(hold.holdNeedsWriting({ build: 'dev', protocol: 1 }, carried)).toBe(true);
    expect(hold.holdNeedsWriting(null, carried)).toBe(true);
    // The id says the bytes; the protocol alone doesn't.
    expect(hold.holdNeedsWriting({ build: carried.build, protocol: 2 }, carried)).toBe(false);
  });
  test("one that couldn't be replaced is still used when it speaks the app's protocol", () => {
    expect([hold.holdUsable({ build: 'old', protocol: 1 }, carried), hold.holdUsable({ build: 'old', protocol: 0 }, carried), hold.holdUsable(null, carried)]).toEqual([true, false, false]);
  });
});

describe('hold list', () => {
  const now = 1_800_000_000;
  const line = (o: Record<string, unknown>) => JSON.stringify({
    name: '~∕proj', folder: '/home/zm/proj', created: now - 9913, protocol: 1, build: 'b1', pid: 7, socket: '0123456789abcdef', layoutRev: 0, clients: 0,
    panes: [{ id: 1, command: ['/bin/zsh'], folder: '/home/zm/proj', pid: 8, cols: 80, rows: 24, ended: false, status: null }], ...o,
  });
  test("a session per line, as the app's, with how long ago it started as zellij says it", () => {
    expect(hold.parseHoldList(`${line({})}\n${line({ name: 'b', created: now - 3, clients: 2 })}\n`, now)).toEqual([
      { name: '~∕proj', holder: 'hold', exited: false, created: '2h 45m 13s ago', folder: '/home/zm/proj', clients: 0, build: 'b1' },
      { name: 'b', holder: 'hold', exited: false, created: '3s ago', folder: '/home/zm/proj', clients: 2, build: 'b1' },
    ]);
  });
  test.each([[0, '0s ago'], [-5, '0s ago'], [59, '59s ago'], [60, '1m 0s ago'], [3600, '1h 0m 0s ago'], [90061, '1d 1h 1m 1s ago']])(
    'started %i s ago: %s', (s, said) => { expect(hold.parseHoldList(line({ created: now - s }), now)[0]?.created).toBe(said); });
  test('ended once every pane has: kept until seen, listed as ended', () => {
    const pane = (ended: boolean) => ({ id: 1, ended, status: ended ? 0 : null });
    const exited = (panes: unknown[]) => hold.parseHoldList(line({ panes }), now)[0]?.exited;
    expect([exited([pane(true)]), exited([pane(true), pane(false)]), exited([pane(false)]), exited([pane(true), pane(true)])]).toEqual([true, false, false, true]);
  });
  test('none, and lines that are no session', () => {
    expect(hold.parseHoldList('', now)).toEqual([]);
    const text = ['hold: no such folder', '{"name":"x"}', line({ name: '' }), line({ panes: 'none' }), line({ name: 'ok' }), '[1]', '{', line({ name: 'ok', clients: 9 })].join('\n');
    expect(hold.parseHoldList(text, now).map((s) => [s.name, s.clients])).toEqual([['ok', 0]]);
  });
  test('a name keeps its line: only \\n ends one', () => {
    expect(hold.parseHoldList(line({ name: 'a\u0085b' }), now).map((s) => s.name)).toEqual(['a\u0085b']);
  });
});

const scripts = (h: typeof dev): [string, string][] => [
  ['version', hold.holdVersionScript(h)], ['install', hold.installHoldScript(h, 3080318, carried)], ['list', hold.holdList(h)],
  ['new', hold.holdNew(h, "~∕it's x", "/home/zm/it's x")], ['kill', hold.holdKill(h, "~∕it's x")],
];

describe("hold's scripts", () => {
  test.each([...scripts(dev).map(([n, s]) => [`dev ${n}`, s]), ...scripts(std).map(([n, s]) => [`standard ${n}`, s])])(
    '%s parses as sh and dash', (_label, s) => { expect(shSyntaxError(s)).toBeNull(); });
  test("in the profile's config folder: bin/hold, and the sockets in hold/", () => {
    expect([hold.holdPath(dev), hold.holdFolder(dev), hold.holdPath(std), hold.holdFolder(std)])
      .toEqual(['.config/zellij-manager-dev/bin/hold', '.config/zellij-manager-dev/hold', '.config/zellij-manager/bin/hold', '.config/zellij-manager/hold']);
    expect(hold.holdList(dev)).toBe('H="$HOME/.config/zellij-manager-dev/bin/hold"; D="$HOME/.config/zellij-manager-dev/hold"\n"$H" list -d "$D"');
  });
  test('every value is quoted', () => {
    expect(hold.holdNew(dev, "n'm $x", "/a b/c'd")).toContain(`cd -- '/a b/c'\\''d' || exit 3`);
    expect(hold.holdNew(dev, "n'm $x", '/a')).toContain(`-n 'n'\\''m $x' -x 80 -y 24 -c '/a' -- "\${SH:-\${SHELL:-/bin/sh}}"`);
    expect(hold.holdKill(dev, "n'm $x")).toContain(`kill -d "$D" -n 'n'\\''m $x'`);
    expect(hold.installHoldScript(dev, 12, { build: 'ab', protocol: 1 })).toContain(`[ "$said" = '{"build":"ab","protocol":1}' ]`);
  });
  test('a size that is no size is a mistake of the app', () => {
    expect(() => hold.installHoldScript(dev, 0, carried)).toThrow();
    expect(() => hold.installHoldScript(dev, 1.5, carried)).toThrow();
  });
});

// The install, with an sh script standing in for the binary: it says the version it is given.
describe.each(['/bin/sh', '/bin/dash'].filter((s) => existsSync(s)))('the install script under %s', (shell) => {
  const home = mkdtempSync(join(tmpdir(), 'zm-hold-'));
  afterAll(() => { rmSync(home, { recursive: true, force: true }); });
  const bin = join(home, '.config/zellij-manager-dev/bin');
  const standIn = (v: HoldVersion, mark = '') => `#!/bin/sh\n# ${mark}\necho '${hold.holdVersionLine(v)}'\n`;
  const run = (script: string, input = '') => {
    const r = spawnSync(shell, ['-c', script], { env: { HOME: home, PATH: '/usr/bin:/bin' }, input, encoding: 'utf8' });
    return { status: r.status, out: r.stdout, err: r.stderr.trim() };
  };
  const install = (text: string, said = carried, size = Buffer.byteLength(text)) => run(hold.installHoldScript(dev, size, said), text);
  const left = () => readdirSync(bin).sort();

  test('nothing there: the version script says nothing, and ends well', () => {
    expect(run(hold.holdVersionScript(dev))).toEqual({ status: 0, out: '', err: '' });
  });
  test('written, executable, and it says its build', () => {
    expect(install(standIn(carried))).toEqual({ status: 0, out: `installed=${bin}/hold\n`, err: '' });
    expect(statSync(join(bin, 'hold')).mode & 0o777).toBe(0o755);
    expect(hold.parseHoldVersion(run(hold.holdVersionScript(dev)).out)).toEqual(carried);
    expect(left()).toEqual(['hold']);
  });
  test('cut short: refused, and the one there stays', () => {
    const text = standIn({ build: 'next', protocol: 1 });
    const r = install(text.slice(0, 10), { build: 'next', protocol: 1 }, Buffer.byteLength(text));
    expect([r.status, r.err]).toEqual([6, `Received 10 bytes of hold, not ${String(Buffer.byteLength(text))}.`]);
    expect(hold.parseHoldVersion(run(hold.holdVersionScript(dev)).out)).toEqual(carried);
    expect(left()).toEqual(['hold']);
  });
  test('another build than the app said, or something that does not run: refused, and the one there stays', () => {
    const other = install(standIn({ build: 'other', protocol: 1 }), { build: 'next', protocol: 1 });
    expect([other.status, other.err]).toEqual([6, `hold says {"build":"other","protocol":1}, not build next.`]);
    const junk = install('#!/bin/sh\nexit 126\n', { build: 'next', protocol: 1 });
    expect([junk.status, junk.err]).toEqual([6, "hold doesn't run here:"]);
    expect(hold.parseHoldVersion(run(hold.holdVersionScript(dev)).out)).toEqual(carried);
    expect(left()).toEqual(['hold']);
  });
  test('a new build replaces it in one step: the old file is not written into', () => {
    const before = statSync(join(bin, 'hold')).ino;
    expect(install(standIn({ build: 'next', protocol: 2 }, 'new'), { build: 'next', protocol: 2 }).status).toBe(0);
    expect(hold.parseHoldVersion(run(hold.holdVersionScript(dev)).out)).toEqual({ build: 'next', protocol: 2 });
    expect(statSync(join(bin, 'hold')).ino).not.toBe(before);
    expect(left()).toEqual(['hold']);
  });
  test("a folder that can't be written: said, exit 5", () => {
    const elsewhere = hostSide({ ...devProfile('/Users/me', '/tmp/'), hostFolder: '.config/zm-file' }, 'x');
    mkdirSync(join(home, '.config'), { recursive: true });
    writeFileSync(join(home, '.config/zm-file'), 'a file, not a folder');
    const r = run(hold.installHoldScript(elsewhere, 3, carried), 'abc');
    expect(r.status).toBe(5);
    expect(r.err).toContain("Couldn't create");
  });
});
