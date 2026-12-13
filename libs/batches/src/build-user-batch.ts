import { newId, type Database } from '@learning-feed/db';
import { selectLibraryCards } from '@learning-feed/ranking';
import { batchSizeForPace, IDEAS_PER_PACE, type LocalDate } from '@learning-feed/shared';
import type { Kysely } from 'kysely';
import {
  hasBatch,
  loadFollowedSubjects,
  loadLibraryCandidates,
  loadRevisitPool,
  loadUnreadPool,
  saveBatch,
  type BatchUser,
} from './batch-store.js';
import { composeBatch } from './compose-batch.js';

/**
 * What the builders log. The API's and the jobs' loggers both have this shape, so either
 * is passed as it is.
 */
export interface BatchLogger {
  log(
    level: 'info' | 'warn',
    event: string,
    fields: Readonly<Record<string, string | number>>,
  ): void;
}

/** What building one user's batch for one day came to. */
export type BuildOutcome = 'built' | 'alreadyBuilt' | 'withoutSubjects' | 'withoutCandidates';

export interface BuildUserBatchInput {
  readonly user: BatchUser;
  readonly batchDate: LocalDate;
  /** Stored as the batch's `generated_at`. */
  readonly now: Date;
}

/**
 * Builds `user`'s batch for `batchDate` if it does not exist yet: library content on the
 * subjects they follow that they were never served, picked by `selectLibraryCards`, as
 * many as their pace allows (`IDEAS_PER_PACE`). When their Unread has piled up past
 * `UNREAD_BACKLOG_LIMIT`, part of the batch serves it again instead (LF-72), and up to a
 * third asks the quick check of cards finished a few days before (LF-73).
 *
 * Idempotent and safe alongside another builder: a day that has a batch is left as it
 * is, and the database's one-batch-per-user-per-day rule decides a race. No batch is
 * stored when there is nothing to show, so a later build can use content published
 * meanwhile.
 */
export async function buildUserBatch(
  db: Kysely<Database>,
  logger: BatchLogger,
  { user, batchDate, now }: BuildUserBatchInput,
): Promise<BuildOutcome> {
  if (await hasBatch(db, user.id, batchDate)) return 'alreadyBuilt';
  const subjects = await loadFollowedSubjects(db, user.id);
  if (subjects.length === 0) return 'withoutSubjects';

  const libraryPool = await loadLibraryCandidates(db, user.id, subjects);
  for (const row of libraryPool.unusable) {
    logger.log('warn', 'batch.candidate_unusable', {
      userId: user.id,
      itemId: row.itemId,
      reason: row.reason,
    });
  }

  const ideas = IDEAS_PER_PACE[user.paceMinutes];
  const library = selectLibraryCards({ candidates: libraryPool.candidates, count: ideas });
  const unread = await loadUnreadPool(db, user.id, batchDate);
  const revisits = await loadRevisitPool(db, user, batchDate);
  const cards = composeBatch({ library, unread, revisits, size: ideas, newItemId: () => newId() });
  if (cards.length === 0) {
    logger.log('info', 'batch.no_candidates', { userId: user.id, batchDate });
    return 'withoutCandidates';
  }

  const stored = await saveBatch(db, {
    userId: user.id,
    batchDate,
    // The batch's `size` stays the older cards-per-batch bound (10, 20 or 30), which every
    // client before LF-59 checks against; the pace's ideas always fit inside it.
    size: batchSizeForPace(user.paceMinutes),
    generatedAt: now,
    cards,
  });
  if (!stored) return 'alreadyBuilt';

  logger.log('info', 'batch.built', {
    userId: user.id,
    batchDate,
    paceMinutes: user.paceMinutes,
    ideas,
    cards: cards.length,
    fromUnread: cards.filter((card) => card.source === 'unread').length,
    unread: unread.total,
    revisits: cards.filter((card) => card.source === 'revisit').length,
    candidates: libraryPool.candidates.length,
    subjects: subjects.length,
  });
  return 'built';
}
