import { createContext, useContext, type ReactNode } from 'react';
import type { FeedSource } from '../data/feed-source.js';
import type { SessionClient, SessionState } from '../data/session.js';
import type { StudioSource } from '../data/studio-source.js';
import type { TodayCache } from '../data/today-cache.js';
import type { OutboxSync } from '../features/actions/outbox-sync.js';
import type { Outbox } from '../features/actions/outbox.js';
import type { Clock } from '../platform/clock.js';
import type { InstallPrompt } from '../platform/install-prompt.js';
import type { KeyValueStore } from '../platform/storage.js';

/**
 * Everything the screens use to reach outside React: data, the session, device storage,
 * the clock, the action queue and its sending, and the install prompt. Created once in
 * `main.tsx` and replaced with in-memory versions in tests, so components never touch
 * `localStorage`, `fetch` or `Date.now()` directly.
 */
export interface AppServices {
  feedSource: FeedSource;
  /** The Content Studio's data; only editors reach the screens that use it. */
  studioSource: StudioSource;
  sessionClient: SessionClient;
  /** Whether the user is signed in, as far as the app knows. */
  session: SessionState;
  todayCache: TodayCache;
  store: KeyValueStore;
  clock: Clock;
  /** Queues actions; each new one also asks `outboxSync` to send. */
  outbox: Outbox;
  outboxSync: OutboxSync;
  installPrompt: InstallPrompt;
}

const ServicesContext = createContext<AppServices | null>(null);

export function ServicesProvider({
  services,
  children,
}: {
  services: AppServices;
  children: ReactNode;
}) {
  return <ServicesContext value={services}>{children}</ServicesContext>;
}

export function useServices(): AppServices {
  const services = useContext(ServicesContext);
  if (services === null) {
    throw new Error('useServices must be used inside <ServicesProvider>');
  }
  return services;
}
