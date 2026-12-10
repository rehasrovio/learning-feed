import type {
  BacklogItem,
  CreateBacklogItemRequestInput,
  StudioContentDetail,
  StudioQueueQueryInput,
  StudioQueueResponse,
  UpdateDraftRequest,
  UserRole,
} from '@learning-feed/shared';

/**
 * Where the Content Studio gets its data (LF-42): the editor routes under `/v1/studio`
 * and the caller's role from `/v1/me`. Like `FeedSource`, there is a fixture
 * implementation (tests, Playwright, builds without an API) and an HTTP one; both
 * validate with the shared schemas and fail only with the errors in `request-errors.ts`.
 * A refused review action is a `RejectedRequestError` whose `type` says why (`conflict`
 * for a stale draft or a failing check, `validation_failed` with field errors).
 */
export interface StudioSource {
  /** The caller's role; the Studio is shown only to editors (`GET /v1/me`). */
  getRole(signal: AbortSignal): Promise<UserRole>;
  queue(query: StudioQueueQueryInput, signal: AbortSignal): Promise<StudioQueueResponse>;
  detail(itemId: string, signal: AbortSignal): Promise<StudioContentDetail>;
  addToBacklog(request: CreateBacklogItemRequestInput): Promise<BacklogItem>;
  /** Saves an edit of the draft opened with `etag`; refused as `conflict` if it changed. */
  updateDraft(
    itemId: string,
    etag: string,
    request: UpdateDraftRequest,
  ): Promise<StudioContentDetail>;
  approve(itemId: string, etag: string): Promise<StudioContentDetail>;
  reject(itemId: string, reason: string): Promise<StudioContentDetail>;
  regenerate(itemId: string, note: string): Promise<StudioContentDetail>;
  archive(itemId: string): Promise<StudioContentDetail>;
}
