// hold as the app sees it (src/core/hold.ts, hold-scripts.ts): which binary a host takes, when
// it is written, the scripts, and `hold list`. The install script runs here against a stand-in for the
// binary (an sh script that says a version), under sh and dash; the real one goes to This Mac
// in test/thismac and to the Docker hosts in test/hosts.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { holdProtocol } from '../../src/core/hold-frames';
import { holdWindow } from '../../src/core/hold-window';
import { commandResult, type CommandResult } from '../../src/core/command-result';
import * as holdCore from '../../src/core/hold';
import type { HoldVersion } from '../../src/core/hold';
import * as holdScripts from '../../src/core/hold-scripts';
import { chooseProfile, chosenHolder, devDataVersion, devProfile, hostSide, standardProfile } from '../../src/core/profile';
import { shSyntaxError } from './sh-syntax';

const hold = { ...holdCore, ...holdScripts };
const dev = hostSide(devProfile('/Users/me', '/tmp/'), 'Tessera 1.0.0-dev');
const std = hostSide(standardProfile('/Users/me', '/tmp/'), 'Tessera 1.0.0');
const devFolder = `.config/tessera-dev-${String(devDataVersion)}`;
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
    expect(holder({ TESSERA_PROFILE: 'dev', TESSERA_HOLDER: 'hold' }, true, 'local.tessera')).toBe('hold');
  });
  test('the standard profile never reads it', () => {
    expect(holder({ TESSERA_HOLDER: 'hold' }, true, 'local.tessera')).toBe('zellij');
    expect(holder({ TESSERA_PROFILE: 'standard', TESSERA_HOLDER: 'tmux' }, true, 'local.tessera')).toBe('zellij');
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
    name: '~∕proj', folder: '/home/zm/proj', created: now - 9913, protocol: holdProtocol, build: 'b1', pid: 7, socket: '0123456789abcdef', layoutRev: 0, clients: 0,
    panes: [{ id: 1, command: ['/bin/zsh'], folder: '/home/zm/proj', pid: 8, cols: 80, rows: 24, ended: false, status: null }], ...o,
  });
  const silent = (socket: string) => JSON.stringify({ answering: false, socket });
  const sessions = (text: string) => hold.parseHoldList(text, now).sessions;
  test("a session per line, as the app's, with how long ago it started as zellij says it", () => {
    expect(hold.parseHoldList(`${line({})}\n${line({ name: 'b', socket: 'bb', created: now - 3, clients: 2 })}\n`, now)).toEqual({
      sessions: [
        { name: '~∕proj', holder: 'hold', exited: false, created: '2h 45m 13s ago', folder: '/home/zm/proj', socket: '0123456789abcdef', clients: 0, build: 'b1', protocol: holdProtocol, panes: [1] },
        { name: 'b', holder: 'hold', exited: false, created: '3s ago', folder: '/home/zm/proj', socket: 'bb', clients: 2, build: 'b1', protocol: holdProtocol, panes: [1] },
      ],
      silent: [],
    });
  });
  test.each([[0, '0s ago'], [-5, '0s ago'], [59, '59s ago'], [60, '1m 0s ago'], [3600, '1h 0m 0s ago'], [90061, '1d 1h 1m 1s ago']])(
    'started %i s ago: %s', (s, said) => { expect(sessions(line({ created: now - s }))[0]?.created).toBe(said); });
  test('ended once every pane has: kept until seen, listed as ended', () => {
    const pane = (ended: boolean) => ({ id: 1, ended, status: ended ? 0 : null });
    const exited = (panes: unknown[]) => sessions(line({ panes }))[0]?.exited;
    expect([exited([pane(true)]), exited([pane(true), pane(false)]), exited([pane(false)]), exited([pane(true), pane(true)])]).toEqual([true, false, false, true]);
  });
  test("the protocol its server speaks: the app keeps terminals only for those in its window, and says who started the rest", () => {
    const [s] = sessions(line({ protocol: holdProtocol }));
    expect([s?.protocol, s?.startedBy, s !== undefined && hold.holdSpeaks(s)]).toEqual([holdProtocol, undefined, true]);
    const of = (protocol: number | undefined) => { const [x] = sessions(line({ protocol })); return [x?.protocol, x?.startedBy, x !== undefined && hold.holdSpeaks(x)]; };
    expect(of(holdWindow.from - 1)).toEqual([holdWindow.from - 1, 'older', false]);
    expect(of(holdProtocol + 1)).toEqual([holdProtocol + 1, 'newer', false]);
    // A server that says none is one from before it said.
    expect(of(undefined)).toEqual([0, 'older', false]);
    expect(hold.holdOtherProtocol({ name: '~∕proj', protocol: holdWindow.from - 1 }, 'server'))
      .toBe('~∕proj on server was started by an older Tessera, which this one can no longer open. Its programs keep running: end the session when they are done, and start it again to use it here.');
    expect(hold.holdOtherProtocol({ name: '~∕proj', protocol: holdProtocol + 1 }, 'server'))
      .toBe("~∕proj on server was started by a newer Tessera, which this one can't open. Use the newer Tessera for it, or end it and start it again here.");
  });
  test("its panes' ids, for the app's terminal kept for each; one with no id is passed over", () => {
    expect(sessions(line({ panes: [{ id: 1 }, { id: 4, ended: true }, { command: [] }, { id: 0 }] }))[0]?.panes).toEqual([1, 4]);
  });
  test('none, and lines that are no session', () => {
    expect(hold.parseHoldList('', now)).toEqual({ sessions: [], silent: [] });
    const text = ['hold: no such folder', '{"name":"x"}', line({ name: '' }), line({ panes: 'none' }), line({ name: 'ok' }), '[1]', '{', line({ name: 'ok', clients: 9 })].join('\n');
    expect(sessions(text).map((s) => [s.name, s.clients])).toEqual([['ok', 0]]);
  });
  test('a name keeps its line: only \\n ends one', () => {
    expect(sessions(line({ name: 'a\u0085b' })).map((s) => s.name)).toEqual(['a\u0085b']);
  });
  test("a server that didn't answer is its socket, not a session", () => {
    const listed = hold.parseHoldList([line({ name: 'a', socket: 'aa' }), silent('bb'), silent('bb'), silent(''), '{"answering":false}', silent('aa')].join('\n'), now);
    expect(listed.sessions.map((s) => s.name)).toEqual(['a']);
    // Once each, and not one whose server answered in the same list.
    expect(listed.silent).toEqual(['bb']);
  });
  test('a silent server keeps the session its socket had; one nobody knew stays out', () => {
    const [a, b, c] = sessions([line({ name: 'a', socket: 'aa' }), line({ name: 'b', socket: 'bb', clients: 1 }), line({ name: 'c', socket: 'cc' })].join('\n'));
    if (a === undefined || b === undefined || c === undefined) throw new Error('not parsed');
    const after = (text: string) => hold.holdListAfter([a, b, c], hold.parseHoldList(text, now + 60));
    // b is slow this time, c has gone: b stays as it was listed, c goes.
    expect(after([line({ name: 'a', socket: 'aa' }), silent('bb'), silent('zz')].join('\n'))).toEqual([{ ...a, created: '2h 46m 13s ago' }, b]);
    // Every server silent: all three stay.
    expect(after([silent('aa'), silent('bb'), silent('cc')].join('\n'))).toEqual([a, b, c]);
    // None silent: the list is the list.
    expect(after(line({ name: 'c', socket: 'cc' })).map((s) => s.name)).toEqual(['c']);
    expect(after('')).toEqual([]);
    // A name that answers under another socket isn't doubled by the old one's silence.
    expect(after([line({ name: 'b', socket: 'b2' }), silent('bb')].join('\n')).map((s) => [s.name, s.socket])).toEqual([['b', 'b2']]);
  });
});

