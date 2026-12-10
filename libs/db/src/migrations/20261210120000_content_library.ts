import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

/**
 * LF-36: the shared content library (decisions 0003 and 0004).
 *
 * These tables have no `user_id`: content is written once and read by every user. They
 * are the one exception to the per-user rule; readers only ever see published versions,
 * and drafts are reachable only by editors.
 *
 * - `subjects`: the starting subjects, seeded here to match `SUBJECTS` in libs/shared.
 * - `concepts`: one idea within a subject, unique per subject by name (case-insensitive).
 * - `content_items`: a card or lesson with a stable id; `published_version` points at the
 *   version readers are served.
 * - `content_versions`: the text. A draft has `version` and `published_at` null; at most
 *   one draft per item. Once published (`version` set) a row can never be updated or
 *   deleted: a trigger refuses it, so corrections become the next version.
 * - `content_sources` / `content_version_sources`: the references a version was grounded
 *   in, with the extracted text the checks look quotes up in.
 * - `content_relationships`: related or prerequisite links between items.
 * - `content_reviews`: every editorial decision on a version.
 * - `generation_runs`: each AI generation attempt, unique per item, prompt version and
 *   input hash so a retried run is recognised rather than repeated.
 *
 * Deletion: library content is archived, never deleted, so the foreign keys restrict.
 * A review keeps its record when its editor's account is deleted (`editor_user_id` is
 * set to null).
 *
 * Limits mirror libs/shared `content.ts` as it stood when this was written. Each
 * statement runs separately: PGlite (tests) accepts one statement per query.
 */
