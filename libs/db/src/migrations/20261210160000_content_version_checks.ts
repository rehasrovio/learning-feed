import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

/**
 * LF-40: the automated checks' report for a content version, shown to the editor. One
 * row per version, replaced when the version is checked again (an editor's edit). The
 * report is the `contentCheckReportSchema` JSON from libs/shared; `outcome` is copied out
 * so the review queue can filter on it.
 *
 * Deletion: goes with its version, which is never deleted once published.
 */
const UP_STATEMENTS = [
  `CREATE TABLE content_version_checks (
    content_version_id uuid PRIMARY KEY REFERENCES content_versions (id),
    checks_version text NOT NULL,
    outcome text NOT NULL,
    report jsonb NOT NULL,
    checked_at timestamptz NOT NULL,
    CONSTRAINT content_version_checks_outcome_known CHECK (outcome IN ('passed', 'blocked')),
    CONSTRAINT content_version_checks_version_length
      CHECK (char_length(checks_version) BETWEEN 1 AND 40)
  )`,
];

const DOWN_STATEMENTS = ['DROP TABLE content_version_checks'];

async function runInOrder(db: Kysely<unknown>, statements: readonly string[]): Promise<void> {
  for (const statement of statements) {
    await sql.raw(statement).execute(db);
  }
}

export const contentVersionChecks: Migration = {
  up: (db) => runInOrder(db, UP_STATEMENTS),
  down: (db) => runInOrder(db, DOWN_STATEMENTS),
};
