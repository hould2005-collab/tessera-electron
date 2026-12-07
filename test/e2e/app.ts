// The real app (`out/main/index.js`) in the test profile: everything under a /tmp/zmT.* root of
// its own (a temp HOME, its zellij socket folder, a free web port), so it never meets the user's
// sessions, settings, clipboard or Notification Center, and none of this Mac's agents on its
// PATH (test/support/environment.ts). `close` quits it the normal way and checks that nothing of
// it is left running.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { _electron as electron, test, type ElectronApplication, type Page } from '@playwright/test';
import { testProfile } from '../../src/core/profile';
import { testEnvironment } from '../support/environment';
import { freePort, until } from './throwaway-zellij';

const repo = join(import.meta.dirname, '../..');

// Not test/thismac/harness.ts's: it brings in the host scripts, which only Vite can load.
const listeners = (port: number): string =>
  spawnSync('lsof', ['-nP', `-iTCP:${String(port)}`, '-sTCP:LISTEN', '-t'], { encoding: 'utf8' }).stdout.trim();

export interface TestApp {
  app: ElectronApplication;
  /** The window's own page. */
  page: Page;
  /** The overlay's or the corner's page (`index.html#overlay`), once it has loaded. */
  appPage(kind: 'overlay' | 'corner'): Promise<Page>;
  root: string;
  home: string;
  port: number;
  /** For commands in the test's HOME and zellij, as the app's own get it. */
  env: Record<string, string>;
  /** `afterQuit` runs once the app has quit, before its sessions and folders are cleared. */
  close(afterQuit?: () => void): Promise<void>;
  /** Quits the app and keeps everything else (its sessions, folders, files) for `launchApp({ again })`. */
  quit(): Promise<void>;
}

/**
 * `prepareHome`: writes into the test's HOME before the app starts (an rc file, a tool).
 * `executable`: a packaged test build's binary (`Tessera.app/Contents/MacOS/Tessera`) in place
 * of `out/main/index.js` under the repository's Electron, in the test profile all the same, with
 * Chromium's mock keychain so the login keychain is never asked. `defaults`: its settings in
 * its UserDefaults (`TESSERA_TEST_DEFAULTS`), which only a test bundle id is let have.
 * `again`: the root of an app that `quit`, started again on it as it was left (the rest is ignored).
 * `holder`: `TESSERA_HOLDER`, which switches Tessera's own holder on (M7 step 5).
 */
