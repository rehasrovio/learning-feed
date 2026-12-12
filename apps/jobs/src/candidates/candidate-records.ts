import type { Database } from '@learning-feed/db';
import type { RankingCandidate } from '@learning-feed/ranking';
import {
  itemSchema,
  sourceSchema,
  tagsSchema,
  topicSchema,
  type Item,
  type Topic,
} from '@learning-feed/shared';
import type { Kysely, NotNull } from 'kysely';
import type { z } from 'zod';

/**
 * Reading ranking candidates from the database, shared by enrichment (which pre-ranks
 * unenriched items) and the daily batch build. Rows are checked against the shared
 * contracts on the way in (AGENTS.md §3); a row that fails is reported, never dropped
 * silently.
 */

/** Most topics read per user. The Onboarding screen asks for 3 to 5. */
export const USER_TOPICS_MAX = 200;

/**
 * Columns to select from `items as i` joined with `sources as s` to build a candidate
 * with `toCandidate`.
 */
export const CANDIDATE_COLUMNS = [
  'i.id',
  'i.user_id',
  'i.source_id',
  'i.dedupe_key',
  'i.kind',
  'i.url',
  'i.title',
  'i.author',
  'i.published_at',
  'i.fetched_at',
  'i.duration_seconds',
  's.type as source_type',
  's.name as source_name',
  's.url as source_url',
  's.weight as source_weight',
  's.muted as source_muted',
  's.created_at as source_created_at',
  's.updated_at as source_updated_at',
] as const;

/**
 * `CANDIDATE_COLUMNS` plus the raw payload, for enrichment, which reads the entry's text.
 * The batch build ranks without it and leaves it out, so its hourly query moves only what
 * ranking uses.
 */
export const CANDIDATE_COLUMNS_WITH_PAYLOAD = [
  ...CANDIDATE_COLUMNS,
  'i.raw_payload_format',
  'i.raw_payload_body',
] as const;

/**
 * Candidates are source items (`origin = 'source'`), whose source columns the database
 * requires (`items_origin_shape`); queries filter on the origin and narrow these columns'
 * types with `$narrowType<SourceItemColumns>()`.
 */
export interface SourceItemColumns {
  source_id: NotNull;
  dedupe_key: NotNull;
  kind: NotNull;
  url: NotNull;
}

/** `SourceItemColumns` plus the raw payload, for queries that select it. */
export interface SourceItemColumnsWithPayload extends SourceItemColumns {
  raw_payload_format: NotNull;
  raw_payload_body: NotNull;
}

/** One row selected with `CANDIDATE_COLUMNS` (raw payload only with `..._WITH_PAYLOAD`). */
export interface CandidateRow {
  readonly id: string;
  readonly user_id: string;
  readonly source_id: string;
  readonly dedupe_key: string;
  readonly kind: string;
  readonly url: string;
  readonly title: string;
  readonly author: string | null;
  readonly published_at: Date | null;
  readonly fetched_at: Date;
  readonly duration_seconds: number | null;
  readonly raw_payload_format?: string;
  readonly raw_payload_body?: string;
  readonly source_type: string;
  readonly source_name: string;
  readonly source_url: string;
  readonly source_weight: number;
  readonly source_muted: boolean;
  readonly source_created_at: Date;
  readonly source_updated_at: Date;
}

/** Why a stored row could not be used as a candidate; logged, never silently dropped. */
export interface UnusableRow {
  readonly itemId: string;
  readonly reason: string;
}

export function describeIssues(
  issues: readonly { path: PropertyKey[]; message: string }[],
): string {
  return issues.map((issue) => `${issue.path.map(String).join('.')}: ${issue.message}`).join('; ');
}

/** The user's topics (at most `USER_TOPICS_MAX`), checked against the shared contract. */
export async function loadTopics(db: Kysely<Database>, userId: string): Promise<Topic[]> {
  const rows = await db
    .selectFrom('topics')
    .selectAll()
    .where('user_id', '=', userId)
    .orderBy('id')
    .limit(USER_TOPICS_MAX)
    .execute();
  return rows.map((row) =>
    topicSchema.parse({
      id: row.id,
      userId: row.user_id,
      name: row.name,
      freshnessHalfLifeHours: row.freshness_half_life_hours,
      createdAt: row.created_at.toISOString(),
    }),
  );
}

