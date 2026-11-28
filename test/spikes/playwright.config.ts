import { defineConfig } from '@playwright/test';

// The M0 spikes: `npx playwright test -c test/spikes/playwright.config.ts`.
export default defineConfig({
  testDir: '.',
  timeout: 120_000,
  workers: 1,
  reporter: [['list']],
});
