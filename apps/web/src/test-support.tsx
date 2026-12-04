import { render } from '@testing-library/react';
import { fixtureId, topicFixtures } from '@learning-feed/shared/fixtures';
import { App } from './app/App.js';
import { AppProviders, createQueryClient } from './app/AppProviders.js';
import { createServices } from './app/create-services.js';
import type { AppServices } from './app/services.js';
import type { FeedSource } from './data/feed-source.js';
import { createFixtureFeedSource } from './data/fixture-feed-source.js';
import { saveOnboarding } from './features/onboarding/onboarding-store.js';
import { fixedClock } from './platform/clock.js';
import type { InstallPrompt, InstallState } from './platform/install-prompt.js';
import { createMemoryStore, type KeyValueStore } from './platform/storage.js';

/** Test-only helpers: the real app on in-memory storage and a fixed clock. */

export const testNow = '2026-12-04T08:00:00Z';

export function fakeInstallPrompt(state: InstallState = 'manual'): InstallPrompt {
  return {
    state: () => state,
    subscribe: () => () => undefined,
    install: () => Promise.resolve(false),
  };
}

export function onboardedStore(): KeyValueStore {
  const store = createMemoryStore();
  saveOnboarding(store, {
    topicIds: [topicFixtures.systemsDesign.id, topicFixtures.aiResearch.id, fixtureId('topic', 3)],
    sourceIds: [fixtureId('source', 1)],
    batchSize: 10,
    completedAt: '2026-12-01T09:00:00Z',
  });
  return store;
}

export interface RenderAppOptions {
  feedSource?: FeedSource;
  store?: KeyValueStore;
}

export function renderApp({
  feedSource = createFixtureFeedSource(),
  store = onboardedStore(),
}: RenderAppOptions = {}): { services: AppServices; unmount: () => void } {
  let nextId = 0;
  const services = createServices({
    feedSource,
    store,
    clock: fixedClock(testNow),
    newId: () => {
      nextId += 1;
      return fixtureId('interaction', 100 + nextId);
    },
    installPrompt: fakeInstallPrompt(),
  });
  // The app's own query defaults (staleTime included), so caching behaviour under test is
  // the shipped behaviour; only retries are off, so failures show without waiting.
  const queryClient = createQueryClient();
  queryClient.setDefaultOptions({
    queries: { ...queryClient.getDefaultOptions().queries, retry: false },
  });
  const { unmount } = render(
    <AppProviders services={services} queryClient={queryClient}>
      <App />
    </AppProviders>,
  );
  return { services, unmount };
}
