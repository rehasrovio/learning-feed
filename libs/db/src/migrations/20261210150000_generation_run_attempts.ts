import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

/**
 * LF-39: how many times a generation run was tried. A run is unique per item, prompt
 * version and input, so a retry after a timeout or an invalid answer updates the same
 * row; the count bounds those retries. Existing rows were tried once.
 */
const UP_STATEMENTS = [
  `ALTER TABLE generation_runs ADD COLUMN attempts smallint NOT NULL DEFAULT 1`,
  `ALTER TABLE generation_runs ADD CONSTRAINT generation_runs_attempts_range
    CHECK (attempts BETWEEN 1 AND 100)`,
];

const DOWN_STATEMENTS = ['ALTER TABLE generation_runs DROP COLUMN attempts'];

async function runInOrder(db: Kysely<unknown>, statements: readonly string[]): Promise<void> {
  for (const statement of statements) {
    await sql.raw(statement).execute(db);
  }
}

export const generationRunAttempts: Migration = {
  up: (db) => runInOrder(db, UP_STATEMENTS),
  down: (db) => runInOrder(db, DOWN_STATEMENTS),
};
