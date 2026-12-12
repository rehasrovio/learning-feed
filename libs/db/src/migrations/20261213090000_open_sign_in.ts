import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

/**
 * LF-61: sign-in opens to any Google account, so the API needs two things it did not:
 *
 * - `users.blocked_at`: when set, the account is refused on every request. Nullable, so
 *   the running code (which never reads it) keeps working while this deploys.
 * - `request_counts`: requests per user per minute, for the rate limit. One row per user
 *   and minute; the batch job deletes rows older than a day. Deleted with the user.
 *
 * Down drops both; the counters are disposable, and a block is lost only if one was set.
 */
const UP_STATEMENTS = [
  'ALTER TABLE users ADD COLUMN blocked_at timestamptz',
  `CREATE TABLE request_counts (
    user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    window_start timestamptz NOT NULL,
    count integer NOT NULL CHECK (count > 0),
    PRIMARY KEY (user_id, window_start)
  )`,
  'CREATE INDEX request_counts_window_start ON request_counts (window_start)',
];

const DOWN_STATEMENTS = ['DROP TABLE request_counts', 'ALTER TABLE users DROP COLUMN blocked_at'];

async function run(db: Kysely<unknown>, statements: readonly string[]): Promise<void> {
  for (const statement of statements) {
    await sql.raw(statement).execute(db);
  }
}

export const openSignIn: Migration = {
  up: (db) => run(db, UP_STATEMENTS),
  down: (db) => run(db, DOWN_STATEMENTS),
};
