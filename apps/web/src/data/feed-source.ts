import {
  hasNoDuplicates,
  sourceSchema,
  topicSchema,
  type CreateSourceRequestInput,
  type ListSourcesResponse,
  type LocalDate,
  type PageQuery,
  type SourceView,
  type TodayResponse,
  type UpdateSourceRequest,
} from '@learning-feed/shared';
import { z } from 'zod';

/**
 * Where the screens get their data. Screens only see this interface (through TanStack
 * Query hooks in `queries.ts`), so the fixture implementation used today and the API
 * implementation that replaces it (LF-5 for `GET /today`, LF-11 for topics, LF-8's
 * `/v1/sources`) are interchangeable. Every implementation validates what it returns with
 * the shared schemas, and rejects a refused request with `RejectedRequestError`.
 */
export interface FeedSource {
  /** Today's batch for the device's local day. */
  getToday(date: LocalDate, signal: AbortSignal): Promise<TodayResponse>;
  /** The topics and starter sources offered on first run. */
  getOnboardingOptions(signal: AbortSignal): Promise<OnboardingOptions>;
  /** One page of the user's sources, newest first (`GET /v1/sources`). */
  listSources(query: PageQuery, signal: AbortSignal): Promise<ListSourcesResponse>;
  /** Adds a source from a pasted URL; the server finds its feed (`POST /v1/sources`). */
  addSource(request: CreateSourceRequestInput): Promise<SourceView>;
  /** Changes a source's weight, muted flag, name or topics (`PATCH /v1/sources/:id`). */
  updateSource(id: string, changes: UpdateSourceRequest): Promise<SourceView>;
}

/**
 * The server refused a request it understood, for example a URL with no feed. `message`
 * is for the user; `fieldErrors` maps a field such as `url` to the messages shown next to
 * it, as in the shared error response.
 */
export class RejectedRequestError extends Error {
  constructor(
    message: string,
    readonly fieldErrors: Readonly<Record<string, readonly string[]>> = {},
  ) {
    super(message);
    this.name = 'RejectedRequestError';
  }
}

/**
 * Onboarding asks for 3 to 5 topics: enough for variety, few enough that a batch of 10
 * still has depth in each (Product & UX spec).
 */
export const ONBOARDING_TOPICS_MIN = 3;
export const ONBOARDING_TOPICS_MAX = 5;

export const onboardingOptionsSchema = z.object({
  topics: z
    .array(topicSchema.pick({ id: true, name: true }))
    .min(ONBOARDING_TOPICS_MIN)
    .refine((topics) => hasNoDuplicates(topics.map((topic) => topic.id)), {
      error: 'A suggested topic appears once',
    }),
  starterSources: z
    .array(sourceSchema.pick({ id: true, name: true, type: true }))
    .min(1)
    .refine((sources) => hasNoDuplicates(sources.map((source) => source.id)), {
      error: 'A starter source appears once',
    }),
});
export type OnboardingOptions = z.infer<typeof onboardingOptionsSchema>;
export type SuggestedTopic = OnboardingOptions['topics'][number];
export type StarterSource = OnboardingOptions['starterSources'][number];
