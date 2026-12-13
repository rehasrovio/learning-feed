import type { LibraryCandidate } from '@learning-feed/ranking';
import { SUBJECTS, type CardReason } from '@learning-feed/shared';
import type { PlannedBatchCard, UnreadPool } from './batch-store.js';

/**
 * Turns the day's library picks, and some of the user's Unread when it has piled up, into
 * batch cards (LF-45, library only since LF-54, Unread since LF-72). Pure; the build loads
 * the picks and stores the result.
 */

/**
 * Unread past this many cards is more than a reader catches up on alone, so the next
 * batch draws on it (LF-72). Set with Rehas on 2026-12-13 as a starting point: three days
 * of the default pace left unfinished.
 */
export const UNREAD_BACKLOG_LIMIT = 15;

/** "Why it's here" on a card served again from Unread. */
export const WAITING_REASON: CardReason = { code: 'key_concept', label: 'Waiting in your Library' };

/** "Why it's here" on a revisit (LF-73): a short look back at something finished. */
export const REVISIT_REASON: CardReason = { code: 'key_concept', label: 'A quick look back' };

/** Places in a batch of `size` that go to revisits: up to a third, rounded down (LF-73). */
export function revisitPlaces(size: number, due: number): number {
  return Math.min(Math.floor(size / 3), due);
}

/** "Why it's here" on a library card: the followed subject it came from. */
export function libraryReason(candidate: LibraryCandidate): CardReason {
  const subject = SUBJECTS.find((entry) => entry.slug === candidate.subject);
  return { code: 'key_concept', label: `New in ${subject?.name ?? candidate.subject}` };
}

/**
 * Places in a batch of `size` that go to Unread: none until Unread passes
 * `UNREAD_BACKLOG_LIMIT`, then half, rounded down, so new ideas always keep at least half.
 */
export function unreadPlaces(size: number, unreadTotal: number): number {
  return unreadTotal > UNREAD_BACKLOG_LIMIT ? Math.floor(size / 2) : 0;
}

export interface ComposeBatchInput {
  /** Library picks in reading order (`selectLibraryCards`). */
  readonly library: readonly LibraryCandidate[];
  /** The user's Unread, longest waiting first. */
  readonly unread: UnreadPool;
  /** Cards due for a revisit, longest ago first (`loadRevisitPool`). */
  readonly revisits?: readonly string[];
  /** How many ideas the batch holds (the user's pace). */
  readonly size: number;
  /** Makes the id of each new card's `items` row. */
  readonly newItemId: () => string;
}

/**
 * The batch in card order, at positions 1, 2, 3 …: new picks, then cards from Unread, then
 * revisits. Revisits take `revisitPlaces` (LF-73). Below the Unread limit the rest is new
 * picks only. Past it, Unread gets `unreadPlaces` of the rest, and also any place new
 * picks cannot fill, since a reader that far behind is better served by what is waiting
 * than by a short batch.
 */
export function composeBatch({
  library,
  unread,
  revisits = [],
  size,
  newItemId,
}: ComposeBatchInput): PlannedBatchCard[] {
  const looking = revisits.slice(0, revisitPlaces(size, revisits.length));
  const rest = size - looking.length;
  const backlog = unread.total > UNREAD_BACKLOG_LIMIT;
  const fresh = library.slice(0, rest - unreadPlaces(rest, unread.total));
  const waiting = backlog ? unread.itemIds.slice(0, rest - fresh.length) : [];
  return [
    ...fresh.map((candidate) => ({
      source: 'new' as const,
      itemId: newItemId(),
      candidate,
      reason: libraryReason(candidate),
    })),
    ...waiting.map((itemId) => ({ source: 'unread' as const, itemId, reason: WAITING_REASON })),
    ...looking.map((itemId) => ({ source: 'revisit' as const, itemId, reason: REVISIT_REASON })),
  ].map((card, index) => ({ ...card, position: index + 1 }));
}
