import type {
  FollowedSubjects,
  LocalDate,
  TodayCard,
  TodayResponse,
  UpdateSettingsRequest,
} from '@learning-feed/shared';
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { useServices } from '../app/services.js';
import type { LibraryFilter } from './feed-source.js';

/**
 * TanStack Query hooks: the only way screens read server state. Query functions call the
 * `FeedSource`, which validates what it returns.
 */

export const queryKeys = {
  today: (date: LocalDate) => ['today', date] as const,
  settings: ['settings'] as const,
  subjects: ['subjects'] as const,
  content: (id: string) => ['content', id] as const,
  library: ['library'] as const,
  libraryFiltered: (state: LibraryFilter) => ['library', state] as const,
  revisitPick: ['revisit-pick'] as const,
  role: ['role'] as const,
};

/**
 * Marks the device copy of today's batch as fetched at the epoch, so it always counts as
 * stale. Without it TanStack Query stamps `initialData` as fetched just now, and within
 * `staleTime` a cold open would show the device copy (possibly "not ready yet", or missing
 * decisions made on another device) without asking the server at all.
 */
const DEVICE_COPY_UPDATED_AT_MS = 0;

/**
 * Sets a card's decision in every cached copy of today's batch, so Today shows a save or
 * a skip at once and keeps showing it after the action is sent, until the server's next
 * answer confirms it (LF-71).
 */
export function setTodayDecision(
  queryClient: QueryClient,
  itemId: string,
  decision: TodayCard['decision'],
): void {
  queryClient.setQueriesData<TodayResponse>({ queryKey: ['today'] }, (today) =>
    today?.status !== 'ready'
      ? today
      : {
          ...today,
          cards: today.cards.map((card) =>
            card.item.id === itemId ? { ...card, decision } : card,
          ),
        },
  );
}

/**
 * Asks the server for today's batch again once the queued actions have been sent. Does
 * nothing when nothing is queued: the answer on screen already includes everything.
 */
export function refreshTodayAfterSend(
  queryClient: QueryClient,
  outbox: { pending(): readonly unknown[] },
  outboxSync: { idle(): Promise<void> },
): void {
  if (outbox.pending().length === 0) return;
  void outboxSync.idle().then(() => queryClient.invalidateQueries({ queryKey: ['today'] }));
}

/** How long an opened piece of content counts as fresh: one hour. */
const CONTENT_STALE_TIME_MS = 60 * 60 * 1000;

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

/**
 * One published card or lesson (LF-46). Content is immutable per version, so a copy is
 * fresh for an hour; the source keeps one on the device for offline reading.
 */
export function useContentQuery(id: string) {
  const { feedSource } = useServices();
  return useQuery({
    queryKey: queryKeys.content(id),
    queryFn: ({ signal }) => feedSource.getContent(id, signal),
    staleTime: CONTENT_STALE_TIME_MS,
    networkMode: 'always',
  });
}

/**
 * What the user saved (LF-20), one page at a time: `fetchNextPage` loads the next, older
 * page when the user asks for it. Pages are never loaded on scroll.
 */
export function useLibraryQuery(state: LibraryFilter) {
  const { feedSource } = useServices();
  return useInfiniteQuery({
    queryKey: queryKeys.libraryFiltered(state),
    queryFn: ({ pageParam, signal }) =>
      feedSource.getLibrary(pageParam === null ? { state } : { state, cursor: pageParam }, signal),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });
}

/** How many of the oldest saves the Done screen looks through for one never opened. */
const REVISIT_SCAN_LIMIT = 20;

/**
 * The oldest saves (LF-21, LF-58), for the Done screen's "worth revisiting", which picks
 * the first never opened. The device keeps the last answer, so it shows offline too.
 */
export function useOldestSavedQuery() {
  const { feedSource } = useServices();
  return useQuery({
    queryKey: queryKeys.revisitPick,
    queryFn: async ({ signal }) =>
      (
        await feedSource.getLibrary(
          { state: 'saved', order: 'oldest', limit: REVISIT_SCAN_LIMIT },
          signal,
        )
      ).items,
  });
}

/** The library subjects the user follows (`GET /v1/subjects`). */
export function useSubjectsQuery() {
  const { feedSource } = useServices();
  return useQuery({
    queryKey: queryKeys.subjects,
    queryFn: ({ signal }) => feedSource.getSubjects(signal),
  });
}

/**
 * Replaces the followed subjects and keeps the cached copy in step. Today is asked again,
 * since a user who followed nothing now waits for a batch rather than onboarding.
 */
export function useUpdateSubjectsMutation() {
  const { feedSource } = useServices();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (followed: FollowedSubjects) => feedSource.updateSubjects(followed),
    onSuccess: (followed) => {
      queryClient.setQueryData(queryKeys.subjects, followed);
      void queryClient.invalidateQueries({ queryKey: ['today'] });
    },
  });
}

/** The user's batch settings (`GET /v1/settings`). */
export function useSettingsQuery() {
  const { feedSource } = useServices();
  return useQuery({
    queryKey: queryKeys.settings,
    queryFn: ({ signal }) => feedSource.getSettings(signal),
  });
}

/** Changes some settings and keeps the cached copy in step with the server's answer. */
export function useUpdateSettingsMutation() {
  const { feedSource } = useServices();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (change: UpdateSettingsRequest) => feedSource.updateSettings(change),
    onSuccess: (settings) => {
      queryClient.setQueryData(queryKeys.settings, settings);
    },
  });
}

/**
 * The caller's role, to decide whether to offer the Studio. Only a hint for the screen:
 * the server checks the role on every Studio request. Kept for the session.
 */
export function useRoleQuery() {
  const { studioSource } = useServices();
  return useQuery({
    queryKey: queryKeys.role,
    queryFn: ({ signal }) => studioSource.getRole(signal),
    staleTime: Number.POSITIVE_INFINITY,
  });
}
