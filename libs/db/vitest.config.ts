import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Each database test starts an in-process Postgres (PGlite) and migrates it,
    // which can take a few seconds on a slow CI runner.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
