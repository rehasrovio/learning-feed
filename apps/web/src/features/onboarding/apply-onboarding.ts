import type { SubjectSlug, UpdateSettingsRequest } from '@learning-feed/shared';
import type { FeedSource } from '../../data/feed-source.js';

export interface PickedOnboarding {
  /** The library subjects to follow; at least one. */
  readonly subjects: readonly SubjectSlug[];
  /** Batch size and the device's time zone, saved so the server builds the right batch. */
  readonly settings: UpdateSettingsRequest;
}

/**
 * Stores the first-run picks on the server: the followed subjects (`PUT /v1/subjects`) and
 * the batch settings (`PATCH /v1/settings`), both at once. Both calls replace or set state,
 * so running it again after a partial failure is safe. Any failure is passed on, so the
 * screen can say what went wrong and offer a retry.
 */
export async function applyOnboarding(
  source: Pick<FeedSource, 'updateSubjects' | 'updateSettings'>,
  picked: PickedOnboarding,
): Promise<void> {
  await Promise.all([
    source.updateSubjects({ followed: [...picked.subjects] }),
    source.updateSettings(picked.settings),
  ]);
}
