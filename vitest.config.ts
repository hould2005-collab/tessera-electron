import { defineConfig } from 'vitest/config';

// `npm run test`: quick, with no web server and no Docker. The host suites have their own
// configs: vitest.thismac.config.ts (`npm run test:host`) and vitest.hosts.config.ts
// (`npm run check:hosts`).
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['test/e2e/**', 'test/hosts/**', 'test/thismac/**', 'node_modules/**'],
    environment: 'node',
    // Many cases write a program and run it. macOS assesses each new program on its first run:
    // 0.5–1 s on the owner's Mac (December 2026), queued when several suites run at once, so
    // Vitest's 5 s timed out cases that took 1 s alone. A case that hangs still fails.
    testTimeout: 20_000,
  },
});
