import type { UserConfig } from 'vite';
import { defineConfig } from 'vitest/config';

/** Output of `vite build --mode vercel`: the scheduled batch build function (LF-76). */
export const VERCEL_FUNCTION_OUT_DIR = 'dist/vercel';
export const VERCEL_FUNCTION_FILE = 'index.cjs';

// Default build: bundles the jobs CLI (and the workspace libraries it imports) into one
// ES module that GitHub Actions runs with `node apps/jobs/dist/main.js <command>`.
// Dependencies from node_modules stay external.
const cliBuild: UserConfig['build'] = {
  ssr: 'src/main.ts',
  outDir: 'dist',
  target: 'node22',
  emptyOutDir: true,
};

// `--mode vercel`: the scheduled batch build as a Vercel Function. As for the API's
// function, everything, node_modules included, goes into one CommonJS file, because a
// function directory holds only what is copied into it (tools/vercel-output).
// `pg-native` is pg's optional native binding, never installed.
const vercelFunctionBuild: UserConfig['build'] = {
  ssr: 'src/vercel/main.ts',
  outDir: VERCEL_FUNCTION_OUT_DIR,
  target: 'node22',
  emptyOutDir: true,
  rolldownOptions: {
    external: ['pg-native'],
    output: { format: 'cjs', entryFileNames: VERCEL_FUNCTION_FILE, exports: 'default' },
  },
};

export default defineConfig(({ mode }) => ({
  build: mode === 'vercel' ? vercelFunctionBuild : cliBuild,
  ssr: mode === 'vercel' ? { noExternal: true } : {},
  test: {
    // Integration tests start an in-process Postgres (PGlite) and migrate it.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
}));
