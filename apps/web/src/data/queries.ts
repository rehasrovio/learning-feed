import type { LocalDate } from '@learning-feed/shared';
import { useQuery } from '@tanstack/react-query';
import { useServices } from '../app/services.js';

/**
 * TanStack Query hooks: the only way screens read server state. Query functions call the
 * `FeedSource`, which validates what it returns.
 */

export const queryKeys = {
  today: (date: LocalDate) => ['today', date] as const,
  onboardingOptions: ['onboarding-options'] as const,
};

/**
 * Marks the device copy of today's batch as fetched at the epoch, so it always counts as
 * stale. Without it TanStack Query stamps `initialData` as fetched just now, and within
 * `staleTime` a cold open would show the device copy (possibly "not ready yet", or missing
 * decisions made on another device) without asking the server at all.
 */
const DEVICE_COPY_UPDATED_AT_MS = 0;

/**
 * Today's batch. The copy cached on the device is shown at once, then refreshed in the
 * background on every open. `networkMode: 'always'` runs the request even when the browser
 * reports offline, because the source itself falls back to the device cache.
 */
export function useTodayQuery(date: LocalDate) {
  const { feedSource, todayCache } = useServices();
  return useQuery({
    queryKey: queryKeys.today(date),
    queryFn: ({ signal }) => feedSource.getToday(date, signal),
    initialData: () => todayCache.read(date) ?? undefined,
    initialDataUpdatedAt: DEVICE_COPY_UPDATED_AT_MS,
    networkMode: 'always',
  });
}

export function useOnboardingOptionsQuery() {
  const { feedSource } = useServices();
  return useQuery({
    queryKey: queryKeys.onboardingOptions,
    queryFn: ({ signal }) => feedSource.getOnboardingOptions(signal),
    networkMode: 'always',
  });
}
