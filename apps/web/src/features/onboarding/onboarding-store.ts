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
 * What the user chose on first run. The topics and starter sources themselves are stored
 * on the server (`/v1/topics`, `/v1/sources`); the device keeps the record that onboarding
 * is done, the ids of the picked topics, and the batch size, which has no server setting
 * yet. Records written before the API wiring also held `sourceIds`; the schema drops that
 * field, so they still read and onboarding is not asked again.
 */
export const ONBOARDING_KEY = 'lf.onboarding.v1';

const uniqueIds = z.array(idSchema).refine(hasNoDuplicates, { error: 'Each id appears once' });

export const onboardingChoicesSchema = z.object({
  topicIds: uniqueIds.min(ONBOARDING_TOPICS_MIN).max(ONBOARDING_TOPICS_MAX),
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
