import { defineConfig } from 'vitest/config';

// `npm run check:agents` (scripts/check-agents.mjs): the agent CLIs installed on this Mac, against
// what the everyday tests' stand-ins do (test/agents). Never part of `npm run check` or CI: run
// it after a CLI updates and before a release. One file at a time, each with zellij and hold.
export default defineConfig({
  test: {
    include: ['test/agents/**/*.test.ts'],
    environment: 'node',
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 120_000,
    reporters: ['verbose'],
  },
});
