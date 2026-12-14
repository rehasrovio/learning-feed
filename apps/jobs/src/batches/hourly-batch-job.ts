import type { Database } from '@learning-feed/db';
import type { Kysely } from 'kysely';
import { deleteOldRequestCounts } from '../maintenance/request-counts.js';
import type { Logger } from '../observability/logger.js';
import { runBatchBuild, type BatchBuildSummary } from './run-batch-build.js';

export interface HourlyBatchJobDependencies {
  readonly db: Kysely<Database>;
  readonly logger: Logger;
  /** The current time; tests pass a fixed clock. */
  readonly now?: () => Date;
  /** Aborted on shutdown: no further user is started. */
  readonly signal?: AbortSignal;
}

export interface HourlyBatchJobResult {
  readonly summary: BatchBuildSummary;
  /**
   * False when a user's build failed or the run was cancelled. Those users get another
   * try on the next run, but the run is reported as failed so it is noticed.
   */
  readonly succeeded: boolean;
}

/**
 * The work behind every batch build trigger, whether the `build-batch` command (GitHub
 * Actions) or the scheduled Vercel Function (LF-76): build each user's due batch, then
 * clear the API's old rate-limit counters (LF-61). Idempotent, so triggers may overlap
 * or repeat.
 */
export async function runHourlyBatchJob({
  db,
  logger,
  now = () => new Date(),
  signal,
}: HourlyBatchJobDependencies): Promise<HourlyBatchJobResult> {
  const summary = await runBatchBuild({
    db,
    logger,
    now,
    ...(signal === undefined ? {} : { signal }),
  });
  await deleteOldRequestCounts(db, logger, now());
  return { summary, succeeded: !summary.cancelled && summary.failed === 0 };
}
