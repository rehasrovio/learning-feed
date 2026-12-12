import type {
  CreateSourceRequestInput,
  FollowedSubjects,
  ListSourcesResponse,
  LocalDate,
  SourceView,
  UpdateSettingsRequest,
  UpdateSourceRequest,
} from '@learning-feed/shared';
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type InfiniteData,
} from '@tanstack/react-query';
import { useServices } from '../app/services.js';
import { listAllTopics } from './feed-source.js';

/**
 * TanStack Query hooks: the only way screens read server state. Query functions call the
 * `FeedSource`, which validates what it returns.
 */

export const queryKeys = {
  today: (date: LocalDate) => ['today', date] as const,
  onboardingOptions: ['onboarding-options'] as const,
  topics: ['topics'] as const,
  sources: ['sources'] as const,
  settings: ['settings'] as const,
  subjects: ['subjects'] as const,
  role: ['role'] as const,
};

/** Sources per page on the Sources screen; the API allows up to 100. */
export const SOURCES_PAGE_SIZE = 20;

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

/** All of the user's topics, in name order (a handful; see `listAllTopics`). */
export function useTopicsQuery() {
  const { feedSource } = useServices();
  return useQuery({
    queryKey: queryKeys.topics,
    queryFn: ({ signal }) => listAllTopics(feedSource, signal),
  });
}

/** The user's sources, a page at a time; `fetchNextPage` loads the next one. */
export function useSourcesQuery() {
  const { feedSource } = useServices();
  return useInfiniteQuery({
    queryKey: queryKeys.sources,
    queryFn: ({ pageParam, signal }) =>
      feedSource.listSources(
        pageParam === null
          ? { limit: SOURCES_PAGE_SIZE }
          : { cursor: pageParam, limit: SOURCES_PAGE_SIZE },
        signal,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
  });
}

/** Adds a source; the list is reloaded afterwards so the new one shows first. */
export function useAddSourceMutation() {
  const { feedSource } = useServices();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: CreateSourceRequestInput) => feedSource.addSource(request),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: queryKeys.sources }),
  });
}

function replaceSource(
  data: InfiniteData<ListSourcesResponse, string | null> | undefined,
  updated: SourceView,
): InfiniteData<ListSourcesResponse, string | null> | undefined {
  if (data === undefined) return undefined;
  return {
    ...data,
    pages: data.pages.map((page) => ({
      ...page,
      items: page.items.map((source) => (source.id === updated.id ? updated : source)),
    })),
  };
}

export interface SourceUpdate {
  readonly id: string;
  readonly changes: UpdateSourceRequest;
}

/**
 * Changes one source and puts the server's answer in place in the cached list, so the row
 * shows what was stored without reloading every page.
 */
export function useUpdateSourceMutation() {
  const { feedSource } = useServices();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, changes }: SourceUpdate) => feedSource.updateSource(id, changes),
    onSuccess: (updated) => {
      queryClient.setQueryData<InfiniteData<ListSourcesResponse, string | null>>(
        queryKeys.sources,
        (data) => replaceSource(data, updated),
      );
    },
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
