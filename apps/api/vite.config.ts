import { defineConfig } from 'vitest/config';

// Bundles the API (and the workspace libraries it imports) into one ES module
// for the server runtime. Dependencies from node_modules stay external.
export default defineConfig({
  build: {
    ssr: 'src/index.ts',
    outDir: 'dist',
    target: 'node22',
    emptyOutDir: true,
  },
  test: {
    // Data route tests start an in-process Postgres (PGlite) and migrate it.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
