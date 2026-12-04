import type {
  BatchSize,
  CardKind,
  CardReasonCode,
  InteractionType,
  ItemKind,
  SourceType,
} from '@learning-feed/shared';
import type { ColumnType, Insertable, Selectable } from 'kysely';

/**
 * Table types for Kysely, matching the migrations in `src/migrations`. Column names stay
 * snake_case, exactly as in the database, so a query reads the same as the SQL it runs.
 *
 * Every timestamp column is `timestamptz` (UTC instants); the drivers return `Date`.
 */

/** A `timestamptz` the database fills with `now()` when the insert leaves it out. */
type DefaultedTimestamp = ColumnType<Date, Date | undefined, Date>;
/** A `timestamptz` the application always sets. */
type Timestamp = ColumnType<Date, Date, Date>;
/** A column with a database default that inserts may leave out. */
type Defaulted<T> = ColumnType<T, T | undefined, T>;

export interface UsersTable {
  id: string;
  /** Lower-cased; unique. The signed-in session's email resolves to this row. */
  email: string;
  created_at: DefaultedTimestamp;
  /** Cards in each daily batch: 10, 20 or 30 (default 10). */
  batch_size: Defaulted<BatchSize>;
  /** When the day's batch is due, in minutes after local midnight (default 420 = 07:00). */
  refresh_minute_of_day: Defaulted<number>;
  /** IANA time zone the local day and refresh time are read in (default `UTC`). */
  time_zone: Defaulted<string>;
}

export interface TopicsTable {
  id: string;
  user_id: string;
  name: string;
  freshness_half_life_hours: Defaulted<number>;
  created_at: DefaultedTimestamp;
}

export interface SourcesTable {
  id: string;
  user_id: string;
  type: SourceType;
  name: string;
  url: string;
  weight: Defaulted<number>;
  muted: Defaulted<boolean>;
  created_at: DefaultedTimestamp;
  updated_at: DefaultedTimestamp;
}

export interface SourceTopicsTable {
  user_id: string;
  source_id: string;
  topic_id: string;
}

/** Format of a stored raw payload, as in `rawPayloadSchema` (libs/shared). */
export type RawPayloadFormat = 'xml' | 'json';

export interface ItemsTable {
  id: string;
  user_id: string;
  source_id: string;
  /** `<source type>:<the entry's own id, or its canonical URL>`; unique per user. */
  dedupe_key: string;
  /** `url` normalised (see the jobs app's `canonicalUrl`); unique per user. */
  canonical_url: string;
  /** SHA-256 (hex) of the normalised title and text; unique per user. */
  content_hash: string;
  kind: ItemKind;
  /** The link exactly as the source gave it. */
  url: string;
  title: string;
  author: string | null;
  published_at: Date | null;
  fetched_at: Timestamp;
  duration_seconds: number | null;
  raw_payload_format: RawPayloadFormat;
  /** The entry exactly as received, never re-serialised (AGENTS.md §16). */
  raw_payload_body: string;
}

export interface ItemTopicsTable {
  user_id: string;
  item_id: string;
  topic_id: string;
}

/** Outcome of one attempt to fetch one source. */
export const SOURCE_FETCH_STATUSES = ['succeeded', 'failed'] as const;
export type SourceFetchStatus = (typeof SOURCE_FETCH_STATUSES)[number];

/**
 * Why a fetch failed, as a machine-readable category. The human-readable detail goes in
 * `failure_message`. Kept in step with the check constraint on `source_fetches`.
 */
export const FETCH_FAILURE_REASONS = [
  'timeout',
  'network',
  'http_status',
  'too_large',
  'invalid_feed',
  'cancelled',
  'unexpected',
] as const;
export type FetchFailureReason = (typeof FETCH_FAILURE_REASONS)[number];

/** Longest `failure_message` stored; longer messages are cut. */
export const FETCH_FAILURE_MESSAGE_MAX_CHARS = 1000;

export interface SourceFetchesTable {
  id: string;
  user_id: string;
  source_id: string;
  started_at: Timestamp;
  finished_at: Timestamp;
  status: SourceFetchStatus;
  /** Entries the source returned. */
  items_seen: Defaulted<number>;
  /** Entries stored as new items; the rest were duplicates or rejected. */
  items_stored: Defaulted<number>;
  /** Entries that failed validation and were not stored (logged with the reason). */
  items_rejected: Defaulted<number>;
  failure_reason: FetchFailureReason | null;
  failure_message: string | null;
}

/** How a summary was made, as in `enrichmentMethodSchema` (libs/shared). */
export type EnrichmentMethodColumn = 'ai' | 'extractive';

