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
 * Today's batch. The copy cached on the device is shown at once, then refreshed in the
 * background. `networkMode: 'always'` runs the request even when the browser reports
 * offline, because the source itself falls back to the device cache.
 */
export function useTodayQuery(date: LocalDate) {
  const { feedSource, todayCache } = useServices();
  return useQuery({
    queryKey: queryKeys.today(date),
    queryFn: ({ signal }) => feedSource.getToday(date, signal),
    initialData: () => todayCache.read(date) ?? undefined,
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