describe('a check of the host\'s hold: not reached is not unusable', () => {
  const r = (o: Partial<CommandResult> & { status: number | null }) => commandResult(o);
  const refused = r({ status: 0, overSSH: true, sessionRefused: true }), timedOut = r({ status: null, timedOut: true, overSSH: true });
  const lost = r({ status: 255, overSSH: true, stderr: 'Connection closed' }), mayHaveRun = r({ status: null, overSSH: true, stderr: 'Lost the connection to box; it may have run.' });
  test('whether the host answered', () => {
    expect([refused, timedOut, lost, mayHaveRun, r({ status: null, couldNotStart: true })].map((x) => hold.holdAnswered(x))).toEqual([false, false, false, false, false]);
    expect([r({ status: 0 }), r({ status: 6, overSSH: true }), r({ status: 255 })].map((x) => hold.holdAnswered(x))).toEqual([true, true, true]);
  });
  test('asking its version', () => {
    expect(hold.afterHoldAsked(r({ status: 0, stdout: '{"build":"4dbdd0eefb4f9c96","protocol":1}\n' }), 'box')).toEqual({ there: carried });
    expect(hold.afterHoldAsked(r({ status: 0 }), 'box')).toEqual({ there: null });
    expect(hold.afterHoldAsked(refused, 'box')).toEqual({ kind: 'unreached', timedOut: false, message: "Couldn't ask box for its hold: the host allows no more ssh sessions on this connection (MaxSessions)" });
    // It ran and hung: said apart, since a few of those in a row is an answer.
    expect(hold.afterHoldAsked(timedOut, 'box')).toEqual({ kind: 'unreached', timedOut: true, message: "Couldn't ask box for its hold: it timed out" });
    expect(hold.afterHoldAsked(lost, 'box')).toMatchObject({ timedOut: false });
    expect(hold.afterHoldAsked(lost, 'box')).toMatchObject({ kind: 'unreached' });
    // The script itself always ends with 0: anything else isn't its word.
    expect(hold.afterHoldAsked(r({ status: 1, stderr: 'sh: oops' }), 'box')).toMatchObject({ kind: 'unreached' });
  });
  const older = { build: 'older', protocol: 1 }, other = { build: 'older', protocol: 0 };
  test('a write that worked', () => {
    expect(hold.afterHoldWrite(r({ status: 0 }), older, carried, 'box')).toEqual({ check: { kind: 'ready', version: carried, wrote: true, note: null }, failed: null });
  });
  test('a write the host turned down is remembered, and leaves the host to zellij unless an older hold speaks alike', () => {
    const no = r({ status: 6, overSSH: true, stderr: "hold doesn't run here: Permission denied" });
    const why = "Couldn't write hold on box: hold doesn't run here: Permission denied";
    expect(hold.afterHoldWrite(no, null, carried, 'box')).toEqual({ check: { kind: 'unusable', message: why }, failed: why });
    expect(hold.afterHoldWrite(no, other, carried, 'box')).toEqual({ check: { kind: 'unusable', message: why }, failed: why });
    expect(hold.afterHoldWrite(no, older, carried, 'box')).toEqual({ check: { kind: 'ready', version: older, wrote: false, note: why }, failed: why });
  });
  test("a write that didn't reach the host is neither remembered nor a reason to give hold up", () => {
    for (const x of [refused, lost, mayHaveRun]) {
      expect(hold.afterHoldWrite(x, null, carried, 'box')).toMatchObject({ check: { kind: 'unreached', timedOut: false }, failed: null });
      expect(hold.afterHoldWrite(x, older, carried, 'box')).toMatchObject({ check: { kind: 'ready', version: older, wrote: false }, failed: null });
    }
  });
  test('a write that timed out is remembered like one turned down: the same 3 MB would time out at every poll', () => {
    const why = "Couldn't write hold on box: it timed out";
    expect(hold.afterHoldWrite(timedOut, null, carried, 'box')).toEqual({ check: { kind: 'unusable', message: why }, failed: why });
    expect(hold.afterHoldWrite(timedOut, older, carried, 'box')).toEqual({ check: { kind: 'ready', version: older, wrote: false, note: why }, failed: why });
  });
  test('timeouts in a row: the third gives hold up on that host', () => {
    expect([0, 1, 2, 3, 4].map((n) => hold.holdGaveUp(n))).toEqual([false, false, false, true, true]);
    expect(hold.holdHangs('box')).toBe("hold on box didn't answer 3 times in a row, so it isn't used until the next connect.");
  });
  test('a write not made again', () => {
    expect(hold.withoutWrite(null, carried, 'why', 'unusable')).toEqual({ kind: 'unusable', message: 'why' });
    expect(hold.withoutWrite(older, carried, 'why', 'unusable')).toEqual({ kind: 'ready', version: older, wrote: false, note: 'why' });
    expect(hold.holdNotAnswering('box')).toBe("hold isn't answering on box yet: try again in a moment.");
  });
});

