// The packaged app, as scripts/build.sh builds it, with the test bundle id
// (`local.zellij-manager.test`, in dist/test): `npm run e2e:packaged` builds it first. It runs
// in the test profile, as the e2e's app does, with its settings in UserDefaults
// (`TESSERA_TEST_DEFAULTS`) in its own domain, and Chromium's mock keychain. Nothing here has
// 0.2's bundle id. Afterwards the domain is deleted and the app unregistered from
// LaunchServices.

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import type { Store } from '../../src/app/store';
import { holdVersionLine, parseHoldManifest } from '../../src/core/hold';
import { launchApp, printLogsOnFailure, type TestApp } from '../e2e/app';
import { until } from '../e2e/throwaway-zellij';
import type { XtermTerminal } from '../../src/shims/page';

const repo = join(import.meta.dirname, '../..');
const app = join(repo, 'dist/test/Tessera.app');
const executable = join(app, 'Contents/MacOS/Tessera');
const domain = 'local.zellij-manager.test';
const version = readFileSync(join(repo, 'VERSION'), 'utf8').trim();
const lsregister = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
const MAC = randomUUID().toUpperCase();

interface TesseraTest { store: Store }
let t: TestApp | undefined;
printLogsOnFailure(() => t);
const a = (): TestApp => { if (t === undefined) throw new Error('not launched'); return t; };

const plist = (key: string): string => execFileSync('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, join(app, 'Contents/Info.plist')], { encoding: 'utf8' }).trim();
/** The domain, and the empty file `defaults delete` leaves. */
const deleteDomain = () => {
  spawnSync('/usr/bin/defaults', ['delete', domain], { stdio: 'ignore' });
  rmSync(join(homedir(), 'Library/Preferences', `${domain}.plist`), { force: true });
};
const read = (key: string) => spawnSync('/usr/bin/defaults', ['read', domain, key], { encoding: 'utf8' }).stdout.trim();
const launch = () => launchApp({
  executable, defaults: true,
  state: JSON.stringify({ hosts: [{ id: MAC, name: 'This Mac', kind: 'local' }], folders: {} }),
});
const dispatch = (i: Parameters<Store['dispatch']>[0]) =>
  a().app.evaluate((_e, i) => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.dispatch(i), i);

test.describe.configure({ mode: 'serial' });
test.beforeAll(() => {
  if (!existsSync(executable)) throw new Error(`No ${app}: npm run e2e:packaged builds it.`);
  expect(plist('CFBundleIdentifier')).toBe(domain);
  deleteDomain();
});
test.afterAll(async () => {
  try {
    // hold's servers outlive the app by design: whatever a failed case left is ended here.
    await t?.close(() => {
      const bin = join(a().home, '.config/zellij-manager-test/bin/hold'), dir = join(a().home, '.config/zellij-manager-test/hold');
      if (!existsSync(bin)) return;
      for (const l of execFileSync(bin, ['list', '-d', dir], { encoding: 'utf8' }).split('\n').filter((l) => l !== ''))
        execFileSync(bin, ['kill', '-d', dir, '-n', (JSON.parse(l) as { name: string }).name]);
    });
  } finally {
    deleteDomain();
    spawnSync(lsregister, ['-u', app], { stdio: 'ignore' });
  }
});

test("the bundle: 0.2's keys with the build's version, signed, with what the app needs unpacked", () => {
  expect(plist('CFBundleExecutable')).toBe('Tessera');
  expect(plist('CFBundleShortVersionString')).toBe(version);
  expect(plist('CFBundleVersion')).toMatch(/^\d+$/);
  expect(plist('TesseraCommit')).toMatch(/^[0-9a-f]{7,}(-dirty)?$/);
  expect(plist('LSMinimumSystemVersion')).toBe('14.0');
  expect(plist('NSSupportsAutomaticTermination')).toBe('false');
  const info = JSON.parse(readFileSync(join(app, 'Contents/Resources/build-info.json'), 'utf8')) as unknown;
  expect(info).toEqual({ version, build: plist('CFBundleVersion'), commit: plist('TesseraCommit') });
  // Nothing changed after signing.
  expect(spawnSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { encoding: 'utf8' }).status).toBe(0);
  expect(existsSync(join(app, 'Contents/Resources/default_app.asar'))).toBe(false);
  const helper = join(app, 'Contents/Resources/app.asar.unpacked/node_modules/node-pty/prebuilds', `darwin-${process.arch}`, 'spawn-helper');
  expect(statSync(helper).mode & 0o111).not.toBe(0);
});

