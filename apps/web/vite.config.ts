import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';

/** The light background, also the splash screen colour while the installed app starts. */
const BACKGROUND_COLOR = '#f4f4f1';

/** Paths served by the API (apps/api), directly or below an `/api` prefix. */
const API_PATH_PREFIXES = [/^\/auth\//, /^\/v1\//, /^\/api\//, /^\/health$/, /^\/me$/];

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      // A new version activates on the next launch without asking; the app holds no
      // unsaved work that a reload could lose (progress and actions are on the device).
      registerType: 'autoUpdate',
      injectRegister: 'script-defer',
      includeAssets: ['icons/icon.svg', 'icons/apple-touch-icon-180.png'],
      manifest: {
        id: '/',
        name: 'Learning Feed',
        short_name: 'Learning Feed',
        description: 'A short daily batch from sources you chose. It ends.',
        lang: 'en',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: BACKGROUND_COLOR,
        theme_color: BACKGROUND_COLOR,
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: '/icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // The app shell is precached so the app opens offline. API answers are not cached
        // by the service worker: today's batch is kept on the device by the app itself
        // (src/data/today-cache.ts), and every other answer must be fresh.
        globPatterns: ['**/*.{js,css,html,svg,png,webmanifest}'],
        navigateFallback: '/index.html',
        // When the API shares the app's origin, a visit to sign-in (or any API path) must
        // reach the server, not be answered with the app shell.
        navigateFallbackDenylist: API_PATH_PREFIXES,
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  preview: {
    port: 4173,
    strictPort: true,
  },
  test: {
    environment: 'jsdom',
    include: ['src/**/*.test.{ts,tsx}'],
    // Vitest blanks CSS by default; the contrast test reads the real theme tokens.
    css: { include: [/theme\.css/] },
  },
});
