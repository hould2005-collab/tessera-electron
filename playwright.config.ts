import { defineConfig } from '@playwright/test';

export default defineConfig({
  timeout: 60_000,
  workers: 1,
  reporter: [['list']],
  projects: [
    // The window's page on its own, with the demo data: quick.
    { name: 'renderer', testDir: 'test/renderer' },
    // The real app in the test profile, and zellij's page.
    { name: 'app', testDir: 'test/e2e' },
    // The packaged app, with a test bundle id: `npm run e2e:packaged` builds it first.
    { name: 'packaged', testDir: 'test/packaged' },
    // The agent CLIs installed on this Mac in the real app: `npm run check:agents` only.
    { name: 'agents', testDir: 'test/agents', testMatch: '*.spec.ts' },
  ],
});
