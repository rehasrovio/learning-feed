import { Kysely, PostgresDialect } from 'kysely';
import pg from 'pg';
import { POSTGRES_DATE_TYPE_ID, keepDateText } from './date-type.js';
import type { Database } from './schema.js';

/**
 * Connections the jobs keep open. A scheduled job runs a few queries at a time, and
 * Neon's free plan limits connections, so a small pool is enough.
 */
const POOL_MAX_CONNECTIONS = 5;
/** Give up on connecting after this long instead of hanging the job (AGENTS.md §8). */
const CONNECTION_TIMEOUT_MS = 10_000;
/** Give up on any single statement that runs longer than this. */
const STATEMENT_TIMEOUT_MS = 30_000;

/** The driver's own parsers, except that `date` stays `YYYY-MM-DD` text (`keepDateText`). */
export function dateAwareTypes(): pg.TypeOverrides {
  const types = new pg.TypeOverrides();
  types.setTypeParser(POSTGRES_DATE_TYPE_ID, keepDateText);
  return types;
}

/**
 * Neon's pooled endpoints carry `-pooler` in the host name and run PgBouncer in transaction
 * mode, which refuses startup parameters it does not know, such as `statement_timeout`
 * (https://neon.com/docs/connect/connection-pooling).
 */
export function isPooledConnection(databaseUrl: string): boolean {
  return new URL(databaseUrl).hostname.split('.')[0]?.endsWith('-pooler') ?? false;
}

/**
 * Pool settings for `databaseUrl`. Every connection gets a client-side query timeout. Only a
 * direct connection also asks the server to cancel long statements (`statement_timeout`);
 * through the pooler that startup parameter would be refused and no query would run.
 */
export function poolConfigFor(databaseUrl: string): pg.PoolConfig {
  return {
    connectionString: databaseUrl,
    max: POOL_MAX_CONNECTIONS,
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
    query_timeout: STATEMENT_TIMEOUT_MS,
    ...(isPooledConnection(databaseUrl) ? {} : { statement_timeout: STATEMENT_TIMEOUT_MS }),
    types: dateAwareTypes(),
  };
}

/**
 * Opens a Kysely instance on a Postgres server (Neon). `databaseUrl` is a `postgres://`
 * connection string: the direct one for the jobs and migrations (GitHub Actions), the pooled
 * one (`-pooler`) for the API on Vercel. Neon's include `sslmode=require`, so traffic is
 * encrypted. Call `destroy()` when done to close the pool.
 */
export function createPostgresDatabase(databaseUrl: string): Kysely<Database> {
  const pool = new pg.Pool(poolConfigFor(databaseUrl));
  return new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
}
