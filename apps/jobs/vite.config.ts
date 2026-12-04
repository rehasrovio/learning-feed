import { defineConfig } from 'vitest/config';

// Bundles the jobs CLI (and the workspace libraries it imports) into one ES module
// that GitHub Actions runs with `node apps/jobs/dist/main.js <command>`.
// Dependencies from node_modules stay external.
export default defineConfig({
  build: {
    ssr: 'src/main.ts',
    outDir: 'dist',
    target: 'node22',
    emptyOutDir: true,
  },
  test: {
    // Integration tests start an in-process Postgres (PGlite) and migrate it.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
