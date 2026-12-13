import type {
  BatchSize,
  PaceMinutes,
  CardKind,
  CardReasonCode,
  ContentRelationshipKind,
  ContentStatus,
  ContentType,
  Difficulty,
  InteractionType,
  ItemKind,
  SourceType,
  SubjectSlug,
  UserRole,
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
  /** Minutes a day: 5, 10 or 15, about 3, 5 or 8 ideas (default 10, LF-59). */
  pace_minutes: Defaulted<PaceMinutes>;
  /** Deprecated (LF-59): cards per batch, 10, 20 or 30, kept in step with the pace. */
  batch_size: Defaulted<BatchSize>;
  /** When the day's batch is due, in minutes after local midnight (default 420 = 07:00). */
  refresh_minute_of_day: Defaulted<number>;
  /** IANA time zone the local day and refresh time are read in (default `UTC`). */
  time_zone: Defaulted<string>;
  /** `reader` (default) or `editor`, who can also reach the Content Studio. */
  role: Defaulted<UserRole>;
  /** When set, every request of this account is refused (LF-61). */
  blocked_at: ColumnType<Date | null, Date | null | undefined, Date | null>;
}

/**
 * A library item's cover art (LF-62), JSON matching `coverSchema` from
 * `@learning-feed/shared`. Shared library data: no `user_id` (decision 0004).
 */
export interface ContentCoversTable {
  content_item_id: string;
  cover: ColumnType<unknown, string, string>;
  /** Who drew it, such as `claude-code/claude-opus-5-5`. */
  writer: string;
  updated_at: DefaultedTimestamp;
}

