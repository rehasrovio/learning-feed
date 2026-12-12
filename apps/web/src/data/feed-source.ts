import {
  hasNoDuplicates,
  PAGE_LIMIT_MAX,
  sourceSchema,
  topicSchema,
  type CreateSourceRequestInput,
  type CreateTopicRequestInput,
  type FollowedSubjects,
  type ListSourcesResponse,
  type ListTopicsResponse,
  type LocalDate,
  type PageQuery,
  type SourceView,
  type TodayResponse,
  type TopicView,
  type UpdateSettingsRequest,
  type UpdateSourceRequest,
  type UserSettings,
} from '@learning-feed/shared';
import { z } from 'zod';

/**
 * Where the screens get their data. Screens only see this interface (through TanStack
 * Query hooks in `queries.ts`), so the fixture implementation (tests, Playwright, and any
 * build without an API address) and the HTTP implementation (`http/http-feed-source.ts`)
 * are interchangeable. Every implementation validates what it returns with the shared
 * schemas and fails only with the errors in `request-errors.ts`: `RejectedRequestError`
 * for a refused request, `UnauthenticatedError`, `NetworkError` or
 * `UnexpectedResponseError`.
 */
export interface FeedSource {
  /** Today's batch for the device's local day (`GET /v1/today`). */
  getToday(date: LocalDate, signal: AbortSignal): Promise<TodayResponse>;
  /** The topics and starter sources offered on first run. */
  getOnboardingOptions(signal: AbortSignal): Promise<OnboardingOptions>;
  /** One page of the user's topics, in name order (`GET /v1/topics`). */
  listTopics(query: PageQuery, signal: AbortSignal): Promise<ListTopicsResponse>;
  /** Creates a topic; a name the user already has is refused as `conflict` (`POST /v1/topics`). */
  createTopic(request: CreateTopicRequestInput): Promise<TopicView>;
  /** One page of the user's sources, newest first (`GET /v1/sources`). */
  listSources(query: PageQuery, signal: AbortSignal): Promise<ListSourcesResponse>;
  /** Adds a source from a pasted URL; the server finds its feed (`POST /v1/sources`). */
  addSource(request: CreateSourceRequestInput): Promise<SourceView>;
  /** Changes a source's weight, muted flag, name or topics (`PATCH /v1/sources/:id`). */
  updateSource(id: string, changes: UpdateSourceRequest): Promise<SourceView>;
  /** The library subjects the user follows, in catalogue order (`GET /v1/subjects`). */
  getSubjects(signal: AbortSignal): Promise<FollowedSubjects>;
  /** Replaces the followed subjects (`PUT /v1/subjects`). */
  updateSubjects(followed: FollowedSubjects): Promise<FollowedSubjects>;
  /** The user's batch size, refresh time and time zone (`GET /v1/settings`). */
  getSettings(signal: AbortSignal): Promise<UserSettings>;
  /** Changes some of the settings; refused fields come back as field errors (`PATCH /v1/settings`). */
  updateSettings(change: UpdateSettingsRequest): Promise<UserSettings>;
}

/**
 * Onboarding asks for 3 to 5 topics: enough for variety, few enough that a batch of 10
 * still has depth in each (Product & UX spec).
 */
export const ONBOARDING_TOPICS_MIN = 3;
export const ONBOARDING_TOPICS_MAX = 5;

/**
 * A topic offered on first run: one the user already has (with its `id`), or a suggestion
 * (`id` is `null`) that is created through the Topics API when the user picks it.
 */
const suggestedTopicSchema = z.object({
  id: topicSchema.shape.id.nullable(),
  name: topicSchema.shape.name,
});

/** A starter source is offered by its address; picking it adds it like a pasted URL. */
const starterSourceSchema = sourceSchema.pick({ url: true, name: true, type: true });

export const onboardingOptionsSchema = z.object({
  topics: z
    .array(suggestedTopicSchema)
    .min(ONBOARDING_TOPICS_MIN)
    .refine((topics) => hasNoDuplicates(topics.map((topic) => topic.name.toLowerCase())), {
      error: 'A suggested topic appears once',
    }),
  starterSources: z
    .array(starterSourceSchema)
    .min(1)
    .refine((sources) => hasNoDuplicates(sources.map((source) => source.url)), {
      error: 'A starter source appears once',
    }),
});
export type OnboardingOptions = z.infer<typeof onboardingOptionsSchema>;
export type SuggestedTopic = OnboardingOptions['topics'][number];
export type StarterSource = OnboardingOptions['starterSources'][number];

/**
 * Most pages `listAllTopics` reads: 1,000 topics, far beyond the 3 to 5 a user starts with,
 * so a server that keeps answering with a cursor cannot keep the app fetching forever.
 */
export const TOPIC_PAGES_MAX = 10;

/**
 * Every topic the user has, in name order, read a full page at a time. Onboarding and the
 * source topic picker need the whole list; it stays small (a handful per user).
 */
export async function listAllTopics(
  source: Pick<FeedSource, 'listTopics'>,
  signal: AbortSignal,
): Promise<TopicView[]> {
  const topics: TopicView[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < TOPIC_PAGES_MAX; page += 1) {
    const response = await source.listTopics(
      cursor === undefined ? { limit: PAGE_LIMIT_MAX } : { cursor, limit: PAGE_LIMIT_MAX },
      signal,
    );
    topics.push(...response.items);
    if (response.nextCursor === null) return topics;
    cursor = response.nextCursor;
  }
  return topics;
}
