import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

/**
 * LF-73: answering a revisit's quick check on Today records `answer`, so
 * `interactions.type` accepts it.
 *
 * Expand only: the running code never writes `answer`, so it keeps working while this
 * deploys. Down puts the LF-19 rule back as `NOT VALID`, which keeps any `answer` rows
 * instead of deleting them, while still refusing new ones.
 */
const UP_STATEMENTS = [
  'ALTER TABLE interactions DROP CONSTRAINT interactions_type_known',
  `ALTER TABLE interactions ADD CONSTRAINT interactions_type_known
    CHECK (type IN ('save', 'skip', 'open', 'more_like_this', 'done', 'unsave', 'answer'))`,
];

const DOWN_STATEMENTS = [
  'ALTER TABLE interactions DROP CONSTRAINT interactions_type_known',
  `ALTER TABLE interactions ADD CONSTRAINT interactions_type_known
    CHECK (type IN ('save', 'skip', 'open', 'more_like_this', 'done', 'unsave')) NOT VALID`,
];

async function run(db: Kysely<unknown>, statements: readonly string[]): Promise<void> {
  for (const statement of statements) {
    await sql.raw(statement).execute(db);
  }
}

export const interactionAnswer: Migration = {
  up: (db) => run(db, UP_STATEMENTS),
  down: (db) => run(db, DOWN_STATEMENTS),
};
