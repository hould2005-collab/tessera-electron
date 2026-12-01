import { defineConfig } from 'vitest/config';

// `npm run test:host`: This Mac, under the test profile (test/thismac/harness.ts). One file at
// a time, as each starts zellij servers.
export default defineConfig({
  test: {
    include: ['test/thismac/**/*.test.ts'],
    environment: 'node',
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
