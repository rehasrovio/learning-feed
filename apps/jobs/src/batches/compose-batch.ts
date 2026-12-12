import type { LibraryCandidate, RankedCard } from '@learning-feed/ranking';
import { SUBJECTS, type CardReason } from '@learning-feed/shared';
import type { PlannedCard } from './batch-store.js';

/**
 * How a day's batch mixes library content with cards from followed sources (LF-45).
 * Pure; the build loads both kinds and stores the result.
 */

/**
 * Share of the batch offered to library content when the user also follows sources.
 * Learning Feed's own content is the product (decision 0003), so it gets at least half;
 * a user without sources gets library content only, and either kind fills the other's
 * unused places.
 */
export const LIBRARY_SHARE_WITH_SOURCES = 0.5;

/** How many places library content may take in a batch of `size`. */
export function librarySlots(size: number, followsSources: boolean): number {
  return followsSources ? Math.ceil(size * LIBRARY_SHARE_WITH_SOURCES) : size;
}

/** "Why it's here" on a library card: the followed subject it came from. */
export function libraryReason(candidate: LibraryCandidate): CardReason {
  const subject = SUBJECTS.find((entry) => entry.slug === candidate.subject);
  return { code: 'key_concept', label: `New in ${subject?.name ?? candidate.subject}` };
}

export interface ComposeBatchInput {
  /** Library picks in reading order (`selectLibraryCards`), up to `size` of them. */
  readonly library: readonly LibraryCandidate[];
  /** Source cards in ranking order (`selectBatch`). */
  readonly sources: readonly RankedCard[];
  readonly size: number;
  /** Makes the id of each library card's new `items` row. */
  readonly newItemId: () => string;
}

/**
 * The batch in card order, up to `size` cards:
 * - library content takes up to `librarySlots` places, or more when there are too few
 *   source cards to fill the rest;
 * - library and source cards take turns, library first, until one kind runs out;
 * - each kind keeps its own order, and positions are renumbered 1, 2, 3 …
 */
export function composeBatch({
  library,
  sources,
  size,
  newItemId,
}: ComposeBatchInput): PlannedCard[] {
  const libraryLimit = Math.max(librarySlots(size, sources.length > 0), size - sources.length);
  const libraryPicks = library.slice(0, libraryLimit);
  const cards: PlannedCard[] = [];
  let nextLibrary = 0;
  let nextSource = 0;
  while (
    cards.length < size &&
    (nextLibrary < libraryPicks.length || nextSource < sources.length)
  ) {
    const position = cards.length + 1;
    const takeLibrary =
      nextLibrary < libraryPicks.length && (nextSource >= sources.length || position % 2 === 1);
    if (takeLibrary) {
      const candidate = libraryPicks[nextLibrary];
      nextLibrary += 1;
      if (candidate === undefined) continue;
      cards.push({
        origin: 'library',
        position,
        itemId: newItemId(),
        candidate,
        reason: libraryReason(candidate),
      });
    } else {
      const card = sources[nextSource];
      nextSource += 1;
      if (card === undefined) continue;
      cards.push({ origin: 'source', card: { ...card, position } });
    }
  }
  return cards;
}
