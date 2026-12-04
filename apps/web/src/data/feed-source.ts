import {
  hasNoDuplicates,
  sourceSchema,
  topicSchema,
  type LocalDate,
  type TodayResponse,
} from '@learning-feed/shared';
import { z } from 'zod';

/**
 * Where the screens get their data. Screens only see this interface (through TanStack
 * Query hooks in `queries.ts`), so the fixture implementation used today and the API
 * implementation that replaces it (LF-5 for `GET /today`, LF-11 for topics) are
 * interchangeable. Every implementation validates what it returns with the shared schemas.
 */
export interface FeedSource {
  /** Today's batch for the device's local day. */
  getToday(date: LocalDate, signal: AbortSignal): Promise<TodayResponse>;
  /** The topics and starter sources offered on first run. */
  getOnboardingOptions(signal: AbortSignal): Promise<OnboardingOptions>;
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
