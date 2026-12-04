import type { UserConfig } from 'vite';
import { defineConfig } from 'vitest/config';

/** Output of `vite build --mode vercel`: the single file the Vercel Function runs. */
export const VERCEL_FUNCTION_OUT_DIR = 'dist/vercel';
export const VERCEL_FUNCTION_FILE = 'index.cjs';

// Default build: bundles the API (and the workspace libraries it imports) into one ES
// module for the server runtime. Dependencies from node_modules stay external.
const libraryBuild: UserConfig['build'] = {
  ssr: 'src/index.ts',
  outDir: 'dist',
  target: 'node22',
  emptyOutDir: true,
};

// `--mode vercel`: the Vercel Function. Everything, node_modules included, goes into one
// CommonJS file, because a function directory holds only what is copied into it
// (tools/vercel-output); CommonJS is the format Vercel's Node.js launcher loads with no
// package.json beside it. `pg-native` is pg's optional native binding, never installed.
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
  build: mode === 'vercel' ? vercelFunctionBuild : libraryBuild,
  ssr: mode === 'vercel' ? { noExternal: true } : {},
  test: {
    // Data route tests start an in-process Postgres (PGlite) and migrate it.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
}));
