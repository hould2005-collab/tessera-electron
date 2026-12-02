// The real app (`out/main/index.js`) in the test profile: everything under a /tmp/zmT.* root of
// its own (a temp HOME, its zellij socket folder, a free web port), so it never meets the user's
// sessions, settings, clipboard or Notification Center. `close` quits it the normal way and
// checks that nothing of it is left running.

import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { _electron as electron, test, type ElectronApplication, type Page } from '@playwright/test';
import { localEnvironment } from '../../src/core/environment';
import { testProfile } from '../../src/core/profile';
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
  /** `afterQuit` runs once the app has quit, before its sessions and folders are cleared. */
  close(afterQuit?: () => void): Promise<void>;
}

/** `prepareHome`: writes into the test's HOME before the app starts (an rc file, a tool). */
export async function launchApp(o: { settings?: Record<string, unknown>; state?: string; prepareHome?: (home: string) => void } = {}): Promise<TestApp> {
  const userServer = listeners(8082);
  const root = mkdtempSync('/tmp/zmT.');
  const home = join(root, 'home');
  mkdirSync(home);
  o.prepareHome?.(home);
  mkdirSync(join(root, 'support'));
  if (o.settings !== undefined) writeFileSync(join(root, 'support/settings.json'), JSON.stringify(o.settings));
  if (o.state !== undefined) writeFileSync(join(root, 'support/state.json'), o.state);
  const port = await freePort();
  const app = await electron.launch({
    args: [join(repo, 'out/main/index.js')],
    env: {
      ...localEnvironment(process.env, home),
      HOME: home, TESSERA_PROFILE: 'test', TESSERA_TEST_ROOT: root, TESSERA_TEST_PORT: String(port),
    },
  });
  // The window, the overlay and the corner all load the app's page; the hash says which.
  const find = (kind: string) => app.windows().find((p) => p.url().endsWith(`index.html#${kind}`));
  await until('the window\'s page', () => find('window') !== undefined, 30_000);
  const page = find('window');
  if (page === undefined) throw new Error('no window page');
  const appPage = async (kind: 'overlay' | 'corner') => {
    await until(`the ${kind}'s page`, () => find(kind) !== undefined, 30_000);
    const p = find(kind);
    if (p === undefined) throw new Error(`no ${kind} page`);
    return p;
  };
  const close = async (afterQuit?: () => void) => {
    await app.close();
    afterQuit?.();
    // Sessions outlive the app, as they should: the test's go now, with its web server.
    const socketDir = testProfile(root, port).zellijSocketDir;
    if (socketDir !== null && existsSync(socketDir)) {
      const env = { ...localEnvironment(process.env, home, socketDir), HOME: home };
      const zellij = (...args: string[]) => spawnSync('zellij', args, { env, encoding: 'utf8', timeout: 20_000, stdio: ['ignore', 'pipe', 'pipe'] });
      const listed = zellij('list-sessions', '--short', '--no-formatting');
      if (listed.status === 0) for (const s of listed.stdout.split('\n').filter((l) => l !== '')) { zellij('kill-session', s); zellij('delete-session', '--force', s); }
      zellij('web', '--stop');
      for (let i = 0; i < 15 && listeners(port) !== ''; i++) spawnSync('sleep', ['0.2']);
    }
    const ours = () => spawnSync('ps', ['-axwwE', '-o', 'pid=,command='], { encoding: 'utf8' }).stdout.split('\n')
      .filter((l) => l.includes(root) && !l.includes('ps -axwwE'));
    for (let i = 0; i < 50 && ours().length > 0; i++) spawnSync('sleep', ['0.2']);
    const left = ours();
    rmSync(root, { recursive: true, force: true });
    if (left.length > 0) throw new Error(`still running: ${left.map((l) => l.trim()).join('\n')}`);
    if (listeners(port) !== '') throw new Error(`the test web server on ${String(port)} is still running`);
    if (listeners(8082) !== userServer) throw new Error('the web server on 8082 changed');
  };
  return { app, page, appPage, root, home, port, close };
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