const UP_STATEMENTS = [
  `CREATE TABLE subjects (
    slug text PRIMARY KEY,
    name text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT subjects_slug_format CHECK (slug ~ '^[a-z]+(-[a-z]+)*$' AND char_length(slug) <= 40),
    CONSTRAINT subjects_name_length CHECK (char_length(name) BETWEEN 1 AND 60)
  )`,
  `INSERT INTO subjects (slug, name) VALUES
    ('technology', 'Technology'),
    ('psychology', 'Psychology'),
    ('science', 'Science'),
    ('business-economics', 'Business and Economics')`,

  `CREATE TABLE concepts (
    id uuid PRIMARY KEY,
    subject text NOT NULL REFERENCES subjects (slug),
    subtopic text,
    name text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT concepts_name_length CHECK (char_length(name) BETWEEN 1 AND 120),
    CONSTRAINT concepts_subtopic_length CHECK (char_length(subtopic) BETWEEN 1 AND 60)
  )`,
  `CREATE UNIQUE INDEX concepts_subject_name_unique ON concepts (subject, lower(name))`,

  `CREATE TABLE content_items (
    id uuid PRIMARY KEY,
    type text NOT NULL,
    concept_id uuid NOT NULL REFERENCES concepts (id),
    difficulty text NOT NULL,
    status text NOT NULL DEFAULT 'draft',
    published_version integer,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT content_items_type_known CHECK (type IN ('card', 'lesson')),
    CONSTRAINT content_items_difficulty_known
      CHECK (difficulty IN ('beginner', 'intermediate', 'advanced')),
    CONSTRAINT content_items_status_known
      CHECK (status IN ('draft', 'in_review', 'published', 'archived')),
    CONSTRAINT content_items_published_has_version
      CHECK (status <> 'published' OR published_version IS NOT NULL),
    CONSTRAINT content_items_published_version_positive CHECK (published_version >= 1)
  )`,
  `CREATE INDEX content_items_concept_idx ON content_items (concept_id)`,
  `CREATE INDEX content_items_status_updated_idx ON content_items (status, updated_at DESC)`,

  `CREATE TABLE content_versions (
    id uuid PRIMARY KEY,
    content_item_id uuid NOT NULL REFERENCES content_items (id),
    version integer,
    document jsonb NOT NULL,
    claims jsonb NOT NULL DEFAULT '[]'::jsonb,
    read_time_minutes smallint NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    published_at timestamptz,
    CONSTRAINT content_versions_item_version_unique UNIQUE (content_item_id, version),
    CONSTRAINT content_versions_version_positive CHECK (version >= 1),
    CONSTRAINT content_versions_published_together
      CHECK ((version IS NULL) = (published_at IS NULL)),
    CONSTRAINT content_versions_document_object CHECK (jsonb_typeof(document) = 'object'),
    CONSTRAINT content_versions_claims_array CHECK (jsonb_typeof(claims) = 'array'),
    CONSTRAINT content_versions_read_time_range CHECK (read_time_minutes BETWEEN 1 AND 60)
  )`,
  `CREATE UNIQUE INDEX content_versions_one_draft_per_item
    ON content_versions (content_item_id) WHERE version IS NULL`,
  `ALTER TABLE content_items ADD CONSTRAINT content_items_published_version_fk
    FOREIGN KEY (id, published_version) REFERENCES content_versions (content_item_id, version)`,

  `CREATE FUNCTION content_versions_published_immutable() RETURNS trigger
    LANGUAGE plpgsql AS $$
    BEGIN
      IF OLD.version IS NOT NULL THEN
        RAISE EXCEPTION 'content version % is published and cannot change', OLD.id
          USING ERRCODE = 'integrity_constraint_violation';
      END IF;
      RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
    END
  $$`,
  `CREATE TRIGGER content_versions_published_immutable
    BEFORE UPDATE OR DELETE ON content_versions
    FOR EACH ROW EXECUTE FUNCTION content_versions_published_immutable()`,

  `CREATE TABLE content_sources (
    id uuid PRIMARY KEY,
    url text NOT NULL,
    title text NOT NULL,
    publisher text,
    retrieved_at timestamptz NOT NULL,
    extracted_text text NOT NULL,
    text_sha256 text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT content_sources_url_unique UNIQUE (url),
    CONSTRAINT content_sources_url_length CHECK (char_length(url) BETWEEN 1 AND 2048),
    CONSTRAINT content_sources_title_length CHECK (char_length(title) BETWEEN 1 AND 300),
    CONSTRAINT content_sources_publisher_length CHECK (char_length(publisher) BETWEEN 1 AND 120),
    CONSTRAINT content_sources_text_length
      CHECK (char_length(extracted_text) BETWEEN 1 AND 1000000),
    CONSTRAINT content_sources_text_sha256 CHECK (text_sha256 ~ '^[0-9a-f]{64}$')
  )`,

  `CREATE TABLE content_version_sources (
    content_version_id uuid NOT NULL REFERENCES content_versions (id),
    content_source_id uuid NOT NULL REFERENCES content_sources (id),
    CONSTRAINT content_version_sources_pkey PRIMARY KEY (content_version_id, content_source_id)
  )`,
  `CREATE INDEX content_version_sources_source_idx ON content_version_sources (content_source_id)`,

  `CREATE TABLE content_relationships (
    from_id uuid NOT NULL REFERENCES content_items (id),
    to_id uuid NOT NULL REFERENCES content_items (id),
    kind text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT content_relationships_pkey PRIMARY KEY (from_id, to_id),
    CONSTRAINT content_relationships_not_self CHECK (from_id <> to_id),
    CONSTRAINT content_relationships_kind_known CHECK (kind IN ('related', 'prerequisite'))
  )`,
  `CREATE INDEX content_relationships_to_idx ON content_relationships (to_id)`,

  `CREATE TABLE content_reviews (
    id uuid PRIMARY KEY,
    content_version_id uuid NOT NULL REFERENCES content_versions (id),
    editor_user_id uuid REFERENCES users (id) ON DELETE SET NULL,
    decision text NOT NULL,
    note text,
    created_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT content_reviews_decision_known
      CHECK (decision IN ('approved', 'rejected', 'regenerate')),
    CONSTRAINT content_reviews_note_length CHECK (char_length(note) BETWEEN 1 AND 2000),
    CONSTRAINT content_reviews_rejection_has_note
      CHECK (decision = 'approved' OR note IS NOT NULL)
  )`,
  `CREATE INDEX content_reviews_version_idx ON content_reviews (content_version_id, created_at)`,
  `CREATE INDEX content_reviews_editor_idx ON content_reviews (editor_user_id)`,

  `CREATE TABLE generation_runs (
    id uuid PRIMARY KEY,
    content_item_id uuid NOT NULL REFERENCES content_items (id),
    model text NOT NULL,
    prompt_version text NOT NULL,
    input_sha256 text NOT NULL,
    status text NOT NULL,
    content_version_id uuid REFERENCES content_versions (id),
    failure_reason text,
    started_at timestamptz NOT NULL,
    finished_at timestamptz,
    CONSTRAINT generation_runs_input_unique
      UNIQUE (content_item_id, prompt_version, input_sha256),
    CONSTRAINT generation_runs_model_length CHECK (char_length(model) BETWEEN 1 AND 100),
    CONSTRAINT generation_runs_prompt_version_length
      CHECK (char_length(prompt_version) BETWEEN 1 AND 40),
    CONSTRAINT generation_runs_input_sha256 CHECK (input_sha256 ~ '^[0-9a-f]{64}$'),
    CONSTRAINT generation_runs_status_known
      CHECK (status IN ('running', 'succeeded', 'failed', 'quarantined')),
    CONSTRAINT generation_runs_succeeded_has_version
      CHECK (status <> 'succeeded' OR content_version_id IS NOT NULL),
    CONSTRAINT generation_runs_failure_reason_length
      CHECK (char_length(failure_reason) BETWEEN 1 AND 500)
  )`,
  `CREATE INDEX generation_runs_version_idx ON generation_runs (content_version_id)`,
];

const DOWN_STATEMENTS = [
  'DROP TABLE generation_runs',
  'DROP TABLE content_reviews',
  'DROP TABLE content_relationships',
  'DROP TABLE content_version_sources',
  'DROP TABLE content_sources',
  'ALTER TABLE content_items DROP CONSTRAINT content_items_published_version_fk',
  'DROP TRIGGER content_versions_published_immutable ON content_versions',
  'DROP FUNCTION content_versions_published_immutable()',
  'DROP TABLE content_versions',
  'DROP TABLE content_items',
  'DROP TABLE concepts',
  'DROP TABLE subjects',
];

async function runInOrder(db: Kysely<unknown>, statements: readonly string[]): Promise<void> {
  for (const statement of statements) {
    await sql.raw(statement).execute(db);
  }
}

export const contentLibrary: Migration = {
  up: (db) => runInOrder(db, UP_STATEMENTS),
  down: (db) => runInOrder(db, DOWN_STATEMENTS),
};
