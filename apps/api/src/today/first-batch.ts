import { buildUserBatch, findBatchUser, hasAnyBatch } from '@learning-feed/batches';
import type { Database } from '@learning-feed/db';
import type { LocalDate } from '@learning-feed/shared';
import type { Kysely } from 'kysely';
import type { Logger } from '../observability/logger.js';

/** Builds a new user's very first batch on demand (LF-63). */
export interface FirstBatchBuilder {
  /**
   * Builds the user's batch for `batchDate` if they never had one, with the same code the
   * hourly job uses. Does nothing for a user who already had a batch on any day (the
   * job's schedule applies to them) or a blocked one. Idempotent.
   */
  buildIfFirst(userId: string, batchDate: LocalDate): Promise<void>;
}

export function createFirstBatchBuilder(
  db: Kysely<Database>,
  logger: Logger,
  now: () => Date,
): FirstBatchBuilder {
  return {
    async buildIfFirst(userId, batchDate) {
      const user = await findBatchUser(db, userId);
      if (user === undefined || (await hasAnyBatch(db, userId))) return;
      const outcome = await buildUserBatch(db, logger, { user, batchDate, now: now() });
      logger.log('info', 'batch.first_build', { userId, batchDate, outcome });
    },
  };
}
