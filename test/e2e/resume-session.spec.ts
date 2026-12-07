import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { Store } from '../../src/app/store';
import { localEnvironment } from '../../src/core/environment';
import { testProfile } from '../../src/core/profile';
import { launchApp, printLogsOnFailure, type TestApp } from './app';

interface TesseraTest { store: Store }
let app: TestApp | undefined;
printLogsOnFailure(() => app);
test.afterEach(async () => { await app?.close(); });

test('closing the last zellij tab clears the terminal and Resume attaches to the saved session', async () => {
  const host = randomUUID().toUpperCase();
  const a = app = await launchApp({ state: JSON.stringify({ hosts: [{ id: host, name: 'This Mac', kind: 'local' }], folders: {} }) });
  mkdirSync(join(a.home, 'resume-project'));

  await expect.poll(() => a.app.evaluate(() =>
    (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest.store.hosts[0]?.state.kind)).toBe('ready');
  const ref = await a.app.evaluate(async (_electron, host) => {
    const { store } = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest;
    await store.dispatch({ kind: 'newSession', host, folder: '~/resume-project' });
    if (store.selected === null) throw new Error('Session did not start');
    return store.selected;
  }, host);

  const env = { ...localEnvironment(process.env, a.home, testProfile(a.root, a.port).zellijSocketDir ?? undefined), HOME: a.home };
  const z = (...args: string[]) => execFileSync('zellij', ['--session', ref.name, 'action', ...args], { env, encoding: 'utf8', timeout: 5_000 });
  const terminal = () => a.app.windows().find((page) => page.url().startsWith(`http://127.0.0.1:${String(a.port)}/`));
  await expect.poll(() => terminal()?.url()).toBeDefined();
  await expect.poll(() => z('list-clients').includes('terminal_0')).toBe(true);
  const oldTerminal = terminal();
  if (oldTerminal === undefined) throw new Error('No terminal page');
  z('rename-tab', 'saved-tab');
  z('save-session');
  // The host list should drive the change even if the old page's reload never comes through.
  await a.app.evaluate(() => {
    const { store } = (globalThis as unknown as { tesseraTest: TesseraTest }).tesseraTest;
    const original = store.mayReload.bind(store);
    store.mayReload = async () => {
      store.mayReload = original;
      return await new Promise<boolean>(() => undefined);
    };
  });
  z('close-tab');

  const row = a.page.getByRole('button', { name: 'resume-project' });
  await expect(row.getByText('ended')).toBeVisible({ timeout: 15_000 });
  const resume = a.page.getByRole('button', { name: 'Resume Session' });
  await expect(resume).toBeVisible();
  await expect.poll(() => oldTerminal.isClosed()).toBe(true);

  await resume.click();
  await expect(row).toHaveAttribute('title', /\bRunning\b/, { timeout: 15_000 });
  await expect.poll(() => terminal()?.url()).toBeDefined();
  await expect.poll(() => z('list-tabs').includes('saved-tab')).toBe(true);
});
