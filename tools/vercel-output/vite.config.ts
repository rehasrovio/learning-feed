import { defineConfig } from 'vitest/config';

// Bundles the deploy tool into one ES module that the Vercel build runs with
// `node tools/vercel-output/dist/main.js` (the root `vercel-build` script).
export default defineConfig({
  build: {
    ssr: 'src/main.ts',
    outDir: 'dist',
    target: 'node22',
    emptyOutDir: true,
  },
});