/**
 * The summary and topic tags of one item (LF-4); at most one row per item. `model` is set
 * for `ai` and `null` for `extractive`.
 */
export interface ItemEnrichmentsTable {
  item_id: string;
  user_id: string;
  summary: string;
  /** Already normalised by `tagSchema` (trimmed, lower-cased); at most 8. */
  tags: Defaulted<string[]>;
  method: EnrichmentMethodColumn;
  model: string | null;
  created_at: DefaultedTimestamp;
}

/**
 * Why a model answer was quarantined. Kept in step with the check constraint on
 * `enrichment_quarantine`.
 * - `empty_answer`: the model returned no text;
 * - `not_json`: the text is not JSON;
 * - `schema_mismatch`: JSON, but not a valid summary and tags.
 */
export const QUARANTINE_REASONS = ['empty_answer', 'not_json', 'schema_mismatch'] as const;
export type QuarantineReason = (typeof QUARANTINE_REASONS)[number];

/** Longest `detail` and `raw_output` stored; longer values are cut. */
export const QUARANTINE_DETAIL_MAX_CHARS = 1000;
export const QUARANTINE_RAW_OUTPUT_MAX_CHARS = 10_000;

/** A model answer that failed validation, kept for diagnosis (LF-4). */
export interface EnrichmentQuarantineTable {
  id: string;
  user_id: string;
  item_id: string;
  model: string;
  reason: QuarantineReason;
  /** What exactly was wrong, for a person to read. */
  detail: string;
  /** The answer as received. */
  raw_output: string;
  created_at: DefaultedTimestamp;
}

/**
 * One user's batch for one local day; at most one per user and `batch_date`
 * (`daily_batches_user_date_unique`). `batch_date` is a Postgres `date`, read as the
 * plain `YYYY-MM-DD` text (both connections turn off the driver's conversion to a local
 * `Date`, which would shift the day).
 */
export interface DailyBatchesTable {
  id: string;
  user_id: string;
  batch_date: string;
  size: BatchSize;
  generated_at: Timestamp;
}

/** One card of a batch, in order. */
export interface BatchItemsTable {
  user_id: string;
  batch_id: string;
  /** 1-based place in the batch. */
  position: number;
  item_id: string;
  kind: CardKind;
  reason_code: CardReasonCode;
  /** The "why it is here" footer line, at most 120 characters. */
  reason_label: string;
  /** The topic on the card's chip, chosen by ranking; `null` for none or once deleted. */
  topic_id: string | null;
  /** The ranking score when the batch was built; only meaningful within that batch. */
  score: number;
}

/**
 * One action on one item. `(user_id, id)` is the key; `id` comes from the client and is
 * the idempotency key. `batch_id` is set when the action was taken on a batch card.
 */
export interface InteractionsTable {
  user_id: string;
  id: string;
  item_id: string;
  batch_id: string | null;
  type: InteractionType;
  /** When the user acted; never later than `received_at`. */
  occurred_at: Timestamp;
  /** When the API stored it. */
  received_at: Timestamp;
}

export interface Database {
  users: UsersTable;
  topics: TopicsTable;
  sources: SourcesTable;
  source_topics: SourceTopicsTable;
  items: ItemsTable;
  item_topics: ItemTopicsTable;
  source_fetches: SourceFetchesTable;
  item_enrichments: ItemEnrichmentsTable;
  enrichment_quarantine: EnrichmentQuarantineTable;
  daily_batches: DailyBatchesTable;
  batch_items: BatchItemsTable;
  interactions: InteractionsTable;
}

export type UserRow = Selectable<UsersTable>;
export type TopicRow = Selectable<TopicsTable>;
export type SourceRow = Selectable<SourcesTable>;
export type ItemRow = Selectable<ItemsTable>;
export type NewItemRow = Insertable<ItemsTable>;
export type SourceFetchRow = Selectable<SourceFetchesTable>;
export type NewSourceFetchRow = Insertable<SourceFetchesTable>;
export type ItemEnrichmentRow = Selectable<ItemEnrichmentsTable>;
export type NewItemEnrichmentRow = Insertable<ItemEnrichmentsTable>;
export type EnrichmentQuarantineRow = Selectable<EnrichmentQuarantineTable>;
export type NewEnrichmentQuarantineRow = Insertable<EnrichmentQuarantineTable>;
export type DailyBatchRow = Selectable<DailyBatchesTable>;
export type BatchItemRow = Selectable<BatchItemsTable>;
export type NewBatchItemRow = Insertable<BatchItemsTable>;
export type InteractionRow = Selectable<InteractionsTable>;
export type NewInteractionRow = Insertable<InteractionsTable>;