export async function launchApp(o: {
  settings?: Record<string, unknown>; state?: string; prepareHome?: (home: string) => void; executable?: string; defaults?: boolean;
  again?: Pick<TestApp, 'root' | 'home' | 'port'>;
  holder?: 'hold';
} = {}): Promise<TestApp> {
  const userServer = listeners(8082);
  let root: string, home: string, port: number;
  if (o.again !== undefined) {
    ({ root, home, port } = o.again);
  } else {
    root = mkdtempSync('/tmp/zmT.');
    home = join(root, 'home');
    mkdirSync(home);
    o.prepareHome?.(home);
    mkdirSync(join(root, 'support'));
    if (o.settings !== undefined) writeFileSync(join(root, 'support/settings.json'), JSON.stringify(o.settings));
    if (o.state !== undefined) writeFileSync(join(root, 'support/state.json'), o.state);
    port = await freePort();
  }
  const socketDir = testProfile(root, port).zellijSocketDir ?? undefined;
  const env = testEnvironment(root, home, socketDir);
  /** The test's sessions and web server, which outlive the app as they should, then its folder. */
  const clear = () => {
    if (socketDir !== undefined && existsSync(socketDir)) {
      const zellij = (...args: string[]) => spawnSync('zellij', args, { env, encoding: 'utf8', timeout: 20_000, stdio: ['ignore', 'pipe', 'pipe'] });
      const listed = zellij('list-sessions', '--short', '--no-formatting');
      if (listed.status === 0) for (const s of listed.stdout.split('\n').filter((l) => l !== '')) { zellij('kill-session', s); zellij('delete-session', '--force', s); }
      const stop = zellij('web', '--stop');
      if (stop.status !== 0) process.stderr.write(`zellij web --stop: ${String(stop.status)} ${stop.stdout}${stop.stderr}\n`);
      for (let i = 0; i < 15 && listeners(port) !== ''; i++) spawnSync('sleep', ['0.2']);
    }
    // Found by the root in their environment (E), named by pid and command only: the
    // environment carries whatever secrets the shell running the tests has.
    const ours = () => spawnSync('ps', ['-axwwE', '-o', 'pid=,command='], { encoding: 'utf8' }).stdout.split('\n')
      .filter((l) => l.includes(root) && !l.includes('ps -axwwE')).map((l) => l.trim().split(/\s+/)[0] ?? '');
    for (let i = 0; i < 50 && ours().length > 0; i++) spawnSync('sleep', ['0.2']);
    const left = ours().map((pid) => `${pid} ${spawnSync('ps', ['-o', 'command=', '-p', pid], { encoding: 'utf8' }).stdout.trim()}`);
    rmSync(root, { recursive: true, force: true });
    return left;
  };
  let app: ElectronApplication | undefined;
  let page: Page | undefined;
  try {
    app = await electron.launch({
      ...(o.executable === undefined ? { args: [join(repo, 'out/main/index.js')] } : { executablePath: o.executable, args: ['--use-mock-keychain'] }),
      env: {
        ...testEnvironment(root, home),
        TESSERA_PROFILE: 'test', TESSERA_TEST_ROOT: root, TESSERA_TEST_PORT: String(port),
        ...(o.defaults === true ? { TESSERA_TEST_DEFAULTS: '1' } : {}),
        ...(o.holder === undefined ? {} : { TESSERA_HOLDER: o.holder }),
        // Playwright's loader can't go into a packaged app: the app waits for Playwright itself.
        ...(o.executable === undefined ? {} : { TESSERA_TEST_PLAYWRIGHT: '1' }),
      },
      timeout: 30_000,
      // Playwright would make every page see Day: the app's own appearance setting decides.
      colorScheme: null,
    });
    const a = app;
    // The window, the overlay and the corner all load the app's page; the hash says which.
    const found = (kind: string) => a.windows().find((p) => p.url().endsWith(`index.html#${kind}`));
    await until('the window\'s page', () => found('window') !== undefined, 30_000);
    page = found('window');
    if (page === undefined) throw new Error('no window page');
  } catch (e) {
    // What the app logged goes with its folder: on CI it's seen nowhere else.
    const logs = join(root, 'logs');
    if (existsSync(logs)) for (const f of readdirSync(logs)) process.stderr.write(`--- ${f} (a launch that failed) ---\n${readFileSync(join(logs, f), 'utf8').split('\n').slice(-60).join('\n')}\n`);
    // A launch that failed leaves nothing behind either: the app, its zellij, its folder.
    await app?.close().catch(() => undefined);
    clear();
    throw e;
  }
  const a = app;
  const find = (kind: string) => a.windows().find((p) => p.url().endsWith(`index.html#${kind}`));
  const appPage = async (kind: 'overlay' | 'corner') => {
    await until(`the ${kind}'s page`, () => find(kind) !== undefined, 30_000);
    const p = find(kind);
    if (p === undefined) throw new Error(`no ${kind} page`);
    return p;
  };
  const close = async (afterQuit?: () => void) => {
    await a.close();
    afterQuit?.();
    const left = clear();
    if (left.length > 0) throw new Error(`still running: ${left.join('\n')}`);
    if (listeners(port) !== '') throw new Error(`the test web server on ${String(port)} is still running`);
    if (listeners(8082) !== userServer) throw new Error('the web server on 8082 changed');
  };
  const quit = async () => { await a.close(); };
  return { app: a, page, appPage, root, home, port, env, close, quit };
}

/** A failed test prints the end of the app's logs, which go with its root: on CI they're seen nowhere else. */
export function printLogsOnFailure(get: () => TestApp | undefined): void {
  test.afterEach(() => {
    const info = test.info();
    const root = get()?.root;
    if (info.status === info.expectedStatus || root === undefined || !existsSync(join(root, 'logs'))) return;
    for (const f of readdirSync(join(root, 'logs'))) {
      const lines = readFileSync(join(root, 'logs', f), 'utf8').split('\n');
      process.stderr.write(`--- ${f} (${info.title}) ---\n${lines.slice(-80).join('\n')}\n`);
    }
  });
}
