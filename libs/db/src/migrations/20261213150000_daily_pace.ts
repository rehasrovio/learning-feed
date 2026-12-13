import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

/**
 * LF-59: the daily batch is set by a pace in minutes (5, 10 or 15, about 3, 5 or 8 ideas)
 * instead of 10, 20 or 30 cards.
 *
 * - `users.pace_minutes` (expand only): defaults to 10, and every existing user is mapped
 *   from their batch size (10 → 5, 20 → 10, 30 → 15 minutes). The users table is small, so
 *   the mapping runs here rather than as a separate backfill.
 * - `users.batch_size` stays, still checked as 10, 20 or 30, and the code keeps it in step
 *   with the pace, so code from before this keeps reading a sensible size. Its default
 *   becomes 20, the size that stands for the new 10-minute default. A later contract step
 *   drops it.
 *
 * Down drops the pace and puts the batch size default back; sizes written since stay
 * valid, being in step with the pace that was dropped.
 */
const UP_STATEMENTS = [
  'ALTER TABLE users ADD COLUMN pace_minutes smallint NOT NULL DEFAULT 10',
  'ALTER TABLE users ADD CONSTRAINT users_pace_minutes_known CHECK (pace_minutes IN (5, 10, 15))',
  `UPDATE users SET pace_minutes = CASE batch_size WHEN 10 THEN 5 WHEN 20 THEN 10 ELSE 15 END`,
  'ALTER TABLE users ALTER COLUMN batch_size SET DEFAULT 20',
];

const DOWN_STATEMENTS = [
  'ALTER TABLE users ALTER COLUMN batch_size SET DEFAULT 10',
  'ALTER TABLE users DROP COLUMN pace_minutes',
];

async function run(db: Kysely<unknown>, statements: readonly string[]): Promise<void> {
  for (const statement of statements) {
    await sql.raw(statement).execute(db);
  }
}

export const dailyPace: Migration = {
  up: (db) => run(db, UP_STATEMENTS),
  down: (db) => run(db, DOWN_STATEMENTS),
};
