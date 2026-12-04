import type { Database } from '@learning-feed/db';
import type { DatabaseCheck, HealthResponse, ReadinessResponse } from '@learning-feed/shared';
import { Hono } from 'hono';
import { sql, type Kysely } from 'kysely';
import type { AppEnv } from '../http/app-env.js';
import type { Logger } from '../observability/logger.js';

/**
 * How long readiness waits for the database. Neon's free plan suspends the compute after
 * 5 idle minutes and wakes it on the next query in well under a second, so 3 seconds
 * covers a cold start; anything slower would also fail the app's own requests.
 */
export const READINESS_TIMEOUT_MS = 3_000;

const HTTP_SERVICE_UNAVAILABLE = 503;

/** Probes never answer from a cache: each must reflect this moment. */
const NO_STORE = { 'Cache-Control': 'no-store' } as const;

/** Resolves when the database answers a trivial query; rejects otherwise. */
export type DatabaseProbe = () => Promise<void>;

/** The production probe: `select 1` on the API's own connection pool. */
export function createDatabaseProbe(db: Kysely<Database>): DatabaseProbe {
  return async () => {
    await sql`select 1`.execute(db);
  };
}

/**
 * Runs the probe with a deadline. Never rejects: a probe that fails or that is still
 * running at the deadline is reported as such (a late failure is ignored, not left
 * unhandled). The query itself is not cancelled; the pool's 30-second statement timeout
 * bounds it.
 */
function checkDatabase(
  probe: DatabaseProbe,
  timeoutMs: number,
): Promise<{ readonly result: DatabaseCheck; readonly error?: unknown }> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      resolve({ result: 'timed_out' });
    }, timeoutMs);
    probe().then(
      () => {
        clearTimeout(timer);
        resolve({ result: 'ok' });
      },
      (error: unknown) => {
        clearTimeout(timer);
        resolve({ result: 'failed', error });
      },
    );
  });
}

export interface HealthRoutesDependencies {
  readonly probeDatabase: DatabaseProbe;
  readonly logger: Logger;
  readonly readinessTimeoutMs?: number;
}

/**
 * The two public probes (AGENTS.md §14).
 * - `GET /health`, liveness: the function runs. Never touches the database, so it stays
 *   free to call and does not wake Neon.
 * - `GET /ready`, readiness: the database answers within `READINESS_TIMEOUT_MS`. 200
 *   when ready, 503 when not, with only the check's outcome in the body; the reason is
 *   logged with the request id.
 */
export function healthRoutes({
  probeDatabase,
  logger,
  readinessTimeoutMs = READINESS_TIMEOUT_MS,
}: HealthRoutesDependencies): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();

  routes.get('/health', (context) => {
    const body: HealthResponse = { status: 'ok' };
    return context.json(body, 200, NO_STORE);
  });

  routes.get('/ready', async (context) => {
    const { result, error } = await checkDatabase(probeDatabase, readinessTimeoutMs);
    if (result === 'ok') {
      const body: ReadinessResponse = { status: 'ready', checks: { database: result } };
      return context.json(body, 200, NO_STORE);
    }
    logger.log('warn', 'readiness.not_ready', {
      requestId: context.var.requestId,
      database: result,
      ...(error instanceof Error ? { error: error.name, message: error.message } : {}),
    });
    const body: ReadinessResponse = { status: 'not_ready', checks: { database: result } };
    return context.json(body, HTTP_SERVICE_UNAVAILABLE, NO_STORE);
  });

  return routes;
}
