import type { Database } from '@learning-feed/db';
import type { MiddlewareHandler } from 'hono';
import { sql, type Kysely } from 'kysely';
import type { UserEnv } from '../http/app-env.js';
import { ApiError } from '../http/errors.js';
import type { Logger } from '../observability/logger.js';

/**
 * Requests one user may make to the data routes in one minute (LF-61). A day's reading
 * makes a few dozen, and a burst of syncs after a day offline stays far below this; a
 * script hammering the API does not.
 */
export const REQUESTS_PER_MINUTE = 120;

const MINUTE_MS = 60_000;

/** Counts the user's requests in the current minute and returns the new count. */
export interface RequestCounter {
  increment(userId: string, windowStart: Date): Promise<number>;
}

/**
 * Counters in Postgres: the API runs as serverless functions with no shared memory, so a
 * per-instance count would not hold. One upsert per request; old rows are deleted by
 * the batch job (`deleteOldRequestCounts`).
 */
export function createRequestCounter(db: Kysely<Database>): RequestCounter {
  return {
    async increment(userId, windowStart) {
      const { rows } = await sql<{ count: number }>`
        INSERT INTO request_counts (user_id, window_start, count)
        VALUES (${userId}, ${windowStart}, 1)
        ON CONFLICT (user_id, window_start)
        DO UPDATE SET count = request_counts.count + 1
        RETURNING count
      `.execute(db);
      const count = rows[0]?.count;
      if (count === undefined) throw new Error('The request count upsert returned no row');
      return count;
    },
  };
}

export interface RateLimitDependencies {
  readonly counter: RequestCounter;
  readonly logger: Logger;
  readonly now: () => Date;
  readonly limitPerMinute?: number;
}

/**
 * Refuses the caller's request with `429 rate_limited` and `Retry-After` once they have
 * made `limitPerMinute` requests in the current UTC minute. Mounted after `requireUser`,
 * so it counts per user, never across users.
 */
export function rateLimit({
  counter,
  logger,
  now,
  limitPerMinute = REQUESTS_PER_MINUTE,
}: RateLimitDependencies): MiddlewareHandler<UserEnv> {
  return async (context, next) => {
    const at = now().getTime();
    const windowStart = new Date(at - (at % MINUTE_MS));
    const count = await counter.increment(context.var.user.id, windowStart);
    if (count > limitPerMinute) {
      const retryAfterSeconds = Math.ceil((windowStart.getTime() + MINUTE_MS - at) / 1000);
      if (count === limitPerMinute + 1) {
        logger.log('warn', 'rate_limit.exceeded', {
          requestId: context.get('requestId'),
          userId: context.var.user.id,
        });
      }
      throw new ApiError(
        'rate_limited',
        'Too many requests. Try again in a minute.',
        undefined,
        Math.max(1, retryAfterSeconds),
      );
    }
    await next();
  };
}
