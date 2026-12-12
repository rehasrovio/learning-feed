import { newId, type Database } from '@learning-feed/db';
import { selectBatch, selectLibraryCards } from '@learning-feed/ranking';
import type { Kysely } from 'kysely';
import type { Logger } from '../observability/logger.js';
import { batchDateToBuild } from './batch-schedule.js';
import {
  hasBatch,
  hasSources,
  listBatchUsers,
  loadBatchCandidates,
  loadFollowedSubjects,
  loadLibraryCandidates,
  saveBatch,
  type BatchUser,
} from './batch-store.js';
import { composeBatch } from './compose-batch.js';

export interface BatchBuildDependencies {
  readonly db: Kysely<Database>;
  readonly logger: Logger;
  /** The current time; tests pass a fixed clock. */
  readonly now?: () => Date;
  /** Aborted on shutdown: no further user is started. */
  readonly signal?: AbortSignal;
}

export interface BatchBuildSummary {
  /** Users whose next batch is not due yet (before their build time). */
  readonly notDue: number;
  /** Users who got a new batch in this run. */
  readonly built: number;
  /** Users whose due batch already existed (an earlier or overlapping run built it). */
  readonly alreadyBuilt: number;
  /** Users with no source and no followed subject: nothing to build from; Today shows onboarding. */
  readonly withoutSources: number;
  /** Users with sources or subjects but nothing new to show; the next run tries again. */
  readonly withoutCandidates: number;
  /** Users whose build failed (logged with the reason); the next run tries again. */
  readonly failed: number;
  /** True when shutdown stopped the run early. */
  readonly cancelled: boolean;
}

type UserOutcome = 'notDue' | 'built' | 'alreadyBuilt' | 'withoutSources' | 'withoutCandidates';

/** Builds one user's due batch if it does not exist yet. */
async function buildForUser(
  db: Kysely<Database>,
  logger: Logger,
  user: BatchUser,
  now: Date,
): Promise<UserOutcome> {
  const batchDate = batchDateToBuild(now, user);
  if (batchDate === null) return 'notDue';
  if (await hasBatch(db, user.id, batchDate)) return 'alreadyBuilt';
  const followsSources = await hasSources(db, user.id);
  const subjects = await loadFollowedSubjects(db, user.id);
  if (!followsSources && subjects.length === 0) return 'withoutSources';

  const { topics, candidates, unusable } = followsSources
    ? await loadBatchCandidates(db, user.id, now)
    : { topics: [], candidates: [], unusable: [] };
  const libraryPool = await loadLibraryCandidates(db, user.id, subjects);
  for (const row of [...unusable, ...libraryPool.unusable]) {
    logger.log('warn', 'batch.candidate_unusable', {
      userId: user.id,
      itemId: row.itemId,
      reason: row.reason,
    });
  }

  const library = selectLibraryCards({
    candidates: libraryPool.candidates,
    count: user.batchSize,
  });
  const sources = selectBatch({ candidates, topics, size: user.batchSize, now });
  const cards = composeBatch({ library, sources, size: user.batchSize, newItemId: () => newId() });
  if (cards.length === 0) {
    // An empty batch would be final for the day; leaving it unbuilt lets the next hourly
    // run use items that ingestion fetches in the meantime.
    logger.log('info', 'batch.no_candidates', { userId: user.id, batchDate });
    return 'withoutCandidates';
  }

  const stored = await saveBatch(db, {
    userId: user.id,
    batchDate,
    size: user.batchSize,
    generatedAt: now,
    cards,
  });
  if (!stored) return 'alreadyBuilt';

  logger.log('info', 'batch.built', {
    userId: user.id,
    batchDate,
    size: user.batchSize,
    cards: cards.length,
    libraryCards: cards.filter((card) => card.origin === 'library').length,
    candidates: candidates.length,
    libraryCandidates: libraryPool.candidates.length,
    sources: new Set(candidates.map(({ source }) => source.id)).size,
    enrichedCandidates: candidates.filter(({ tags }) => tags.length > 0).length,
  });
  return 'built';
}

/**
 * The daily build: for every user, makes sure the batch of their day exists once
 * it is due (`batchDateToBuild`: from an hour before their refresh time until that day
 * ends). Run every hour, it builds each user's batch in the hour before their refresh
 * time, and a missed run is caught up by the next one.
 *
 * Idempotent: a day that already has a batch is left exactly as it is, and the
 * database's one-batch-per-user-per-day rule decides between overlapping runs. One
 * user's failure is logged and never stops the others.
 */
export async function runBatchBuild({
  db,
  logger,
  now: clock = () => new Date(),
  signal,
}: BatchBuildDependencies): Promise<BatchBuildSummary> {
  const counts: Record<UserOutcome | 'failed', number> = {
    notDue: 0,
    built: 0,
    alreadyBuilt: 0,
    withoutSources: 0,
    withoutCandidates: 0,
    failed: 0,
  };
  let cancelled = false;
  let afterId: string | null = null;

  do {
    const page: Awaited<ReturnType<typeof listBatchUsers>> = await listBatchUsers(db, afterId);
    for (const user of page.users) {
      if (signal?.aborted === true) {
        cancelled = true;
        break;
      }
      try {
        counts[await buildForUser(db, logger, user, clock())] += 1;
      } catch (error) {
        counts.failed += 1;
        logger.log('error', 'batch.user_failed', {
          userId: user.id,
          error: error instanceof Error ? error.name : typeof error,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
    afterId = cancelled ? null : page.nextAfterId;
  } while (afterId !== null);

  const summary: BatchBuildSummary = { ...counts, cancelled };
  logger.log('info', 'batch.run_finished', { ...summary });
  return summary;
}
