import type { Database } from '@learning-feed/db';
import type { Kysely } from 'kysely';
import type { Logger } from '../observability/logger.js';

/**
 * How long the API's per-minute request counters are kept (LF-61): one day. The rate
 * limit reads only the current minute; a day is kept to look into a recent burst.
 */
export const REQUEST_COUNTS_RETENTION_MS = 24 * 60 * 60 * 1000;

/**
 * Deletes request counters older than `REQUEST_COUNTS_RETENTION_MS`. Run by `build-batch`
 * every hour, so the table stays at about a day of rows. Idempotent.
 */
export async function deleteOldRequestCounts(
  db: Kysely<Database>,
  logger: Logger,
  now: Date,
): Promise<number> {
  const result = await db
    .deleteFrom('request_counts')
    .where('window_start', '<', new Date(now.getTime() - REQUEST_COUNTS_RETENTION_MS))
    .executeTakeFirst();
  const deleted = Number(result.numDeletedRows);
  logger.log('info', 'request_counts.cleaned', { deleted });
  return deleted;
}
