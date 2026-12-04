import type { FeedSource } from '../data/feed-source.js';
import { createTodayCache, withTodayCache } from '../data/today-cache.js';
import { createOutbox } from '../features/actions/outbox.js';
import type { Clock } from '../platform/clock.js';
import type { InstallPrompt } from '../platform/install-prompt.js';
import type { KeyValueStore } from '../platform/storage.js';
import type { AppServices } from './services.js';

export interface ServiceInputs {
  /** The raw data source; today's answers are cached on the device on top of it. */
  feedSource: FeedSource;
  store: KeyValueStore;
  clock: Clock;
  newId: () => string;
  installPrompt: InstallPrompt;
}

export function createServices({
  feedSource,
  store,
  clock,
  newId,
  installPrompt,
}: ServiceInputs): AppServices {
  const todayCache = createTodayCache(store);
  return {
    feedSource: withTodayCache(feedSource, todayCache),
    todayCache,
    store,
    clock,
    outbox: createOutbox({ store, clock, newId }),
    installPrompt,
  };
}
