// The window's page with 0.2's demo data (src/renderer/demo.tsx), in Electron's Chromium with
// no app behind it: what it shows, and the intents and requests it sends (`window.__zmDemo`).

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';
import type { Answers, Intent, Query, Snapshot } from '../../src/core/api';
import type { PageRequest } from '../../src/core/app-page';
// Brings in `window.__zmDemo`'s type.
import type { Demo } from '../../src/renderer/demo/fake-backend';

const repo = join(import.meta.dirname, '../..');
const demoPage = join(repo, 'out/renderer/demo.html');

export interface DemoApp {
  app: ElectronApplication;
  page: Page;
  /** Loads the page again with these query parameters (`state`, `select`, `page`). */
  open(query?: Record<string, string>): Promise<void>;
  sent(): Promise<Intent[]>;
  /** What the page asked of the window: menus, focus back, Turn On Sharing. */
  requests(): Promise<PageRequest[]>;
  /** What the page asked the store (a palette command, folders, a sheet's action). */
  queries(): Promise<Query[]>;
  /** What the store answers from now on, in place of the demo's own answers. */
  answer(a: Partial<Answers>): Promise<void>;
  snapshot(): Promise<Snapshot>;
  set(s: Snapshot): Promise<void>;
  close(): Promise<void>;
}

/** `day`: drawn in Day; otherwise Night, whatever this Mac's appearance. */
export async function launchDemo(o: { day?: boolean } = {}): Promise<DemoApp> {
  const data = mkdtempSync(join(tmpdir(), 'zm-demo-'));
  const app = await electron.launch({
    args: [join(import.meta.dirname, 'demo-main.mjs')],
    env: { ...process.env, DEMO_PAGE: demoPage, DEMO_DATA: data, DEMO_LOOK: o.day === true ? 'day' : 'night' },
    // Playwright would otherwise make every page see Day (it emulates light by default).
    colorScheme: o.day === true ? 'light' : 'dark',
  });
  const page = await app.firstWindow();
  // The window is a real one: Chromium takes this Mac's pointer as where the mouse is, so
  // whatever is drawn under it would be hovered. Playwright's mouse, put just off the page,
  // takes its place.
  const away = () => page.mouse.move(-10, -10);
  await page.waitForFunction(() => window.__zmDemo !== undefined);
  await away();
  return {
    app, page,
    open: async (query = {}) => {
      await page.goto(`file://${demoPage}?${new URLSearchParams(query).toString()}`);
      await page.waitForFunction(() => window.__zmDemo !== undefined);
      await away();
    },
    sent: () => page.evaluate(() => window.__zmDemo?.sent ?? []),
    requests: () => page.evaluate(() => window.__zmDemo?.requests ?? []),
    queries: () => page.evaluate(() => window.__zmDemo?.queries ?? []),
    answer: (a) => page.evaluate((x) => { const d = window.__zmDemo; if (d !== undefined) d.answers = x; }, a),
    snapshot: () => page.evaluate(() => { const d: Demo | undefined = window.__zmDemo; if (d === undefined) throw new Error('no demo'); return d.snapshot; }),
    set: (s) => page.evaluate((x) => { window.__zmDemo?.set(x); }, s),
    close: async () => { await app.close(); rmSync(data, { recursive: true, force: true }); },
  };
}
