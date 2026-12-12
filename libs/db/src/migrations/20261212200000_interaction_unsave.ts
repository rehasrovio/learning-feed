import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

/**
 * LF-19: removing an item from the Library records `unsave`, so `interactions.type`
 * accepts it.
 *
 * Expand only: the running code never writes `unsave`, so it keeps working while this
 * deploys. Down puts the LF-46 rule back as `NOT VALID`, which keeps any `unsave` rows
 * instead of deleting them, while still refusing new ones.
 */
const UP_STATEMENTS = [
  'ALTER TABLE interactions DROP CONSTRAINT interactions_type_known',
  `ALTER TABLE interactions ADD CONSTRAINT interactions_type_known
    CHECK (type IN ('save', 'skip', 'open', 'more_like_this', 'done', 'unsave'))`,
];

const DOWN_STATEMENTS = [
  'ALTER TABLE interactions DROP CONSTRAINT interactions_type_known',
  `ALTER TABLE interactions ADD CONSTRAINT interactions_type_known
    CHECK (type IN ('save', 'skip', 'open', 'more_like_this', 'done')) NOT VALID`,
];

async function run(db: Kysely<unknown>, statements: readonly string[]): Promise<void> {
  for (const statement of statements) {
    await sql.raw(statement).execute(db);
  }
}

export const interactionUnsave: Migration = {
  up: (db) => run(db, UP_STATEMENTS),
  down: (db) => run(db, DOWN_STATEMENTS),
};
