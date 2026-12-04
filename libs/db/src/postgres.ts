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
/** Cancel any single statement that runs longer than this. */
const STATEMENT_TIMEOUT_MS = 30_000;

/** The driver's own parsers, except that `date` stays `YYYY-MM-DD` text (`keepDateText`). */
export function dateAwareTypes(): pg.TypeOverrides {
  const types = new pg.TypeOverrides();
  types.setTypeParser(POSTGRES_DATE_TYPE_ID, keepDateText);
  return types;
}

/**
 * Opens a Kysely instance on a Postgres server (Neon). `databaseUrl` is a
 * `postgres://` connection string; Neon's includes `sslmode=require`, so traffic is
 * encrypted. Call `destroy()` when done to close the pool.
 */
export function createPostgresDatabase(databaseUrl: string): Kysely<Database> {
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: POOL_MAX_CONNECTIONS,
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
    statement_timeout: STATEMENT_TIMEOUT_MS,
    types: dateAwareTypes(),
  });
  return new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
}
