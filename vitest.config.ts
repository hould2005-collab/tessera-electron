import { defineConfig } from 'vitest/config';

// `npm run test`: quick, with no web server and no Docker. The host suites have their own
// configs: vitest.thismac.config.ts (`npm run test:host`) and vitest.hosts.config.ts
// (`npm run check:hosts`).
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['test/e2e/**', 'test/hosts/**', 'test/thismac/**', 'node_modules/**'],
    environment: 'node',
  },
});
