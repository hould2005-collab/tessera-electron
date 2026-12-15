// The app's entry: the profile, the store with Electron's pieces, the window, and quitting.

// First: see the module.
import { playwrightAttached } from './playwright-hold';
import { mkdirSync, readFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { app, dialog, net, powerMonitor } from 'electron';
import { DataStamp } from '../app/data-stamp';
import { FileSettings } from '../app/file-settings';
import { Store } from '../app/store';
import { localEnvironment } from '../core/environment';
import { chooseProfile, macSocket, type Launch } from '../core/profile';
import { standardConflict } from '../core/standard-conflict';
import { buildStamp, infoPlistString, parseBuildInfo, type BuildInfo } from '../core/build-info';
import { holdBinaries } from '../core/hold';
import { markdownWorker } from '../core/viewer-doc';
import { startData } from '../host/data-start';
import { MarkdownDrawer } from '../host/markdown-drawer';
import createMarkdownWorker from '../host/markdown-worker?nodeWorker';
import { runningExecutables, socketAnswers } from '../host/standard-check';
import { ConversationView } from './conversation-view';
import { connectPages } from './ipc';
import { watchKeys } from './keys';
import { Menus } from './menu';
import { watchHue } from './appearance';
import { Overlays } from './overlays';
import { electronPlatform, type MainPlatform } from './platform';
import { TerminalPool } from './terminals';
import { registerViewerScheme, ViewerView } from './viewer';
import { AppWindow } from './window';

/** How long quitting waits for the hosts to let go (tokens revoked, tunnels closed). */
const quitWaitMs = 4000;
/** How often the network is looked at: Electron has no event for it. */
const networkEveryMs = 5000;

function fail(message: string): never {
  process.stderr.write(`Tessera: ${message}\n`);
  // macOS shows it before `ready` too: a packaged build started from the Finder has no stderr
  // anyone sees. Never in the test profile, where a dialog would wait for a click no one makes.
  if ((app.isReady() || app.isPackaged) && process.env.TESSERA_PROFILE !== 'test') dialog.showErrorBox('Tessera', message);
  app.exit(1);
  throw new Error(message);
}

/** A packaged build's bundle id, which says whether it is a release. */
function bundleId(): string | null {
  if (!app.isPackaged) return null;
  try {
    return infoPlistString(readFileSync(join(dirname(process.execPath), '../Info.plist'), 'utf8'), 'CFBundleIdentifier');
  } catch {
    return null;
  }
}

const chosen = chooseProfile(process.env, { home: homedir(), tmp: tmpdir(), packaged: app.isPackaged, bundleId: bundleId() });
const launch: Launch = typeof chosen === 'string' ? fail(chosen) : chosen;
const { profile } = launch;

// setPath needs folders that exist.
for (const f of Object.values(profile.folders)) mkdirSync(f, { recursive: true });
app.setPath('userData', profile.folders.chromium);
app.setPath('logs', profile.folders.logs);
app.setPath('temp', profile.folders.temp);
registerViewerScheme();
if (!app.requestSingleInstanceLock()) {
  // The profile's app is already running: it shows its window (`second-instance`).
  app.exit(0);
}

let store: Store | null = null;
let window: AppWindow | null = null;
// Lines from before the store (the data folder's start: an import, a folder kept aside or
// removed) go into its log once it is there, so a packaged app keeps them too.
const early: string[] = [];
const log = (line: string): void => {
  if (store !== null) { store.note(line); return; }
  process.stderr.write(`${line}\n`);
  early.push(line);
};
const stamp = new DataStamp(profile.dataFolder, log);
// Read when first asked (the store, as it starts), which is after the data folder is made ready (`startData`).
const settings = new FileSettings(join(profile.dataFolder, 'settings.json'), undefined, stamp.saving, log);

// Made before the store, which tells it the look as it starts; it gets the store and the window then.
const terminals = new TerminalPool({ platform: () => platform, log, pasteboard: launch.pasteboard });

const platform: MainPlatform = electronPlatform({
  settings, terminals, record: profile.name === 'test', pasteboard: launch.pasteboard, temp: profile.folders.temp,
  window: () => window?.win ?? null,
  showWindow: () => { window?.show(); },
  dispatch: (i, via) => { void store?.dispatch(i, via); },
  log,
});

/** What scripts/build.sh put in a packaged build's resources; null unpackaged. */
function buildInfo(): BuildInfo | null {
  if (!app.isPackaged) return null;
  try {
    return parseBuildInfo(readFileSync(join(process.resourcesPath, 'build-info.json'), 'utf8'));
  } catch {
    return null;
  }
}

async function start(): Promise<void> {
  if (profile.name === 'standard') {
    // Before the store listens on mac.sock, which takes over a socket it finds.
    const [executables, answers] = await Promise.all([runningExecutables(), socketAnswers(macSocket(profile, launch.home))]);
    const problem = standardConflict({ executables, socketAnswers: answers });
    if (problem !== null) fail(problem);
  }
  const env = { ...localEnvironment(process.env, launch.home, profile.zellijSocketDir ?? undefined), HOME: launch.home };
  // Before the store or the settings read anything: the data folder, from an older version's
  // when that is due, and what older versions left (data-start.ts).
  const olderDev = await startData({ profile, home: launch.home, tmp: tmpdir(), env, log, now: () => Date.now() });
  const build = buildStamp(buildInfo(), app.getVersion(), profile.name);
  app.setAboutPanelOptions({ applicationName: 'Tessera', ...build.about });
  // The viewer's Markdown, drawn in a worker with limits of its own: a file past them ends it, not the app.
  const markdown = new MarkdownDrawer({
    create: () => createMarkdownWorker({ resourceLimits: { maxOldGenerationSizeMb: markdownWorker.heapMb } }),
    timeoutMs: markdownWorker.ms,
  });
  app.once('will-quit', () => { void markdown.close(); });
  try {
    store = await Store.start({
      profile, platform, env, isolated: launch.ssh, home: launch.home, writtenBy: build.writtenBy, appVersion: app.getVersion(),
      drawMarkdown: (text) => markdown.draw(text),
      // The switch is the profile's (`chooseProfile`): the standard one never has it.
      hold: launch.holder === 'hold' ? { binaries: holdBinaries({ packaged: app.isPackaged, resources: process.resourcesPath, main: import.meta.dirname }) } : null,
      olderDev, saving: stamp.saving,
    });
  } catch (e) {
    fail(`Tessera couldn't start: ${e instanceof Error ? e.message : String(e)}`);
  }
  for (const line of early.splice(0)) store.note(line);
  if (settings.problem !== null) log(settings.problem);
  const s = store;
  window = new AppWindow(settings);
  terminals.attach(s, window);
  watchKeys(window, s, log);
  const menus = new Menus({ store: s, window, terminals, record: profile.name === 'test', log });
  const viewer = new ViewerView({ store: s, window, menus, openExternal: (url) => { platform.openExternal(url); }, log });
  const conversation = new ConversationView({ store: s, window, openExternal: (url) => { platform.openExternal(url); }, log });
  const overlays = new Overlays(window);
  connectPages(s, window, { menus, terminals, overlays, log });
  watchMac(s, window);
  watchHue(s, window);
  if (profile.name === 'test') {
    // What Playwright reads and drives through `electronApp.evaluate`.
    Object.assign(globalThis, { tesseraTest: { store: s, window, terminals, menus, viewer, conversation, recorded: platform.recorded, platform, settings } });
  }
}

/** Sleep, the network, and the app coming to the front, which 0.2 heard from NSWorkspace and NWPathMonitor. */
function watchMac(s: Store, w: AppWindow): void {
  powerMonitor.on('resume', () => { s.woke(); });
  // Attention's sweep, and a refused session's terminals counted again.
  for (const e of ['focus', 'blur', 'show', 'hide', 'minimize', 'restore'] as const) w.win.on(e as 'focus', () => { s.focusChanged(); });
  let online = net.isOnline();
  const timer = setInterval(() => {
    const now = net.isOnline();
    // As 0.2: only coming back counts, not going away.
    if (now && !online) s.networkChanged();
    online = now;
  }, networkEveryMs);
  app.once('will-quit', () => { clearInterval(timer); });
}

app.on('second-instance', () => { window?.show(); });
// The Dock icon, or opening the app again, shows the window ⌘W hid.
app.on('activate', () => { window?.show(); });
// Sessions stay connected with no window open, as in 0.2.
app.on('window-all-closed', () => { /* keep running */ });

let quitting = false, quitDone = false;
app.on('before-quit', (e) => {
  if (quitDone) return;
  e.preventDefault();
  if (quitting) return;
  quitting = true;
  if (window !== null) window.quitting = true;
  const stop = store?.shutdown() ?? Promise.resolve();
  void Promise.race([stop, new Promise((r) => setTimeout(r, quitWaitMs))])
    .catch((err: unknown) => { log(`shutdown failed: ${String(err)}`); })
    .finally(() => {
      settings.flush();
      quitDone = true;
      app.quit();
    });
});

// A refusal in start() has shown its message and exited; its throw only stops start().
void Promise.all([app.whenReady(), playwrightAttached]).then(start).catch((e: unknown) => { process.stderr.write(`Tessera: ${String(e)}\n`); });
