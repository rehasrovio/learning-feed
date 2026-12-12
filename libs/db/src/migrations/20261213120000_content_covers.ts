import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

/**
 * LF-62: each library item's cover, the slow abstract art shown above its title on Today.
 *
 * A cover is presentation, not content: it states no facts, so it is kept beside the
 * versioned, checked documents rather than in them. That lets covers be added to content
 * already published, or replaced, without a new version. One cover per item; part of the
 * shared library, so no `user_id` (decision 0004). The JSON is validated against
 * `coverSchema` from `@learning-feed/shared` when written and when read.
 *
 * Down drops the table; the cards then draw their subject's cover.
 */
const UP_STATEMENTS = [
  `CREATE TABLE content_covers (
    content_item_id uuid PRIMARY KEY REFERENCES content_items (id) ON DELETE CASCADE,
    cover jsonb NOT NULL CHECK (jsonb_typeof(cover) = 'object'),
    writer text NOT NULL CHECK (length(writer) BETWEEN 1 AND 100),
    updated_at timestamptz NOT NULL DEFAULT now()
  )`,
];

const DOWN_STATEMENTS = ['DROP TABLE content_covers'];

async function run(db: Kysely<unknown>, statements: readonly string[]): Promise<void> {
  for (const statement of statements) {
    await sql.raw(statement).execute(db);
  }
}

export const contentCovers: Migration = {
  up: (db) => run(db, UP_STATEMENTS),
  down: (db) => run(db, DOWN_STATEMENTS),
};
