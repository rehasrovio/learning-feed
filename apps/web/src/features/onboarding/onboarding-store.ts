import {
  batchSizeSchema,
  hasNoDuplicates,
  idSchema,
  utcTimestampSchema,
} from '@learning-feed/shared';
import { z } from 'zod';
import { readJson, writeJson, type KeyValueStore } from '../../platform/storage.js';
import { ONBOARDING_TOPICS_MAX, ONBOARDING_TOPICS_MIN } from '../../data/feed-source.js';

/**
 * What the user chose on first run. Kept on the device for now: it marks onboarding as
 * done and holds the choices until the Topics and Sources endpoints (LF-11, LF-8) can
 * store them on the server.
 */
export const ONBOARDING_KEY = 'lf.onboarding.v1';

const uniqueIds = z.array(idSchema).refine(hasNoDuplicates, { error: 'Each id appears once' });

export const onboardingChoicesSchema = z.object({
  topicIds: uniqueIds.min(ONBOARDING_TOPICS_MIN).max(ONBOARDING_TOPICS_MAX),
  sourceIds: uniqueIds.min(1),
  batchSize: batchSizeSchema,
  completedAt: utcTimestampSchema,
});
export type OnboardingChoices = z.infer<typeof onboardingChoicesSchema>;

export function loadOnboarding(store: KeyValueStore): OnboardingChoices | null {
  return readJson(store, ONBOARDING_KEY, onboardingChoicesSchema);
}

export function saveOnboarding(store: KeyValueStore, choices: OnboardingChoices): void {
  writeJson(store, ONBOARDING_KEY, onboardingChoicesSchema.parse(choices));
}