test("hold's binaries are in Resources with their manifest, and the signature holds with them", () => {
  const folder = join(app, 'Contents/Resources/hold');
  const manifest = parseHoldManifest(readFileSync(join(folder, 'manifest.json'), 'utf8'));
  if (manifest === null) throw new Error('no manifest');
  // The same four, byte for byte where signing leaves them be, as scripts/hold.sh built them.
  expect(readFileSync(join(folder, 'manifest.json'), 'utf8')).toBe(readFileSync(join(repo, 'out/hold/manifest.json'), 'utf8'));
  expect(Object.keys(manifest.targets).sort()).toEqual(['darwin-amd64', 'darwin-arm64', 'linux-amd64', 'linux-arm64']);
  expect(readdirSync(folder).sort()).toEqual([...Object.values(manifest.targets).map((t) => t.file), 'manifest.json'].sort());
  for (const [target, t] of Object.entries(manifest.targets)) {
    const file = join(folder, t.file);
    expect(statSync(file).mode & 0o111, target).not.toBe(0);
    // Signing the app signs its Mach-O files again, so only Linux's keep the manifest's bytes.
    if (target.startsWith('linux-')) expect(createHash('sha256').update(readFileSync(file)).digest('hex'), target).toBe(t.sha256);
    else expect(spawnSync('/usr/bin/codesign', ['--verify', '--strict', file], { encoding: 'utf8' }).status, target).toBe(0);
  }
  // The one for this Mac runs from there, and says the build the manifest names.
  const mine = manifest.targets[`darwin-${process.arch === 'arm64' ? 'arm64' : 'amd64'}`]?.file ?? '';
  expect(execFileSync(join(folder, mine), ['version'], { encoding: 'utf8' }).trim()).toBe(holdVersionLine(manifest));
  expect(spawnSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { encoding: 'utf8' }).status).toBe(0);
});

test("it starts packaged, and says which build it is", async () => {
  t = await launch();
  expect(await a().app.evaluate(({ app: e }) => e.isPackaged)).toBe(true);
  const stamp = await a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.appName);
  expect(stamp).toBe(`Tessera ${version} (build ${plist('CFBundleVersion')}, ${plist('TesseraCommit')}, test profile)`);
});

test('node-pty runs a pty from app.asar.unpacked', async () => {
  const out = await a().app.evaluate(() => new Promise<string>((resolve, reject) => {
    const { createRequire } = process.getBuiltinModule('node:module');
    const require = createRequire(`${process.resourcesPath}/app.asar/package.json`);
    interface Pty { onData(f: (d: string) => void): void; onExit(f: () => void): void }
    const pty = require('node-pty') as { spawn(file: string, args: string[], o: { cols: number; rows: number }): Pty };
    let text = '';
    const p = pty.spawn('/bin/echo', ['zm-pty-ok'], { cols: 40, rows: 5 });
    p.onData((d) => { text += d; });
    p.onExit(() => { resolve(text); });
    setTimeout(() => { reject(new Error(`no exit: ${text}`)); }, 10_000);
  }));
  expect(out).toContain('zm-pty-ok');
});

