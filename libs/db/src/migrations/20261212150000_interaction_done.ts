import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

/**
 * LF-46: a reader finishing a card or lesson records `done`, so `interactions.type`
 * accepts it.
 *
 * Expand only: the running code never writes `done`, so it keeps working while this
 * deploys. Down puts the old rule back as `NOT VALID`, which keeps any `done` rows
 * instead of deleting them, while still refusing new ones.
 */
const UP_STATEMENTS = [
  'ALTER TABLE interactions DROP CONSTRAINT interactions_type_known',
  `ALTER TABLE interactions ADD CONSTRAINT interactions_type_known
    CHECK (type IN ('save', 'skip', 'open', 'more_like_this', 'done'))`,
];

const DOWN_STATEMENTS = [
  'ALTER TABLE interactions DROP CONSTRAINT interactions_type_known',
  `ALTER TABLE interactions ADD CONSTRAINT interactions_type_known
    CHECK (type IN ('save', 'skip', 'open', 'more_like_this')) NOT VALID`,
];

async function run(db: Kysely<unknown>, statements: readonly string[]): Promise<void> {
  for (const statement of statements) {
    await sql.raw(statement).execute(db);
  }
}

export const interactionDone: Migration = {
  up: (db) => run(db, UP_STATEMENTS),
  down: (db) => run(db, DOWN_STATEMENTS),
};
