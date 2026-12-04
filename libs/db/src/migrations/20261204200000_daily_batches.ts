import { sql, type Kysely } from 'kysely';
import type { Migration } from 'kysely/migration';

/**
 * LF-5: the fixed daily batch and what the user did with its cards.
 *
 * - `users` gains the three settings the daily build needs, each with a default so
 *   existing rows and the running API keep working (expand only): `batch_size` (10, 20 or
 *   30 cards), `refresh_minute_of_day` (when the new batch is due, in minutes after local
 *   midnight; default 420 = 07:00) and `time_zone` (an IANA name, default `UTC`; checked
 *   against the platform's time zone data by the application, since Postgres cannot do
 *   that in a check constraint).
 * - `daily_batches`: at most one batch per user per local day (`batch_date`), enforced by
 *   `daily_batches_user_date_unique`, so rebuilding a day can never add a second batch.
 * - `batch_items`: the cards of a batch in order (`position` 1–30), each backed by one of
 *   the user's items, with the reason it is there (code and footer line), the topic shown
 *   on its chip (`topic_id`; set to null if that topic is deleted) and its ranking score
 *   (kept for tuning). An item appears at most once per batch.
 * - `interactions`: save, skip, open and more-like-this actions. The client generates the
 *   id, which is the idempotency key, so the primary key is `(user_id, id)`: a retried
 *   offline sync is recognised, and one user's ids can never collide with another's. An
 *   action taken on a card references that card (`batch_id`, `item_id`), so it can only
 *   point at an item that really is in that batch. `occurred_at` is when the user acted
 *   (clamped by the API to no later than `received_at`, which the check enforces).
 *
 * Every child row references its parent through `(id, user_id)` or through a parent that
 * does, so nothing can point at another user's rows. Limits are literals mirroring
 * libs/shared as it stood when this was written (BATCH_SIZES, CARD_KINDS,
 * CARD_REASON_CODES, CARD_REASON_LABEL_MAX_CHARS, INTERACTION_TYPES).
 *
 * Deletion: everything here goes with its user. Batches, cards and actions are otherwise
 * kept (they are small: at most 30 cards a day). Cards and actions also go with their item
 * (`ON DELETE CASCADE`): items are only deleted with their user today, and Postgres checks
 * a plain (`NO ACTION`) reference to items before the user's cascade reaches the cards,
 * which would make deleting a user fail.
 *
 * Each statement runs separately: PGlite (tests) accepts one statement per query.
 */
const UP_STATEMENTS = [
  `ALTER TABLE users ADD COLUMN batch_size smallint NOT NULL DEFAULT 10`,
  `ALTER TABLE users ADD CONSTRAINT users_batch_size_known CHECK (batch_size IN (10, 20, 30))`,
  `ALTER TABLE users ADD COLUMN refresh_minute_of_day smallint NOT NULL DEFAULT 420`,
  `ALTER TABLE users ADD CONSTRAINT users_refresh_minute_range
    CHECK (refresh_minute_of_day BETWEEN 0 AND 1439)`,
  `ALTER TABLE users ADD COLUMN time_zone text NOT NULL DEFAULT 'UTC'`,
  `ALTER TABLE users ADD CONSTRAINT users_time_zone_length
    CHECK (char_length(time_zone) BETWEEN 1 AND 64)`,

  `CREATE TABLE daily_batches (
    id uuid PRIMARY KEY,
    user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    batch_date date NOT NULL,
    size smallint NOT NULL,
    generated_at timestamptz NOT NULL,
    CONSTRAINT daily_batches_id_user_unique UNIQUE (id, user_id),
    CONSTRAINT daily_batches_user_date_unique UNIQUE (user_id, batch_date),
    CONSTRAINT daily_batches_size_known CHECK (size IN (10, 20, 30))
  )`,

  `CREATE TABLE batch_items (
    user_id uuid NOT NULL,
    batch_id uuid NOT NULL,
    position smallint NOT NULL,
    item_id uuid NOT NULL,
    kind text NOT NULL,
    reason_code text NOT NULL,
    reason_label text NOT NULL,
    topic_id uuid,
    score double precision NOT NULL,
    CONSTRAINT batch_items_pkey PRIMARY KEY (batch_id, position),
    CONSTRAINT batch_items_batch_item_unique UNIQUE (batch_id, item_id),
    CONSTRAINT batch_items_batch_fk FOREIGN KEY (batch_id, user_id)
      REFERENCES daily_batches (id, user_id) ON DELETE CASCADE,
    CONSTRAINT batch_items_item_fk FOREIGN KEY (item_id, user_id)
      REFERENCES items (id, user_id) ON DELETE CASCADE,
    CONSTRAINT batch_items_topic_fk FOREIGN KEY (topic_id, user_id)
      REFERENCES topics (id, user_id) ON DELETE SET NULL (topic_id),
    CONSTRAINT batch_items_position_range CHECK (position BETWEEN 1 AND 30),
    CONSTRAINT batch_items_kind_known CHECK (kind IN (
      'article', 'video', 'paper', 'discussion', 'concept', 'resurfaced'
    )),
    CONSTRAINT batch_items_reason_code_known CHECK (reason_code IN (
      'fresh_from_source', 'high_source_weight', 'topic_match', 'more_like_this',
      'resurfaced_save', 'key_concept'
    )),
    CONSTRAINT batch_items_reason_label_length CHECK (char_length(reason_label) BETWEEN 1 AND 120),
    CONSTRAINT batch_items_score_not_negative CHECK (score >= 0)
  )`,
  `CREATE INDEX batch_items_item_idx ON batch_items (item_id, user_id)`,
  `CREATE INDEX batch_items_topic_idx ON batch_items (topic_id, user_id)`,

  `CREATE TABLE interactions (
    user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    id uuid NOT NULL,
    item_id uuid NOT NULL,
    batch_id uuid,
    type text NOT NULL,
    occurred_at timestamptz NOT NULL,
    received_at timestamptz NOT NULL,
    CONSTRAINT interactions_pkey PRIMARY KEY (user_id, id),
    CONSTRAINT interactions_item_fk FOREIGN KEY (item_id, user_id)
      REFERENCES items (id, user_id) ON DELETE CASCADE,
    CONSTRAINT interactions_batch_card_fk FOREIGN KEY (batch_id, item_id)
      REFERENCES batch_items (batch_id, item_id) ON DELETE CASCADE,
    CONSTRAINT interactions_type_known CHECK (type IN ('save', 'skip', 'open', 'more_like_this')),
    CONSTRAINT interactions_not_in_future CHECK (occurred_at <= received_at)
  )`,
  `CREATE INDEX interactions_user_item_idx ON interactions (user_id, item_id, occurred_at DESC)`,
  `CREATE INDEX interactions_batch_card_idx ON interactions (batch_id, item_id)`,
];

const DOWN_STATEMENTS = [
  'DROP TABLE interactions',
  'DROP TABLE batch_items',
  'DROP TABLE daily_batches',
  'ALTER TABLE users DROP COLUMN time_zone',
  'ALTER TABLE users DROP COLUMN refresh_minute_of_day',
  'ALTER TABLE users DROP COLUMN batch_size',
];

async function runInOrder(db: Kysely<unknown>, statements: readonly string[]): Promise<void> {
  for (const statement of statements) {
    await sql.raw(statement).execute(db);
  }
}

export const dailyBatches: Migration = {
  up: (db) => runInOrder(db, UP_STATEMENTS),
  down: (db) => runInOrder(db, DOWN_STATEMENTS),
};