test("This Mac connects, and a session's terminal loads, with the shims from the asar", async () => {
  test.setTimeout(120_000);
  await until('This Mac ready', () => a().app.evaluate(() =>
    (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.hosts[0]?.state.kind === 'ready'), 60_000);
  await dispatch({ kind: 'newSession', host: MAC, folder: '~' });
  const base = `http://127.0.0.1:${String(a().port)}/`;
  await until("the session's page", () => a().app.windows().some((p) => p.url().startsWith(base)), 30_000);
  const page = a().app.windows().find((p) => p.url().startsWith(base));
  if (page === undefined) throw new Error('no page');
  await until("the client's terminal, hooked by the shims", () => page.evaluate(() => (window as unknown as { term?: XtermTerminal }).term?.__zmHooked === true), 30_000);
});

test("the conversation's page loads from the asar under its request filter, and its script runs", async () => {
  await until('the conversation page ready', () => a().app.evaluate(() =>
    (globalThis as unknown as { tesseraTest: { conversation: { pageReady: boolean } } }).tesseraTest.conversation.pageReady), 30_000);
});

test("a Markdown file's formula is drawn by the viewer's worker, loaded from the asar", async () => {
  writeFileSync(join(a().home, 'formula.md'), '# Formula\n\n$$\n\\frac{a}{b}\n$$\n');
  expect(await a().app.evaluate((_e, input) => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.ask({ kind: 'openFile', input }), '~/formula.md')).toBeNull();
  const shown = () => a().app.windows().find((p) => p.url().startsWith('zmfile://') && decodeURIComponent(p.url()).includes('/formula.md'));
  await until('the viewer page', () => shown() !== undefined, 30_000);
  const page = shown();
  if (page === undefined) throw new Error('no viewer page');
  // Drawn, not the file's text with the note a worker that failed to load would leave.
  await expect(page.locator('article .math-display > math mfrac')).toBeVisible({ timeout: 30_000 });
});

test("the settings are kept in the bundle's UserDefaults, as 0.2 reads them, and read again at launch", async () => {
  test.setTimeout(120_000);
  await dispatch({ kind: 'sidebar', width: 333, hidden: true });
  await dispatch({ kind: 'fontStep', by: 2 });
  await dispatch({ kind: 'previewMode', mode: 'option' });
  expect([read('SidebarWidth'), read('SidebarHidden'), read('TerminalFontDelta'), read('HoverPreviewMode')]).toEqual(['333', '1', '2', 'option']);
  // As 0.2 reads them (AppModel.swift), where there is a Swift compiler.
  if (spawnSync('/usr/bin/xcrun', ['--find', 'swiftc'], { stdio: 'ignore' }).status === 0) {
    const dir = mkdtempSync(join(tmpdir(), 'zm-defaults.'));
    writeFileSync(join(dir, 'main.swift'), `import Foundation
let d = UserDefaults(suiteName: "${domain}")!
let width = d.object(forKey: "SidebarWidth") as? CGFloat
print([String(d.bool(forKey: "SidebarHidden")), width.map { String(Double($0)) } ?? "nil",
       String(d.integer(forKey: "TerminalFontDelta")), d.string(forKey: "HoverPreviewMode") ?? "nil",
       String(d.stringArray(forKey: "RecentSessions")?.count ?? -1)].joined(separator: " "))
`);
    let zeroTwo: string;
    try {
      // Through xcrun, which gives swiftc its SDK.
      execFileSync('/usr/bin/xcrun', ['swiftc', '-o', join(dir, 'read'), join(dir, 'main.swift')], { stdio: ['ignore', 'ignore', 'pipe'] });
      zeroTwo = execFileSync(join(dir, 'read'), { encoding: 'utf8' }).trim();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(zeroTwo).toMatch(/^true 333\.0 2 option \d+$/);
  }
  const closing = a();
  // A failed relaunch leaves nothing for afterAll to close twice.
  t = undefined;
  await closing.close();
  t = await launch();
  const settings = await a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.snapshot().settings);
  // The appearance was never set: it follows macOS (Day and Night).
  expect(settings).toEqual({ sidebarHidden: true, sidebarWidth: 333, fontDelta: 2, previewMode: 'option', appearance: 'system' });
});

test("switched on, the packaged app finds hold in its Resources and writes it on This Mac", async () => {
  test.setTimeout(180_000);
  const ready = () => until('This Mac ready', () => a().app.evaluate(() =>
    (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.hosts[0]?.state.kind === 'ready'), 60_000);
  // The app before is closed only once it has connected: a web server still starting as the
  // app quits would start after the test's own `web --stop`, and be left.
  await ready();
  const closing = a();
  t = undefined;
  await closing.close();
  t = await launchApp({ executable, defaults: true, holder: 'hold', state: JSON.stringify({ hosts: [{ id: MAC, name: 'This Mac', kind: 'local' }], folders: {} }) });
  const hold = () => a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.hosts[0]?.holdState ?? null);
  await ready();
  // hold's check comes after ready.
  await until('hold checked', async () => (await hold())?.state !== 'unknown', 60_000);
  const manifest = parseHoldManifest(readFileSync(join(app, 'Contents/Resources/hold/manifest.json'), 'utf8'));
  if (manifest === null) throw new Error('no manifest');
  expect(await hold()).toEqual({ state: 'ready', version: { build: manifest.build, protocol: manifest.protocol }, problem: null, writes: 1 });
  const written = join(a().home, '.config/zellij-manager-test/bin/hold');
  expect(execFileSync(written, ['version'], { encoding: 'utf8' }).trim()).toBe(holdVersionLine(manifest));
});

test("a hold session's page loads from the asar, and its pane is drawn", async () => {
  test.setTimeout(120_000);
  await dispatch({ kind: 'newSession', host: MAC, folder: '~' });
  await until('the panes page', () => a().app.windows().some((p) => p.url().endsWith('/panes.html')), 30_000);
  const page = a().app.windows().find((p) => p.url().endsWith('/panes.html'));
  if (page === undefined) throw new Error('no page');
  const text = () => page.evaluate(() => (window as unknown as { __panes?: { text: (pane: number) => string | null } }).__panes?.text(1) ?? '');
  // Typed as two numbers, said as their sum: on screen only if the shell ran it.
  await until('a pane to type in', async () => (await text()).trim() !== '', 30_000);
  await page.keyboard.type('echo packaged-$((40+2))');
  await page.keyboard.press('Enter');
  await until('the pane drawn', async () => (await text()).includes('packaged-42'), 30_000);
  // hold's servers outlive the app by design: ended here.
  const name = await a().app.evaluate(() => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.selected?.name ?? '');
  await dispatch({ kind: 'quit', ref: { host: MAC, name } });
  await until('ended', () => a().app.evaluate((_e, name) => (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.hosts[0]?.status(name) === 'closed', name), 20_000);
});
