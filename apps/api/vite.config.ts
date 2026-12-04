import { defineConfig } from 'vite';

// Bundles the API (and the workspace libraries it imports) into one ES module
// for the server runtime. Dependencies from node_modules stay external.
export default defineConfig({
  build: {
    ssr: 'src/index.ts',
    outDir: 'dist',
    target: 'node22',
    emptyOutDir: true,
  },
});
