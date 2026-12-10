import type {
  CreateBacklogItemRequestInput,
  StudioContentDetail,
  StudioQueue,
  SubjectSlug,
  UpdateDraftRequest,
} from '@learning-feed/shared';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useServices } from '../../app/services.js';

/** TanStack Query hooks for the Studio; screens read server state only through these. */

export const studioKeys = {
  all: ['studio'] as const,
  queue: (queue: StudioQueue, subject: SubjectSlug | undefined) =>
    ['studio', 'queue', queue, subject ?? 'all'] as const,
  item: (itemId: string) => ['studio', 'item', itemId] as const,
};

/** Items per page in the queue; the API allows up to 100. */
export const QUEUE_PAGE_SIZE = 20;

export function useStudioQueue(queue: StudioQueue, subject: SubjectSlug | undefined) {
  const { studioSource } = useServices();
  return useInfiniteQuery({
    queryKey: studioKeys.queue(queue, subject),
    queryFn: ({ pageParam, signal }) =>
      studioSource.queue(
        {
          queue,
          ...(subject === undefined ? {} : { subject }),
          ...(pageParam === null ? {} : { cursor: pageParam }),
          limit: QUEUE_PAGE_SIZE,
        },
        signal,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    // An editor acts on what the server has now, not a copy from a minute ago.
    staleTime: 0,
  });
}

export function useStudioItem(itemId: string) {
  const { studioSource } = useServices();
  return useQuery({
    queryKey: studioKeys.item(itemId),
    queryFn: ({ signal }) => studioSource.detail(itemId, signal),
    staleTime: 0,
  });
}

/** After any change: the item shows the server's answer and every queue is reloaded. */
function useApplyDetail() {
  const queryClient = useQueryClient();
  return (detail: StudioContentDetail) => {
    queryClient.setQueryData(studioKeys.item(detail.item.id), detail);
    void queryClient.invalidateQueries({ queryKey: ['studio', 'queue'] });
  };
}

export function useAddToBacklog() {
  const { studioSource } = useServices();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (request: CreateBacklogItemRequestInput) => studioSource.addToBacklog(request),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['studio', 'queue'] }),
  });
}

export function useUpdateDraft(itemId: string) {
  const { studioSource } = useServices();
  const apply = useApplyDetail();
  return useMutation({
    mutationFn: ({ etag, request }: { etag: string; request: UpdateDraftRequest }) =>
      studioSource.updateDraft(itemId, etag, request),
    onSuccess: apply,
  });
}

export type ReviewAction =
  | { readonly kind: 'approve'; readonly etag: string }
  | { readonly kind: 'reject'; readonly reason: string }
  | { readonly kind: 'regenerate'; readonly note: string }
  | { readonly kind: 'archive' };

export function useReviewAction(itemId: string) {
  const { studioSource } = useServices();
  const apply = useApplyDetail();
  return useMutation({
    mutationFn: (action: ReviewAction) => {
      switch (action.kind) {
        case 'approve':
          return studioSource.approve(itemId, action.etag);
        case 'reject':
          return studioSource.reject(itemId, action.reason);
        case 'regenerate':
          return studioSource.regenerate(itemId, action.note);
        case 'archive':
          return studioSource.archive(itemId);
      }
    },
    onSuccess: apply,
  });
}