const scripts = (h: typeof dev): [string, string][] => [
  ['version', hold.holdVersionScript(h)], ['install', hold.installHoldScript(h, 3080318, carried)], ['list', hold.holdList(h)],
  ['new', hold.holdNew(h, "~∕it's x", "/home/zm/it's x")], ['kill', hold.holdKill(h, "~∕it's x")], ['link', hold.holdLink(h)],
];

describe("hold's scripts", () => {
  test.each([...scripts(dev).map(([n, s]) => [`dev ${n}`, s]), ...scripts(std).map(([n, s]) => [`standard ${n}`, s])])(
    '%s parses as sh and dash', (_label, s) => { expect(shSyntaxError(s)).toBeNull(); });
  test("in the profile's config folder: bin/hold, and the sockets in hold/", () => {
    expect([hold.holdPath(dev), hold.holdFolder(dev), hold.holdPath(std), hold.holdFolder(std)])
      .toEqual([`${devFolder}/bin/hold`, `${devFolder}/hold`, '.config/tessera/bin/hold', '.config/tessera/hold']);
    expect(hold.holdList(dev)).toBe(`H="$HOME/${devFolder}/bin/hold"; D="$HOME/${devFolder}/hold"\n"$H" list -d "$D"`);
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
  const bin = join(home, devFolder, 'bin');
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
  test.each(['SIGHUP', 'SIGINT', 'SIGTERM'] as const)('ended by %s while the bytes come: the file under its own name goes', async (signal) => {
    const child = spawn(shell, ['-c', hold.installHoldScript(dev, 1 << 20, carried)], { env: { HOME: home, PATH: '/usr/bin:/bin' }, stdio: ['pipe', 'ignore', 'ignore'] });
    const ended = new Promise<number | null>((done) => { child.on('exit', (code) => { done(code); }); });
    const own = join(bin, `hold.${String(child.pid)}`);
    child.stdin.write('some of it');
    await expect.poll(() => existsSync(own)).toBe(true);
    child.kill(signal);
    // A shell runs its trap once the command it waits for (cat) is over: the session's input closing, as when ssh goes.
    child.stdin.end();
    // 1 is the trap's: without it the signal ends the shell (no status), and the file stays.
    expect(await ended).toBe(1);
    expect(existsSync(own)).toBe(false);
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

describe("what a hold session's verbs say and write", () => {
  test('send: the paste, then Return on its own; no text, no paste; a line end at the end is the Return', () => {
    expect(holdCore.sendParts('ls', true, false)).toEqual({ paste: 'ls', enter: true });
    expect(holdCore.sendParts('ls', false, false)).toEqual({ paste: 'ls', enter: false });
    expect(holdCore.sendParts('', true, true)).toEqual({ paste: null, enter: true });
    expect(holdCore.sendParts('', false, false)).toEqual({ paste: null, enter: false });
    expect(holdCore.sendParts('a\nb\n', true, false)).toEqual({ paste: 'a\nb', enter: true });
    expect(holdCore.sendParts('ls\r\n', true, false)).toEqual({ paste: 'ls', enter: true });
    expect(holdCore.sendParts('\n', true, false)).toEqual({ paste: null, enter: true });
    // Not asked to press Return: the text is as given. Between the paste marks a line end is text.
    expect(holdCore.sendParts('ls\n', false, false)).toEqual({ paste: 'ls\n', enter: false });
    expect(holdCore.sendParts('ls\n', true, true)).toEqual({ paste: 'ls\n', enter: true });
    expect(holdCore.sendReturnAfterMs).toBe(200);
  });

  test("a channel that closed after the input went: it may have been written, and the message says so", () => {
    expect(holdCore.holdChannelClosed('timeout', 'proj', 'box')).toBe("hold on box didn't answer for proj.");
    expect(holdCore.holdChannelClosed('timeout', 'proj', 'box', true)).toBe("hold on box didn't answer for proj. It may have been written.");
    expect(holdCore.holdChannelClosed('link', 'proj', 'box', true)).toBe('The link to hold on box dropped. It may have been written.');
    expect(holdCore.holdChannelClosed('ended', 'proj', 'box', true)).toBe('proj ended. It may have been written.');
    expect(holdCore.holdChannelClosed('no session', 'proj', 'box', true)).toBe("proj isn't running in hold on box.");
  });

  test('what hold refused, said plainly', () => {
    expect(holdCore.holdRefused('input', 'full', 'proj', 2)).toBe("The program in pane 2 of proj isn't reading: only part of that was written.");
    expect(holdCore.holdRefused('input', 'too long', 'proj', 2)).toBe('That is too long to write at once: 768 KB is the most.');
    expect(holdCore.holdRefused('input', 'busy', 'proj', 2)).toBe('The terminal showing pane 2 of proj is still drawing it: try again.');
    expect(holdCore.holdRefused('input', 'ended', 'proj', 2)).toBe('Pane 2 of proj has ended.');
    expect(holdCore.holdRefused('drive', 'no pane', 'proj', 2)).toBe('proj has no pane 2.');
  });
});