/** Requests per user per minute, for the API's rate limit (LF-61). */
export interface RequestCountsTable {
  user_id: string;
  /** The start of the minute counted, in UTC. */
  window_start: ColumnType<Date, Date, Date>;
  count: number;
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

/** Where a user's item came from (decision 0004). */
export type ItemOrigin = 'source' | 'library';

/**
 * Something in a user's world to read. Two shapes, enforced by `items_origin_shape`:
 * - `origin = 'source'`: an entry from a followed source; every source column is set and
 *   the content columns are null.
 * - `origin = 'library'` (LF-45): the user's copy of a published card or lesson, created
 *   when it is first served; only `content_item_id` and `content_version_id` (the version
 *   served) are set, with the title and time it was served.
 */
export interface ItemsTable {
  id: string;
  user_id: string;
  origin: Defaulted<ItemOrigin>;
  source_id: string | null;
  /** `<source type>:<the entry's own id, or its canonical URL>`; unique per user. */
  dedupe_key: string | null;
  /** `url` normalised (see the jobs app's `canonicalUrl`); unique per user. */
  canonical_url: string | null;
  /** SHA-256 (hex) of the normalised title and text; unique per user. */
  content_hash: string | null;
  kind: ItemKind | null;
  /** The link exactly as the source gave it. */
  url: string | null;
  title: string;
  author: string | null;
  published_at: Date | null;
  fetched_at: Timestamp;
  duration_seconds: number | null;
  raw_payload_format: RawPayloadFormat | null;
  /** The entry exactly as received, never re-serialised (AGENTS.md §16). */
  raw_payload_body: string | null;
  /** The library content this row is a copy of; unique per user. */
  content_item_id: string | null;
  /** The version served first; the reader shows the latest published version. */
  content_version_id: string | null;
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

/** A starting subject; seeded by the migration to match `SUBJECTS` in libs/shared. */
/** A subject a user follows (LF-45); the batch build draws library content from it. */
export interface UserSubjectsTable {
  user_id: string;
  subject: SubjectSlug;
  created_at: DefaultedTimestamp;
}

export interface SubjectsTable {
  slug: SubjectSlug;
  name: string;
  created_at: DefaultedTimestamp;
}

/** One idea the library explains; unique per subject by name, ignoring case. */
export interface ConceptsTable {
  id: string;
  subject: SubjectSlug;
  subtopic: string | null;
  name: string;
  created_at: DefaultedTimestamp;
}

/** A card or lesson with a stable id. Shared by every user: no `user_id` (decision 0004). */
export interface ContentItemsTable {
  id: string;
  type: ContentType;
  concept_id: string;
  difficulty: Difficulty;
  status: Defaulted<ContentStatus>;
  /** The version readers are served; `null` until the first approval. */
  published_version: number | null;
  created_at: DefaultedTimestamp;
  updated_at: DefaultedTimestamp;
}

/**
 * One version of an item's text. A draft has `version` and `published_at` null (one per
 * item at most); a published row can never change or be deleted (database trigger).
 * `document` and `claims` hold JSON validated with libs/shared schemas before insert and
 * after read.
 */
export interface ContentVersionsTable {
  id: string;
  content_item_id: string;
  version: number | null;
  document: ColumnType<unknown, string, string>;
  claims: ColumnType<unknown, string | undefined, string>;
  /** A draft's place in review (LF-41); null once published. */
  review_state: ColumnType<
    DraftReviewState | null,
    DraftReviewState | undefined,
    DraftReviewState | null
  >;
  /** The editor's note while a regeneration is requested. */
  regeneration_note: ColumnType<string | null, string | null | undefined, string | null>;
  read_time_minutes: number;
  created_at: DefaultedTimestamp;
  published_at: Date | null;
}

/** A reference a version was grounded in, with the text the checks search. */
export interface ContentSourcesTable {
  id: string;
  url: string;
  title: string;
  publisher: string | null;
  retrieved_at: Timestamp;
  extracted_text: string;
  /** SHA-256 of `extracted_text`, lower-case hex. */
  text_sha256: string;
  created_at: DefaultedTimestamp;
}

export interface ContentVersionSourcesTable {
  content_version_id: string;
  content_source_id: string;
}

/** `prerequisite`: read `to_id` before `from_id`. `related`: worth reading together. */
export interface ContentRelationshipsTable {
  from_id: string;
  to_id: string;
  kind: ContentRelationshipKind;
  created_at: DefaultedTimestamp;
}

export type ContentReviewDecision = 'approved' | 'rejected' | 'regenerate';

/** An editor's decision on a version; a rejection or regeneration request has a note. */
export interface ContentReviewsTable {
  id: string;
  content_version_id: string;
  /** `null` once the editor's account is deleted; the review itself is kept. */
  editor_user_id: string | null;
  decision: ContentReviewDecision;
  note: string | null;
  created_at: DefaultedTimestamp;
}

export type GenerationRunStatus = 'running' | 'succeeded' | 'failed' | 'quarantined';

/** One AI generation attempt; unique per item, prompt version and input hash. */
export interface GenerationRunsTable {
  id: string;
  content_item_id: string;
  model: string;
  prompt_version: string;
  /** SHA-256 of the concept and source texts the prompt was built from. */
  input_sha256: string;
  status: GenerationRunStatus;
  content_version_id: string | null;
  failure_reason: string | null;
  /** Tries so far; a retry of the same input updates this row (LF-39). */
  attempts: Defaulted<number>;
  started_at: Timestamp;
  finished_at: Date | null;
}

/** One security-relevant or editorial action; rows are only ever inserted (LF-37). */
export interface AuditEventsTable {
  id: string;
  /** `null` once the actor's account is deleted; the record is kept. */
  actor_user_id: string | null;
  /** Dotted, lower-case, such as `content.published`. */
  action: string;
  /** The kind of record acted on, such as `content_item`. */
  subject_type: string;
  subject_id: string;
  details: ColumnType<unknown, string | undefined, never>;
  occurred_at: Timestamp;
}

/** Why collecting a reference failed (`content_references.failure_reason`). */
export type ReferenceFailureReason =
  | 'timeout'
  | 'network'
  | 'http_status'
  | 'too_large'
  | 'not_html'
  | 'too_little_text'
  | 'cancelled'
  | 'unexpected';

/** A reference URL an editor gave for an item, and how collecting it went (LF-38). */
export interface ContentReferencesTable {
  content_item_id: string;
  url: string;
  /** The editor's order, 1 to 5. */
  position: number;
  status: Defaulted<'pending' | 'collected' | 'failed'>;
  content_source_id: string | null;
  failure_reason: ReferenceFailureReason | null;
  attempts: Defaulted<number>;
  last_attempt_at: Date | null;
  created_at: DefaultedTimestamp;
}

/** The automated checks' report for a content version (LF-40). */
export interface ContentVersionChecksTable {
  content_version_id: string;
  checks_version: string;
  outcome: 'passed' | 'blocked';
  /** `contentCheckReportSchema` JSON from libs/shared. */
  report: ColumnType<unknown, string, string>;
  checked_at: Date;
}

/** Where a draft stands in review (`content_versions.review_state`). */
export type DraftReviewState = 'awaiting_review' | 'rejected' | 'regeneration_requested';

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
  subjects: SubjectsTable;
  concepts: ConceptsTable;
  content_items: ContentItemsTable;
  content_versions: ContentVersionsTable;
  content_sources: ContentSourcesTable;
  content_version_sources: ContentVersionSourcesTable;
  content_relationships: ContentRelationshipsTable;
  content_reviews: ContentReviewsTable;
  generation_runs: GenerationRunsTable;
  audit_events: AuditEventsTable;
  request_counts: RequestCountsTable;
  content_covers: ContentCoversTable;
  content_references: ContentReferencesTable;
  content_version_checks: ContentVersionChecksTable;
  user_subjects: UserSubjectsTable;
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
export type ConceptRow = Selectable<ConceptsTable>;
export type ContentItemRow = Selectable<ContentItemsTable>;
export type ContentVersionRow = Selectable<ContentVersionsTable>;
export type NewContentVersionRow = Insertable<ContentVersionsTable>;
export type ContentSourceRow = Selectable<ContentSourcesTable>;
export type ContentReviewRow = Selectable<ContentReviewsTable>;
export type GenerationRunRow = Selectable<GenerationRunsTable>;
