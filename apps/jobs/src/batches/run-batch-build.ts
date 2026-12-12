import type { Database } from '@learning-feed/db';
import {
  batchDateToBuild,
  buildUserBatch,
  listBatchUsers,
  type BatchUser,
  type BuildOutcome,
} from '@learning-feed/batches';
import type { Kysely } from 'kysely';
import type { Logger } from '../observability/logger.js';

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
  /** Users who follow no subject: nothing to build from; Today points them to the subjects. */
  readonly withoutSubjects: number;
  /** Users with subjects but nothing new to show; the next run tries again. */
  readonly withoutCandidates: number;
  /** Users whose build failed (logged with the reason); the next run tries again. */
  readonly failed: number;
  /** True when shutdown stopped the run early. */
  readonly cancelled: boolean;
}

type UserOutcome = 'notDue' | BuildOutcome;

/** Builds one user's due batch if it does not exist yet (`buildUserBatch`). */
async function buildForUser(
  db: Kysely<Database>,
  logger: Logger,
  user: BatchUser,
  now: Date,
): Promise<UserOutcome> {
  const batchDate = batchDateToBuild(now, user);
  if (batchDate === null) return 'notDue';
  return buildUserBatch(db, logger, { user, batchDate, now });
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
    withoutSubjects: 0,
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
