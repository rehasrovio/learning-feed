import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App.js';
import { AppProviders, createQueryClient } from './app/AppProviders.js';
import { createServices } from './app/create-services.js';
import { readWebConfig } from './app/web-config.js';
import { createFixtureFeedSource } from './data/fixture-feed-source.js';
import { createFixtureLibrary, recordingInto } from './data/fixture-library.js';
import { createFixtureStudioSource } from './data/fixture-studio-source.js';
import { createApiClient } from './data/http/api-client.js';
import {
  browserDeviceState,
  createClientErrorReporter,
  flushWhenBack,
} from './data/http/client-error-reporter.js';
import { createHttpFeedSource, createHttpInteractionSender } from './data/http/http-feed-source.js';
import { createHttpStudioSource } from './data/http/http-studio-source.js';
import { createHttpSessionClient, fixtureSessionClient } from './data/session.js';
import { fixtureInteractionSender } from './features/actions/outbox-sync.js';
import { systemClock } from './platform/clock.js';
import { createInstallPrompt } from './platform/install-prompt.js';
import { registerServiceWorker } from './platform/register-service-worker.js';
import { createBrowserStore } from './platform/storage.js';
import '@fontsource-variable/inter/wght.css';
import '@fontsource-variable/source-serif-4/opsz.css';
import './styles/theme.css';
import './styles/base.css';

const rootElement = document.getElementById('root');
if (rootElement === null) {
  throw new Error('index.html must contain an element with id "root"');
}

/** The real API when `VITE_API_BASE_URL` is set; otherwise the fixtures, sending nothing. */
function dataServices() {
  const config = readWebConfig(import.meta.env);
  if (config.dataSource === 'fixtures') {
    const library = createFixtureLibrary();
    return {
      feedSource: createFixtureFeedSource(library),
      studioSource: createFixtureStudioSource(),
      interactionSender: recordingInto(library, fixtureInteractionSender),
      sessionClient: fixtureSessionClient,
    };
  }
  // `fetch` is bound so it is called on `window`, as browsers require.
  const browserFetch = window.fetch.bind(window);
  // Requests the app could not complete reach the server's logs (LF-65).
  const reporter = createClientErrorReporter({
    baseUrl: config.apiBaseUrl,
    fetch: browserFetch,
    now: () => new Date(),
    device: browserDeviceState(),
  });
  flushWhenBack(reporter, window);
  const api = createApiClient({
    baseUrl: config.apiBaseUrl,
    fetch: browserFetch,
    onRequestFailed: (failure) => {
      reporter.record(failure);
      // Often the server is reachable again by now, such as after a timeout.
      void reporter.flush();
    },
  });
  return {
    feedSource: createHttpFeedSource(api),
    studioSource: createHttpStudioSource(api),
    interactionSender: createHttpInteractionSender(api),
    sessionClient: createHttpSessionClient(api),
  };
}

const services = createServices({
  ...dataServices(),
  store: createBrowserStore(),
  clock: systemClock,
  newId: () => crypto.randomUUID(),
  installPrompt: createInstallPrompt(window),
  connectivity: window,
});

const queryClient = createQueryClient({
  onUnauthenticated: (reason) => {
    services.session.set(reason);
  },
});

createRoot(rootElement).render(
  <StrictMode>
    <AppProviders services={services} queryClient={queryClient}>
      <App />
    </AppProviders>
  </StrictMode>,
);

registerServiceWorker();
