import { createContext, useContext, type ReactNode } from 'react';
import type { FeedSource } from '../data/feed-source.js';
import type { TodayCache } from '../data/today-cache.js';
import type { Outbox } from '../features/actions/outbox.js';
import type { Clock } from '../platform/clock.js';
import type { InstallPrompt } from '../platform/install-prompt.js';
import type { KeyValueStore } from '../platform/storage.js';

/**
 * Everything the screens use to reach outside React: data, device storage, the clock, the
 * action queue and the install prompt. Created once in `main.tsx` and replaced with in-memory versions in
 * tests, so components never touch `localStorage` or `Date.now()` directly.
 */
export interface AppServices {
  feedSource: FeedSource;
  todayCache: TodayCache;
  store: KeyValueStore;
  clock: Clock;
  outbox: Outbox;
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
