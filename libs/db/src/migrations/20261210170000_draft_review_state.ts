import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

/**
 * LF-41: where a draft stands in the editor's review, kept on the draft itself because an
 * item can be published (served to readers) while a new draft of it is under review.
 *
 * - `review_state`: `awaiting_review`, `rejected` or `regeneration_requested` on a draft;
 *   always null on a published version (set to null as the draft is published).
 * - `regeneration_note`: the editor's note for the next draft, present exactly while a
 *   regeneration is requested; the generation job adds it to the prompt.
 *
 * Existing drafts are awaiting review. Published versions are not touched: the
 * immutability trigger only refuses updates to rows that already have a version.
 */
const UP_STATEMENTS = [
  `ALTER TABLE content_versions ADD COLUMN review_state text`,
  `ALTER TABLE content_versions ADD COLUMN regeneration_note text`,
  `UPDATE content_versions SET review_state = 'awaiting_review' WHERE version IS NULL`,
  `ALTER TABLE content_versions ALTER COLUMN review_state SET DEFAULT 'awaiting_review'`,
  `ALTER TABLE content_versions ADD CONSTRAINT content_versions_review_state_known
    CHECK (review_state IN ('awaiting_review', 'rejected', 'regeneration_requested'))`,
  `ALTER TABLE content_versions ADD CONSTRAINT content_versions_draft_has_review_state
    CHECK ((version IS NULL) = (review_state IS NOT NULL))`,
  `ALTER TABLE content_versions ADD CONSTRAINT content_versions_regeneration_note
    CHECK ((review_state = 'regeneration_requested') = (regeneration_note IS NOT NULL)
      AND char_length(regeneration_note) BETWEEN 1 AND 2000)`,
];

const DOWN_STATEMENTS = [
  'ALTER TABLE content_versions DROP COLUMN regeneration_note',
  'ALTER TABLE content_versions DROP COLUMN review_state',
];

async function runInOrder(db: Kysely<unknown>, statements: readonly string[]): Promise<void> {
  for (const statement of statements) {
    await sql.raw(statement).execute(db);
  }
}

export const draftReviewState: Migration = {
  up: (db) => runInOrder(db, UP_STATEMENTS),
  down: (db) => runInOrder(db, DOWN_STATEMENTS),
};
