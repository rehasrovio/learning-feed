import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App.js';
import { AppProviders, createQueryClient } from './app/AppProviders.js';
import { createServices } from './app/create-services.js';
import { createFixtureFeedSource } from './data/fixture-feed-source.js';
import { systemClock } from './platform/clock.js';
import { createInstallPrompt } from './platform/install-prompt.js';
import { createBrowserStore } from './platform/storage.js';
import './styles/theme.css';
import './styles/base.css';

const rootElement = document.getElementById('root');
if (rootElement === null) {
  throw new Error('index.html must contain an element with id "root"');
}

// Fixtures are the only data source until the API endpoints exist (LF-5, LF-11).
const services = createServices({
  feedSource: createFixtureFeedSource(),
  store: createBrowserStore(),
  clock: systemClock,
  newId: () => crypto.randomUUID(),
  installPrompt: createInstallPrompt(window),
});

createRoot(rootElement).render(
  <StrictMode>
    <AppProviders services={services} queryClient={createQueryClient()}>
      <App />
    </AppProviders>
  </StrictMode>,
);
