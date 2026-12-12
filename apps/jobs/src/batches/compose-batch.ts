import type { LibraryCandidate } from '@learning-feed/ranking';
import { SUBJECTS, type CardReason } from '@learning-feed/shared';
import type { LibraryBatchCard } from './batch-store.js';

/**
 * Turns the day's library picks into batch cards (LF-45, library only since LF-54).
 * Pure; the build loads the picks and stores the result.
 */

/** "Why it's here" on a library card: the followed subject it came from. */
export function libraryReason(candidate: LibraryCandidate): CardReason {
  const subject = SUBJECTS.find((entry) => entry.slug === candidate.subject);
  return { code: 'key_concept', label: `New in ${subject?.name ?? candidate.subject}` };
}

export interface ComposeBatchInput {
  /** Library picks in reading order (`selectLibraryCards`). */
  readonly library: readonly LibraryCandidate[];
  readonly size: number;
  /** Makes the id of each card's new `items` row. */
  readonly newItemId: () => string;
}

/** The batch in card order: the first `size` picks, at positions 1, 2, 3 … */
export function composeBatch({ library, size, newItemId }: ComposeBatchInput): LibraryBatchCard[] {
  return library.slice(0, size).map((candidate, index) => ({
    position: index + 1,
    itemId: newItemId(),
    candidate,
    reason: libraryReason(candidate),
  }));
}
