// scripts/build.sh's install and rollback, with stand-in apps (TESSERA_BUILT) in temporary
// folders, and stand-ins for osascript, pgrep, pkill and open that write down how they were
// called. Nothing is built, quit, opened or installed for real.

import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';

const repo = join(import.meta.dirname, '../..');
const script = join(repo, 'scripts/build.sh');

let t: string;
beforeEach(() => { t = mkdtempSync(join(tmpdir(), 'zm-build.')); });
afterEach(() => { rmSync(t, { recursive: true, force: true }); });

/** A stand-in app: an Info.plist with a version and build, a file saying which it is, and hold's manifest unless `hold` is false. */
function standIn(name: string, version: string, build: string, hold = true, id: string | null = null): string {
  const app = join(t, 'made', name, 'Tessera.app');
  mkdirSync(join(app, 'Contents/MacOS'), { recursive: true });
  if (hold) {
    mkdirSync(join(app, 'Contents/Resources/hold'), { recursive: true });
    writeFileSync(join(app, 'Contents/Resources/hold/manifest.json'), '{"build":"b","protocol":1,"targets":{}}\n');
  }
  writeFileSync(join(app, 'Contents/Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>CFBundleVersion</key><string>${build}</string>${id === null ? '' : `\n<key>CFBundleIdentifier</key><string>${id}</string>`}
</dict></plist>
`);
  writeFileSync(join(app, 'Contents/MacOS/which'), name);
  return app;
}

/**
 * The tools build.sh runs to find, quit and open the app. The app "runs" while `running`
 * exists; osascript's quit ends it unless `stuck` exists, pkill ends it, open starts it.
 */
function tools(): string {
  const bin = join(t, 'bin');
  mkdirSync(bin);
  const tool = (name: string, body: string) => {
    writeFileSync(join(bin, name), `#!/bin/sh\nprintf '%s\\n' "${name} $*" >> "${t}/calls"\n${body}\n`);
    chmodSync(join(bin, name), 0o755);
  };
  tool('pgrep', `[ -e "${t}/running" ]`);
  tool('osascript', `[ -e "${t}/stuck" ] || rm -f "${t}/running"`);
  tool('pkill', `rm -f "${t}/running"`);
  tool('open', `touch "${t}/running"`);
  return bin;
}

/** `env` adds to the usual variables, and an empty value leaves one out. */
function run(args: string[], built?: string, env: Record<string, string> = {}, cwd?: string): { status: number | null; out: string; calls: string[] } {
  const all = Object.fromEntries(Object.entries({
    PATH: `${tools()}:/usr/bin:/bin:/usr/sbin:/sbin`, HOME: join(t, 'home'),
    TESSERA_APPLICATIONS: join(t, 'Applications'), TESSERA_KEEP: join(t, 'Previous'),
    ...(built === undefined ? {} : { TESSERA_BUILT: built }),
    ...env,
  }).filter(([, v]) => v !== ''));
  const r = spawnSync('/bin/sh', [script, ...args], { encoding: 'utf8', env: all, ...(cwd === undefined ? {} : { cwd }) });
  const calls = existsSync(join(t, 'calls')) ? readFileSync(join(t, 'calls'), 'utf8').trim().split('\n') : [];
  rmSync(join(t, 'bin'), { recursive: true, force: true });
  rmSync(join(t, 'calls'), { force: true });
  return { status: r.status, out: r.stdout + r.stderr, calls };
}

const installed = () => join(t, 'Applications/Tessera.app');
const kept = () => join(t, 'Previous/Tessera.app');
const which = (app: string) => (existsSync(app) ? readFileSync(join(app, 'Contents/MacOS/which'), 'utf8') : null);

// Each test runs build.sh, often twice; under the whole suite's load one took past vitest's 5 s.
describe('scripts/build.sh --install and --rollback', { timeout: 20_000 }, () => {
  test('installs into an empty folder, keeping nothing, and quits and opens nothing', () => {
    mkdirSync(join(t, 'Applications'));
    const r = run(['--install'], standIn('one', '1.0.0', '60'));
    expect(r.status).toBe(0);
    expect(which(installed())).toBe('one');
    expect(existsSync(kept())).toBe(false);
    expect(r.calls.filter((c) => !c.startsWith('pgrep'))).toEqual([]);
  });

  test('installs over an app, which is kept for --rollback', () => {
    mkdirSync(join(t, 'Applications'));
    run(['--install'], standIn('zeroTwo', '0.2.0', '12'));
    const r = run(['--install'], standIn('one', '1.0.0', '60'));
    expect(r.status).toBe(0);
    expect([which(installed()), which(kept())]).toEqual(['one', 'zeroTwo']);
    expect(r.out).toContain('scripts/build.sh --rollback puts it back');
    // A third replaces the kept one, which goes only once the new one is in place.
    run(['--install'], standIn('two', '1.0.1', '61'));
    expect([which(installed()), which(kept())]).toEqual(['two', 'one']);
    expect(existsSync(join(t, 'Previous/old.app'))).toBe(false);
    expect(existsSync(`${installed()}.new`)).toBe(false);
  });

  test("an app built without hold isn't installed: said, and the installed one stays", () => {
    mkdirSync(join(t, 'Applications'));
    run(['--install'], standIn('one', '1.0.0', '60'));
    const r = run(['--install'], standIn('two', '1.0.1', '61', false));
    expect(r.status).toBe(1);
    expect(r.out).toContain('Tessera.app has no hold (Contents/Resources/hold/manifest.json), so it isn\'t installed');
    expect([which(installed()), which(kept())]).toEqual(['one', null]);
    expect(r.calls).toEqual([]);
  });

  // The PATH these runs have is the system's own folders, where no Go is; were one there, this would build.
  const systemGo = ['/usr/bin', '/bin', '/usr/sbin', '/sbin'].some((d) => existsSync(join(d, 'go')));
  test.skipIf(systemGo)('a build without Go stops before anything is built, and says so', () => {
    const r = run([], undefined, { TESSERA_DIST: join(t, 'dist') });
    expect(r.status).toBe(1);
    expect(r.out).toBe("A build needs Go, for hold's binaries (scripts/hold.sh): no go on the PATH.\n");
    expect(existsSync(join(t, 'dist'))).toBe(false);
  });

  test('a first install says nothing was kept', () => {
    mkdirSync(join(t, 'Applications'));
    const r = run(['--install'], standIn('one', '1.0.0', '60'));
    expect(r.out).toContain('nothing was there to keep');
  });

  test("what a failed rollback or install left is never removed: it says what it is", () => {
    mkdirSync(join(t, 'Applications'));
    run(['--install'], standIn('zeroTwo', '0.2.0', '12'));
    run(['--install'], standIn('one', '1.0.0', '60'));
    mkdirSync(join(t, 'Previous/swap.app'));
    const back = run(['--rollback']);
    expect(back.status).toBe(1);
    expect(back.out).toContain('swap.app is left from a rollback that failed');
    rmSync(join(t, 'Previous/swap.app'), { recursive: true });
    mkdirSync(join(t, 'Previous/old.app'));
    const over = run(['--install'], standIn('two', '1.0.1', '61'));
    expect(over.status).toBe(1);
    expect(over.out).toContain('old.app is left from an install that failed');
    expect([which(installed()), which(kept())]).toEqual(['one', 'zeroTwo']);
    expect(existsSync(join(t, 'Previous/old.app'))).toBe(true);
  });

  test('a running app is told to quit by its bundle id, and opened again after', () => {
    mkdirSync(join(t, 'Applications'));
    run(['--install'], standIn('zeroTwo', '0.2.0', '12', true, 'local.zellij-manager'));
    writeFileSync(join(t, 'running'), '');
    const r = run(['--install'], standIn('one', '1.0.0', '60'));
    expect(r.status).toBe(0);
    const steps = r.calls.filter((c) => !c.startsWith('pgrep'));
    // The id of the app that is there: the first install replaces 0.2.
    expect(steps).toEqual([
      'osascript -e tell application id "local.zellij-manager" to quit',
      `open -a ${installed()}`,
    ]);
    expect(r.calls[0]).toBe(`pgrep -f ${installed()}/Contents/MacOS/`);
    expect(which(installed())).toBe('one');
    // One with no id in its Info.plist: the build's own.
    writeFileSync(join(t, 'running'), '');
    const next = run(['--install'], standIn('two', '1.0.1', '61'));
    expect(next.calls.find((c) => c.startsWith('osascript'))).toBe('osascript -e tell application id "local.tessera" to quit');
  });

  test("one that doesn't quit (a sheet open) is ended after 10 s", () => {
    mkdirSync(join(t, 'Applications'));
    run(['--install'], standIn('zeroTwo', '0.2.0', '12'));
    writeFileSync(join(t, 'running'), '');
    writeFileSync(join(t, 'stuck'), '');
    const started = Date.now();
    const r = run(['--install'], standIn('one', '1.0.0', '60'));
    expect(r.status).toBe(0);
    expect(Date.now() - started).toBeGreaterThanOrEqual(9500);
    expect(r.calls.filter((c) => !c.startsWith('pgrep')).map((c) => c.split(' ')[0])).toEqual(['osascript', 'pkill', 'open']);
  }, 30_000);

  test('--rollback swaps the installed and kept apps, and again swaps them back', () => {
    mkdirSync(join(t, 'Applications'));
    run(['--install'], standIn('zeroTwo', '0.2.0', '12'));
    run(['--install'], standIn('one', '1.0.0', '60'));
    const back = run(['--rollback']);
    expect(back.status).toBe(0);
    expect([which(installed()), which(kept())]).toEqual(['zeroTwo', 'one']);
    expect(back.out).toContain('Put back 0.2.0 (build 12)');
    const again = run(['--rollback']);
    expect([which(installed()), which(kept())]).toEqual(['one', 'zeroTwo']);
    expect(again.out).toContain('Put back 1.0.0 (build 60)');
    expect(existsSync(join(t, 'Previous/swap.app'))).toBe(false);
  });

  test('--rollback with nothing kept fails, saying so, and touches nothing', () => {
    mkdirSync(join(t, 'Applications'));
    run(['--install'], standIn('one', '1.0.0', '60'));
    const r = run(['--rollback']);
    expect(r.status).toBe(1);
    expect(r.out).toContain(`No earlier build is kept in ${join(t, 'Previous')}.`);
    expect(which(installed())).toBe('one');
  });

  test('--rollback with nothing installed puts the kept one back, and keeps nothing', () => {
    mkdirSync(join(t, 'Applications'));
    run(['--install'], standIn('zeroTwo', '0.2.0', '12'));
    run(['--install'], standIn('one', '1.0.0', '60'));
    rmSync(installed(), { recursive: true });
    const r = run(['--rollback']);
    expect(r.status).toBe(0);
    expect([which(installed()), which(kept())]).toEqual(['zeroTwo', null]);
    expect(r.out).toContain('nothing was installed, so nothing is kept');
  });

  test('a relative TESSERA_BUILT is where the script was started from', () => {
    mkdirSync(join(t, 'Applications'));
    standIn('one', '1.0.0', '60');
    const r = run(['--install'], 'made/one/Tessera.app', {}, t);
    expect(r.status).toBe(0);
    expect(which(installed())).toBe('one');
    expect(existsSync(`${installed()}.new`)).toBe(false);
  });

  test('a mistyped flag, or one too many, does nothing', () => {
    for (const args of [['--instal'], ['--install', '--rollback'], ['install']]) {
      const r = run(args, join(t, 'nowhere/Tessera.app'));
      expect(r.status).toBe(2);
      expect(r.out).toContain('Usage: scripts/build.sh [--install | --rollback]');
      expect(r.calls).toEqual([]);
    }
  });

  test('TESSERA_APPLICATIONS and TESSERA_KEEP go together', () => {
    // An app that isn't there: were the refusal missing, it would stop before anything moved.
    for (const env of [{ TESSERA_KEEP: '' }, { TESSERA_APPLICATIONS: '' }] as Record<string, string>[]) {
      const r = run(['--install'], join(t, 'nowhere/Tessera.app'), env);
      expect(r.status).toBe(2);
      expect(r.out).toContain('TESSERA_APPLICATIONS and TESSERA_KEEP go together.');
    }
  });

  test('a test build is refused /Applications: it needs TESSERA_APPLICATIONS', () => {
    // An app that isn't there and an empty keep: were the refusal missing, each would stop
    // before /Applications was touched.
    for (const flag of ['--install', '--rollback']) {
      const r = run([flag], join(t, 'nowhere/Tessera.app'), { TESSERA_BUNDLE_ID: 'local.tessera.test', TESSERA_APPLICATIONS: '', TESSERA_KEEP: '' });
      expect(r.status).toBe(2);
      expect(r.out).toContain("A build with the bundle id local.tessera.test isn't installed in /Applications");
      expect(r.calls).toEqual([]);
    }
  });

  test('installing an app that isn\'t there fails before anything is moved', () => {
    mkdirSync(join(t, 'Applications'));
    run(['--install'], standIn('one', '1.0.0', '60'));
    const r = run(['--install'], join(t, 'nowhere/Tessera.app'));
    expect(r.status).toBe(1);
    expect(which(installed())).toBe('one');
    expect(existsSync(kept())).toBe(false);
  });
});

test("electron-builder's config keeps the version, build and commit as strings", () => {
  mkdirSync(join(t, 'out'));
  writeFileSync(join(t, 'electron-builder.json'), JSON.stringify({
    appId: 'x', productName: 'Tessera', directories: { buildResources: 'b' },
    mac: { identity: '-', extendInfo: { NSSupportsAutomaticTermination: false } },
  }));
  writeFileSync(join(t, 'out/build-info.json'), JSON.stringify({ version: '1.10', build: '412', commit: '12345e1' }));
  execFileSync(process.execPath, [join(repo, 'scripts/builder-config.mjs'), 'local.tessera.test', 'dist/test/electron-builder', 'out/electron-builder.json'], { cwd: t });
  expect(JSON.parse(readFileSync(join(t, 'out/electron-builder.json'), 'utf8'))).toEqual({
    appId: 'local.tessera.test', productName: 'Tessera',
    directories: { buildResources: 'b', output: 'dist/test/electron-builder' },
    extraMetadata: { version: '1.10' }, buildVersion: '412',
    mac: { identity: '-', bundleShortVersion: '1.10', extendInfo: { NSSupportsAutomaticTermination: false, TesseraCommit: '12345e1' } },
  });
});

test('the scripts are POSIX sh, as dash reads them', () => {
  for (const f of ['scripts/build.sh', 'scripts/release.sh']) {
    execFileSync('/bin/sh', ['-n', join(repo, f)]);
    if (existsSync('/bin/dash')) execFileSync('/bin/dash', ['-n', join(repo, f)]);
  }
});

test('one version: package.json says what VERSION says', () => {
  const pkg = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8')) as { version: string };
  expect(pkg.version).toBe(readFileSync(join(repo, 'VERSION'), 'utf8').trim());
});