/**
 * The topics each source is filed under, by source id. Ordered by topic id, which for
 * UUIDv7 ids is the order the topics were created in.
 */
export async function loadSourceTopicIds(
  db: Kysely<Database>,
  userId: string,
  sourceIds: readonly string[],
): Promise<Map<string, string[]>> {
  const topicIds = new Map<string, string[]>();
  if (sourceIds.length === 0) return topicIds;
  const rows = await db
    .selectFrom('source_topics')
    .select(['source_id', 'topic_id'])
    .where('user_id', '=', userId)
    .where('source_id', 'in', [...sourceIds])
    .orderBy('source_id')
    .orderBy('topic_id')
    .execute();
  for (const row of rows) {
    topicIds.set(row.source_id, [...(topicIds.get(row.source_id) ?? []), row.topic_id]);
  }
  return topicIds;
}

/** A candidate for enrichment, which also reads the item's raw payload. */
export interface EnrichmentCandidate extends RankingCandidate {
  readonly item: Item;
}

export type CandidateResult<C extends RankingCandidate = RankingCandidate> =
  | { readonly ok: true; readonly candidate: C }
  | { readonly ok: false; readonly unusable: UnusableRow };

/** The item contract without the raw payload, for rows selected with `CANDIDATE_COLUMNS`. */
const rankedItemSchema = itemSchema.omit({ rawPayload: true });

function itemFields(row: CandidateRow) {
  return {
    id: row.id,
    userId: row.user_id,
    sourceId: row.source_id,
    dedupeKey: row.dedupe_key,
    kind: row.kind,
    url: row.url,
    title: row.title,
    author: row.author,
    publishedAt: row.published_at?.toISOString() ?? null,
    fetchedAt: row.fetched_at.toISOString(),
    durationSeconds: row.duration_seconds,
  };
}

/**
 * Checks the item (with `checkItem`), its source and its tags against the shared contracts
 * and puts them together, or says why the row breaks them.
 */
function assemble<I extends RankingCandidate['item']>(
  row: CandidateRow,
  checkItem: () => { success: true; data: I } | { success: false; error: z.ZodError },
  sourceTopicIds: readonly string[],
  tags: readonly string[],
): CandidateResult<RankingCandidate & { item: I }> {
  const item = checkItem();
  const source = sourceSchema.safeParse({
    id: row.source_id,
    userId: row.user_id,
    type: row.source_type,
    name: row.source_name,
    url: row.source_url,
    weight: row.source_weight,
    muted: row.source_muted,
    topicIds: [...sourceTopicIds],
    createdAt: row.source_created_at.toISOString(),
    updatedAt: row.source_updated_at.toISOString(),
  });
  const parsedTags = tagsSchema.safeParse([...tags]);
  if (item.success && source.success && parsedTags.success) {
    return {
      ok: true,
      candidate: { item: item.data, source: source.data, tags: parsedTags.data },
    };
  }
  const issues = [
    ...(item.success ? [] : item.error.issues),
    ...(source.error?.issues ?? []),
    ...(parsedTags.error?.issues.map((issue) => ({ ...issue, path: ['tags', ...issue.path] })) ??
      []),
  ];
  return { ok: false, unusable: { itemId: row.id, reason: describeIssues(issues) } };
}

/**
 * Builds a ranking candidate from a row selected with `CANDIDATE_COLUMNS`, its source's
 * topic ids and its enrichment tags (`[]` before enrichment), or says why the row breaks
 * the contracts.
 */
export function toCandidate(
  row: CandidateRow,
  sourceTopicIds: readonly string[],
  tags: readonly string[],
): CandidateResult {
  return assemble(row, () => rankedItemSchema.safeParse(itemFields(row)), sourceTopicIds, tags);
}

/** As `toCandidate`, for a row selected with `CANDIDATE_COLUMNS_WITH_PAYLOAD`. */
export function toEnrichmentCandidate(
  row: CandidateRow,
  sourceTopicIds: readonly string[],
  tags: readonly string[],
): CandidateResult<EnrichmentCandidate> {
  const checkItem = () =>
    itemSchema.safeParse({
      ...itemFields(row),
      rawPayload: { format: row.raw_payload_format, body: row.raw_payload_body },
    });
  return assemble(row, checkItem, sourceTopicIds, tags);
}
