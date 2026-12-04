import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

/**
 * LF-4: the summary and topic tags of an item, and the model answers that failed
 * validation.
 *
 * - `item_enrichments` holds one row per item at most (the item id is the primary key),
 *   so an item is enriched once however often the job runs. Written by the enrichment
 *   job, read by the batch build and the API; never computed on a read path.
 * - `enrichment_quarantine` keeps every model answer that failed validation, with a
 *   machine-readable reason and the answer as received (cut to 10,000 characters), so a
 *   bad model or prompt can be diagnosed. The item still gets an extractive summary.
 *
 * Limits mirror `enrichmentSchema` in libs/shared as it stood when this was written
 * (summary 600 characters, at most 8 tags, model name 100 characters). Each tag's own
 * format is checked by the application before insert.
 *
 * Deletion: both go with their item (and so with their user). Nothing deletes them
 * otherwise; quarantine rows are few (only failed answers) and kept for diagnosis.
 *
 * Each statement runs separately: PGlite (tests) accepts one statement per query.
 */
const UP_STATEMENTS = [
  `CREATE TABLE item_enrichments (
    item_id uuid PRIMARY KEY,
    user_id uuid NOT NULL,
    summary text NOT NULL,
    tags text[] NOT NULL DEFAULT '{}',
    method text NOT NULL,
    model text,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT item_enrichments_item_fk FOREIGN KEY (item_id, user_id)
      REFERENCES items (id, user_id) ON DELETE CASCADE,
    CONSTRAINT item_enrichments_summary_length CHECK (char_length(summary) BETWEEN 1 AND 600),
    CONSTRAINT item_enrichments_tags_count CHECK (cardinality(tags) <= 8),
    CONSTRAINT item_enrichments_method_known CHECK (method IN ('ai', 'extractive')),
    CONSTRAINT item_enrichments_ai_names_model CHECK ((method = 'ai') = (model IS NOT NULL)),
    CONSTRAINT item_enrichments_model_length CHECK (char_length(model) BETWEEN 1 AND 100)
  )`,
  `CREATE INDEX item_enrichments_user_created_idx ON item_enrichments (user_id, created_at DESC)`,

  `CREATE TABLE enrichment_quarantine (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL,
    item_id uuid NOT NULL,
    model text NOT NULL,
    reason text NOT NULL,
    detail text NOT NULL,
    raw_output text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT enrichment_quarantine_item_fk FOREIGN KEY (item_id, user_id)
      REFERENCES items (id, user_id) ON DELETE CASCADE,
    CONSTRAINT enrichment_quarantine_reason_known
      CHECK (reason IN ('empty_answer', 'not_json', 'schema_mismatch')),
    CONSTRAINT enrichment_quarantine_model_length CHECK (char_length(model) BETWEEN 1 AND 100),
    CONSTRAINT enrichment_quarantine_detail_length CHECK (char_length(detail) <= 1000),
    CONSTRAINT enrichment_quarantine_raw_output_length CHECK (char_length(raw_output) <= 10000)
  )`,
  `CREATE INDEX enrichment_quarantine_item_idx ON enrichment_quarantine (item_id, user_id)`,
];

const DOWN_STATEMENTS = ['DROP TABLE enrichment_quarantine', 'DROP TABLE item_enrichments'];

async function runInOrder(db: Kysely<unknown>, statements: readonly string[]): Promise<void> {
  for (const statement of statements) {
    await sql.raw(statement).execute(db);
  }
}

export const itemEnrichments: Migration = {
  up: (db) => runInOrder(db, UP_STATEMENTS),
  down: (db) => runInOrder(db, DOWN_STATEMENTS),
};
