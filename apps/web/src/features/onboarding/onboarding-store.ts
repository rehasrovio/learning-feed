import { paceMinutesSchema, utcTimestampSchema } from '@learning-feed/shared';
import { z } from 'zod';
import { readJson, writeJson, type KeyValueStore } from '../../platform/storage.js';

/**
 * What the device keeps of first run: that onboarding is done, and the pace chosen. The
 * picks themselves live on the server (`/v1/subjects`, `/v1/settings`). Records written
 * before LF-59 held `batchSize` instead of `paceMinutes`, and before LF-54 also `topicIds`
 * (and earlier `sourceIds`); the schema drops those fields, so they still read and
 * onboarding is not asked again.
 */
export const ONBOARDING_KEY = 'lf.onboarding.v1';

export const onboardingChoicesSchema = z.object({
  paceMinutes: paceMinutesSchema.optional(),
  completedAt: utcTimestampSchema,
});

export type OnboardingChoices = z.infer<typeof onboardingChoicesSchema>;

export function loadOnboarding(store: KeyValueStore): OnboardingChoices | null {
  return readJson(store, ONBOARDING_KEY, onboardingChoicesSchema);
}

export function saveOnboarding(store: KeyValueStore, choices: OnboardingChoices): void {
  writeJson(store, ONBOARDING_KEY, onboardingChoicesSchema.parse(choices));
}
