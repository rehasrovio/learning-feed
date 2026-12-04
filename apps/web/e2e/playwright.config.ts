import { defineConfig, devices } from '@playwright/test';

/** `vite preview` serves the production build, service worker included. */
const PREVIEW_URL = 'http://localhost:4173';

/** Enough for `vite preview` to start on a slow CI runner. */
const SERVER_START_TIMEOUT_MS = 60_000;

/**
 * End-to-end journeys against the built app (`nx e2e` builds first). Chromium only: it is
 * the engine that installs PWAs on Android and desktop, and one browser keeps CI fast.
 */
export default defineConfig({
  testDir: '.',
  fullyParallel: true,
  forbidOnly: Boolean(process.env['CI']),
  retries: 0,
  reporter: process.env['CI'] ? [['list'], ['html', { open: 'never' }]] : 'list',
  outputDir: 'test-results',
  use: {
    baseURL: PREVIEW_URL,
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'] } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: {
    command: 'npx vite preview',
    url: PREVIEW_URL,
    reuseExistingServer: !process.env['CI'],
    timeout: SERVER_START_TIMEOUT_MS,
  },
});
