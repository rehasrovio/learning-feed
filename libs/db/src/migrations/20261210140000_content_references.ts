import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

/**
 * LF-38: the reference URLs an editor gives for a backlog item, and how collecting each
 * one went. A content item with references but no draft yet is the concept backlog.
 *
 * - One row per item and URL, in the editor's order (`position` 1 to 5).
 * - `status`: `pending` until the collect-sources job reads it, then `collected` (linked
 *   to the stored `content_sources` row) or `failed` with a machine-readable reason.
 *   Failed references are retried up to a few times by the job.
 *
 * - One card and one lesson per concept at most (`content_items_concept_type_unique`), so
 *   the backlog cannot ask twice for the same thing.
 *
 * Deletion: references go with their item, which is archived rather than deleted.
 *
 * Each statement runs separately: PGlite (tests) accepts one statement per query.
 */
const UP_STATEMENTS = [
  `CREATE UNIQUE INDEX content_items_concept_type_unique ON content_items (concept_id, type)`,
  `CREATE TABLE content_references (
    content_item_id uuid NOT NULL REFERENCES content_items (id),
    url text NOT NULL,
    position smallint NOT NULL,
    status text NOT NULL DEFAULT 'pending',
    content_source_id uuid REFERENCES content_sources (id),
    failure_reason text,
    attempts smallint NOT NULL DEFAULT 0,
    last_attempt_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT content_references_pkey PRIMARY KEY (content_item_id, url),
    CONSTRAINT content_references_item_position_unique UNIQUE (content_item_id, position),
    CONSTRAINT content_references_url_length CHECK (char_length(url) BETWEEN 1 AND 2048),
    CONSTRAINT content_references_position_range CHECK (position BETWEEN 1 AND 5),
    CONSTRAINT content_references_status_known
      CHECK (status IN ('pending', 'collected', 'failed')),
    CONSTRAINT content_references_collected_has_source
      CHECK ((status = 'collected') = (content_source_id IS NOT NULL)),
    CONSTRAINT content_references_failed_has_reason
      CHECK ((status = 'failed') = (failure_reason IS NOT NULL)),
    CONSTRAINT content_references_failure_reason_known CHECK (failure_reason IN (
      'timeout', 'network', 'http_status', 'too_large', 'not_html', 'too_little_text',
      'cancelled', 'unexpected'
    )),
    CONSTRAINT content_references_attempts_range CHECK (attempts BETWEEN 0 AND 100)
  )`,
  `CREATE INDEX content_references_status_idx ON content_references (status, last_attempt_at)`,
  `CREATE INDEX content_references_source_idx ON content_references (content_source_id)`,
];

const DOWN_STATEMENTS = [
  'DROP TABLE content_references',
  'DROP INDEX content_items_concept_type_unique',
];

async function runInOrder(db: Kysely<unknown>, statements: readonly string[]): Promise<void> {
  for (const statement of statements) {
    await sql.raw(statement).execute(db);
  }
}

export const contentReferences: Migration = {
  up: (db) => runInOrder(db, UP_STATEMENTS),
  down: (db) => runInOrder(db, DOWN_STATEMENTS),
};
