import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

/**
 * LF-45: library content reaches a user's batch (decision 0004), and users follow subjects.
 *
 * `items` gains a second shape. A row from a followed source (`origin = 'source'`, every
 * existing row) is unchanged. A row for library content (`origin = 'library'`) is a user's
 * copy of a published card or lesson, created when the batch build first serves it: it
 * points at the content item and the version served, and has no source, link, dedupe keys
 * or raw payload. `items_origin_shape` enforces exactly one of the two shapes, and
 * `items_user_content_item_unique` means a user is never served the same content twice.
 *
 * `user_subjects`: the subjects a user follows; the batch build draws library content
 * from them.
 *
 * Expand only: the new columns are nullable or default to today's values, and the running
 * code always writes complete source rows, so it keeps working while this deploys.
 * Down deletes library rows (and, by cascade, their batch cards and actions), since the
 * source shape's columns cannot be required again while they exist.
 */
const UP_STATEMENTS = [
  `ALTER TABLE items ADD COLUMN origin text NOT NULL DEFAULT 'source'`,
  `ALTER TABLE items ADD COLUMN content_item_id uuid`,
  `ALTER TABLE items ADD COLUMN content_version_id uuid`,
  `ALTER TABLE items ALTER COLUMN source_id DROP NOT NULL`,
  `ALTER TABLE items ALTER COLUMN dedupe_key DROP NOT NULL`,
  `ALTER TABLE items ALTER COLUMN canonical_url DROP NOT NULL`,
  `ALTER TABLE items ALTER COLUMN content_hash DROP NOT NULL`,
  `ALTER TABLE items ALTER COLUMN kind DROP NOT NULL`,
  `ALTER TABLE items ALTER COLUMN url DROP NOT NULL`,
  `ALTER TABLE items ALTER COLUMN raw_payload_format DROP NOT NULL`,
  `ALTER TABLE items ALTER COLUMN raw_payload_body DROP NOT NULL`,
  `ALTER TABLE items ADD CONSTRAINT items_origin_known CHECK (origin IN ('source', 'library'))`,
  `ALTER TABLE items ADD CONSTRAINT items_origin_shape CHECK (
    (origin = 'source'
      AND source_id IS NOT NULL AND dedupe_key IS NOT NULL AND canonical_url IS NOT NULL
      AND content_hash IS NOT NULL AND kind IS NOT NULL AND url IS NOT NULL
      AND raw_payload_format IS NOT NULL AND raw_payload_body IS NOT NULL
      AND content_item_id IS NULL AND content_version_id IS NULL)
    OR
    (origin = 'library'
      AND content_item_id IS NOT NULL AND content_version_id IS NOT NULL
      AND source_id IS NULL AND dedupe_key IS NULL AND canonical_url IS NULL
      AND content_hash IS NULL AND kind IS NULL AND url IS NULL
      AND raw_payload_format IS NULL AND raw_payload_body IS NULL)
  )`,
  // A served version must belong to the served content item.
  `ALTER TABLE content_versions
    ADD CONSTRAINT content_versions_id_item_unique UNIQUE (id, content_item_id)`,
  `ALTER TABLE items ADD CONSTRAINT items_content_item_fk
    FOREIGN KEY (content_item_id) REFERENCES content_items (id)`,
  `ALTER TABLE items ADD CONSTRAINT items_content_version_fk
    FOREIGN KEY (content_version_id, content_item_id)
    REFERENCES content_versions (id, content_item_id)`,
  `ALTER TABLE items ADD CONSTRAINT items_user_content_item_unique
    UNIQUE (user_id, content_item_id)`,
  // Per-content metrics join across users on the content item.
  `CREATE INDEX items_content_item_idx ON items (content_item_id)`,

  `CREATE TABLE user_subjects (
    user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    subject text NOT NULL REFERENCES subjects (slug),
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT user_subjects_pkey PRIMARY KEY (user_id, subject)
  )`,
];

const DOWN_STATEMENTS = [
  'DROP TABLE user_subjects',
  `DELETE FROM items WHERE origin = 'library'`,
  'DROP INDEX items_content_item_idx',
  'ALTER TABLE items DROP CONSTRAINT items_user_content_item_unique',
  'ALTER TABLE items DROP CONSTRAINT items_content_version_fk',
  'ALTER TABLE items DROP CONSTRAINT items_content_item_fk',
  'ALTER TABLE content_versions DROP CONSTRAINT content_versions_id_item_unique',
  'ALTER TABLE items DROP CONSTRAINT items_origin_shape',
  'ALTER TABLE items DROP CONSTRAINT items_origin_known',
  'ALTER TABLE items ALTER COLUMN raw_payload_body SET NOT NULL',
  'ALTER TABLE items ALTER COLUMN raw_payload_format SET NOT NULL',
  'ALTER TABLE items ALTER COLUMN url SET NOT NULL',
  'ALTER TABLE items ALTER COLUMN kind SET NOT NULL',
  'ALTER TABLE items ALTER COLUMN content_hash SET NOT NULL',
  'ALTER TABLE items ALTER COLUMN canonical_url SET NOT NULL',
  'ALTER TABLE items ALTER COLUMN dedupe_key SET NOT NULL',
  'ALTER TABLE items ALTER COLUMN source_id SET NOT NULL',
  'ALTER TABLE items DROP COLUMN content_version_id',
  'ALTER TABLE items DROP COLUMN content_item_id',
  'ALTER TABLE items DROP COLUMN origin',
];

async function runInOrder(db: Kysely<unknown>, statements: readonly string[]): Promise<void> {
  for (const statement of statements) {
    await sql.raw(statement).execute(db);
  }
}

export const libraryItemsAndFollowedSubjects: Migration = {
  up: (db) => runInOrder(db, UP_STATEMENTS),
  down: (db) => runInOrder(db, DOWN_STATEMENTS),
};
