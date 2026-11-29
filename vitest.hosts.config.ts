import { defineConfig } from 'vitest/config';

// `npm run check:hosts`: the Docker test hosts (test/hosts/docker.ts). One file at a time, so
// containers and the zellij build aren't fetched or built twice at once.
export default defineConfig({
  test: {
    include: ['test/hosts/**/*.test.ts'],
    environment: 'node',
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 180_000,
  },
});
