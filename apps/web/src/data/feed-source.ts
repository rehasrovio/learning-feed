import type {
  ContentDetail,
  LibraryResponse,
  FollowedSubjects,
  LocalDate,
  TodayResponse,
  UpdateSettingsRequest,
  UserSettings,
} from '@learning-feed/shared';

/**
 * Where the screens get their data. Screens only see this interface (through TanStack
 * Query hooks in `queries.ts`), so the fixture implementation (tests, Playwright, and any
 * build without an API address) and the HTTP implementation (`http/http-feed-source.ts`)
 * are interchangeable. Every implementation validates what it returns with the shared
 * schemas and fails only with the errors in `request-errors.ts`: `RejectedRequestError`
 * for a refused request, `UnauthenticatedError`, `NetworkError` or
 * `UnexpectedResponseError`.
 */
/**
 * One page of the Library: a state filter, the order (most recently saved first by
 * default), the cursor of the previous page and a page size.
 */
export interface LibraryPageRequest {
  readonly state: LibraryFilter;
  readonly order?: 'newest' | 'oldest';
  readonly cursor?: string;
  readonly limit?: number;
}

export type LibraryFilter = 'unread' | 'read' | 'done' | 'all';

export interface FeedSource {
  /** Today's batch for the device's local day (`GET /v1/today`). */
  getToday(date: LocalDate, signal: AbortSignal): Promise<TodayResponse>;
  /** One published card or lesson, to read in the app (`GET /v1/content/:id`). */
  getContent(id: string, signal: AbortSignal): Promise<ContentDetail>;
  /** One page of what the user saved, the most recently saved first (`GET /v1/library`). */
  getLibrary(query: LibraryPageRequest, signal: AbortSignal): Promise<LibraryResponse>;
  /** The library subjects the user follows, in catalogue order (`GET /v1/subjects`). */
  getSubjects(signal: AbortSignal): Promise<FollowedSubjects>;
  /** Replaces the followed subjects (`PUT /v1/subjects`). */
  updateSubjects(followed: FollowedSubjects): Promise<FollowedSubjects>;
  /** The user's batch size, refresh time and time zone (`GET /v1/settings`). */
  getSettings(signal: AbortSignal): Promise<UserSettings>;
  /** Changes some of the settings; refused fields come back as field errors (`PATCH /v1/settings`). */
  updateSettings(change: UpdateSettingsRequest): Promise<UserSettings>;
}
