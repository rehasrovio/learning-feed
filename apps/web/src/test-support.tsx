import { render } from '@testing-library/react';
import { fixtureId } from '@learning-feed/shared/fixtures';
import { App } from './app/App.js';
import { AppProviders, createQueryClient } from './app/AppProviders.js';
import { createServices } from './app/create-services.js';
import type { AppServices } from './app/services.js';
import type { FeedSource } from './data/feed-source.js';
import { createFixtureFeedSource } from './data/fixture-feed-source.js';
import { createFixtureStudioSource } from './data/fixture-studio-source.js';
import type { StudioSource } from './data/studio-source.js';
import { fixtureSessionClient, type SessionClient } from './data/session.js';
import { NetworkError } from './data/request-errors.js';
import type { InteractionSender } from './features/actions/outbox.js';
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
    paceMinutes: 10,
    completedAt: '2026-12-01T09:00:00Z',
  });
  return store;
}

/**
 * A server that cannot be reached, so queued actions stay on the device where tests can
 * look at them (`services.outbox.pending()`). Tests about sending pass their own sender.
 */
export const unreachableInteractionSender: InteractionSender = {
  send: () => Promise.reject(new NetworkError('Could not reach the server.')),
};

export interface RenderAppOptions {
  feedSource?: FeedSource;
  studioSource?: StudioSource;
  interactionSender?: InteractionSender;
  sessionClient?: SessionClient;
  store?: KeyValueStore;
  /** What the browser offers for installing the app; `manual` (no dialog) by default. */
  installState?: InstallState;
}

export interface RenderedApp {
  services: AppServices;
  /** Stands in for `window`: dispatch `online` on it to simulate reconnecting. */
  connectivity: EventTarget;
  unmount: () => void;
}

export function renderApp({
  feedSource = createFixtureFeedSource(),
  studioSource = createFixtureStudioSource(),
  interactionSender = unreachableInteractionSender,
  sessionClient = fixtureSessionClient,
  store = onboardedStore(),
  installState = 'manual',
}: RenderAppOptions = {}): RenderedApp {
  let nextId = 0;
  const connectivity = new EventTarget();
  const services = createServices({
    feedSource,
    studioSource,
    interactionSender,
    sessionClient,
    connectivity,
    store,
    clock: fixedClock(testNow),
    newId: () => {
      nextId += 1;
      return fixtureId('interaction', 100 + nextId);
    },
    installPrompt: fakeInstallPrompt(installState),
  });
  // The app's own query defaults (staleTime included), so caching behaviour under test is
  // the shipped behaviour; only retries are off, so failures show without waiting.
  const queryClient = createQueryClient({
    onUnauthenticated: (reason) => {
      services.session.set(reason);
    },
  });
  queryClient.setDefaultOptions({
    queries: { ...queryClient.getDefaultOptions().queries, retry: false },
  });
  const { unmount } = render(
    <AppProviders services={services} queryClient={queryClient}>
      <App />
    </AppProviders>,
  );
  return { services, connectivity, unmount };
}
