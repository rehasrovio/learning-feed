import type { FeedSource } from '../data/feed-source.js';
import { createSessionState, type SessionClient } from '../data/session.js';
import type { StudioSource } from '../data/studio-source.js';
import { createContentCache, withContentCache } from '../data/content-cache.js';
import { createLibraryCache, withLibraryCache } from '../data/library-cache.js';
import { createTodayCache, withTodayCache } from '../data/today-cache.js';
import { createOutboxSync, withSyncOnEnqueue } from '../features/actions/outbox-sync.js';
import { createOutbox, type InteractionSender } from '../features/actions/outbox.js';
import type { Clock } from '../platform/clock.js';
import type { InstallPrompt } from '../platform/install-prompt.js';
import type { KeyValueStore } from '../platform/storage.js';
import type { AppServices } from './services.js';

export interface ServiceInputs {
  /** The raw data source; today's answers are cached on the device on top of it. */
  feedSource: FeedSource;
  studioSource: StudioSource;
  /** Where queued actions are sent. */
  interactionSender: InteractionSender;
  sessionClient: SessionClient;
  store: KeyValueStore;
  clock: Clock;
  newId: () => string;
  installPrompt: InstallPrompt;
  /** Fires `online` when the device reconnects (`window` in the browser). */
  connectivity: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
}

export function createServices({
  feedSource,
  studioSource,
  interactionSender,
  sessionClient,
  store,
  clock,
  newId,
  installPrompt,
  connectivity,
}: ServiceInputs): AppServices {
  const session = createSessionState();
  const todayCache = createTodayCache(store);
  const outbox = createOutbox({ store, clock, newId });
  const outboxSync = createOutboxSync({
    outbox,
    sender: interactionSender,
    connectivity,
    onUnauthenticated: (reason) => {
      session.set(reason);
    },
  });
  return {
    feedSource: withLibraryCache(
      withContentCache(withTodayCache(feedSource, todayCache), createContentCache(store)),
      createLibraryCache(store),
    ),
    studioSource,
    sessionClient,
    session,
    todayCache,
    store,
    clock,
    outbox: withSyncOnEnqueue(outbox, outboxSync),
    outboxSync,
    installPrompt,
  };
}
