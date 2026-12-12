import { newId, type Database } from '@learning-feed/db';
import type { LibraryCandidate, RankedCard, RankingCandidate } from '@learning-feed/ranking';
import {
  contentDocumentSchema,
  SUBJECT_SLUGS,
  type BatchSize,
  type CardReason,
  type LocalDate,
  type SubjectSlug,
  type Topic,
} from '@learning-feed/shared';
import type { Kysely } from 'kysely';
import {
  CANDIDATE_COLUMNS,
  loadSourceTopicIds,
  loadTopics,
  toCandidate,
  type SourceItemColumns,
  type UnusableRow,
} from '../candidates/candidate-records.js';

/** Users read per query; lists are always paginated (AGENTS.md §9). */
export const USERS_PAGE_SIZE = 100;

/**
 * Items fetched in the last seven days can make a batch. Freshness halves every two days
 * by default, so the newest items lead, while a quiet week still leaves something to show.
 */
export const BATCH_CANDIDATE_WINDOW_HOURS = 7 * 24;
/** Most items read per user per build; lists are always bounded (AGENTS.md §9). */
export const BATCH_CANDIDATE_POOL_MAX = 500;

const MS_PER_HOUR = 3_600_000;

/** A user and the settings their daily build needs. */
export interface BatchUser {
  readonly id: string;
  readonly batchSize: BatchSize;
  readonly refreshMinuteOfDay: number;
  readonly timeZone: string;
}

/** One page of users, ordered by id; pass the last id as `afterId` for the next. */
export async function listBatchUsers(
  db: Kysely<Database>,
  afterId: string | null,
): Promise<{ readonly users: BatchUser[]; readonly nextAfterId: string | null }> {
  let query = db
    .selectFrom('users')
    .select(['id', 'batch_size', 'refresh_minute_of_day', 'time_zone'])
    .orderBy('id')
    .limit(USERS_PAGE_SIZE);
  if (afterId !== null) query = query.where('id', '>', afterId);
  const users = (await query.execute()).map((row) => ({
    id: row.id,
    batchSize: row.batch_size,
    refreshMinuteOfDay: row.refresh_minute_of_day,
    timeZone: row.time_zone,
  }));
  const last = users.at(-1);
  return { users, nextAfterId: users.length === USERS_PAGE_SIZE && last ? last.id : null };
}

/** True when the user already has a batch for that local day. */
export async function hasBatch(
  db: Kysely<Database>,
  userId: string,
  batchDate: LocalDate,
): Promise<boolean> {
  const row = await db
    .selectFrom('daily_batches')
    .select('id')
    .where('user_id', '=', userId)
    .where('batch_date', '=', batchDate)
    .executeTakeFirst();
  return row !== undefined;
}

/** True when the user follows at least one source, muted or not. */
export async function hasSources(db: Kysely<Database>, userId: string): Promise<boolean> {
  const row = await db
    .selectFrom('sources')
    .select('id')
    .where('user_id', '=', userId)
    .limit(1)
    .executeTakeFirst();
  return row !== undefined;
}

/** The subjects the user follows (LF-45), in catalogue order. */
export async function loadFollowedSubjects(
  db: Kysely<Database>,
  userId: string,
): Promise<SubjectSlug[]> {
  const rows = await db
    .selectFrom('user_subjects')
    .select('subject')
    .where('user_id', '=', userId)
    .execute();
  const followed = new Set(rows.map((row) => row.subject));
  return SUBJECT_SLUGS.filter((slug) => followed.has(slug));
}

/**
 * Published library content in the followed subjects that the user has never been served
 * (no `items` row for it), with its current version and its prerequisites. At most
 * `BATCH_CANDIDATE_POOL_MAX`, longest-published first. A version whose document breaks
 * the content contract is reported in `unusable` rather than served.
 */
export async function loadLibraryCandidates(
  db: Kysely<Database>,
  userId: string,
  subjects: readonly SubjectSlug[],
): Promise<{ readonly candidates: LibraryCandidate[]; readonly unusable: UnusableRow[] }> {
  if (subjects.length === 0) return { candidates: [], unusable: [] };
  const rows = await db
    .selectFrom('content_items as ci')
    .innerJoin('concepts as c', 'c.id', 'ci.concept_id')
    .innerJoin('content_versions as v', (join) =>
      join.onRef('v.content_item_id', '=', 'ci.id').onRef('v.version', '=', 'ci.published_version'),
    )
    .select([
      'ci.id',
      'ci.type',
      'ci.difficulty',
      'c.subject',
      'v.id as version_id',
      'v.document',
      'v.published_at',
    ])
    .where('ci.status', '=', 'published')
    .where('c.subject', 'in', subjects)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('items as served')
            .select('served.id')
            .where('served.user_id', '=', userId)
            .whereRef('served.content_item_id', '=', 'ci.id'),
        ),
      ),
    )
    .orderBy('v.published_at')
    .orderBy('ci.id')
    .limit(BATCH_CANDIDATE_POOL_MAX)
    .execute();

  const prerequisites = new Map<string, string[]>();
  if (rows.length > 0) {
    const links = await db
      .selectFrom('content_relationships')
      .select(['from_id', 'to_id'])
      .where('kind', '=', 'prerequisite')
      .where(
        'from_id',
        'in',
        rows.map((row) => row.id),
      )
      .execute();
    // `prerequisite`: `to_id` is read before `from_id`.
    for (const link of links) {
      prerequisites.set(link.from_id, [...(prerequisites.get(link.from_id) ?? []), link.to_id]);
    }
  }

  const candidates: LibraryCandidate[] = [];
  const unusable: UnusableRow[] = [];
  for (const row of rows) {
    const document = contentDocumentSchema.safeParse(row.document);
    if (!document.success || row.published_at === null) {
      unusable.push({
        itemId: row.id,
        reason: 'The published version breaks the content contract',
      });
      continue;
    }
    candidates.push({
      contentItemId: row.id,
      versionId: row.version_id,
      type: row.type,
      subject: row.subject,
      difficulty: row.difficulty,
      title: document.data.title,
      publishedAt: row.published_at,
      prerequisiteIds: prerequisites.get(row.id) ?? [],
    });
  }
  return { candidates, unusable };
}

export interface BatchCandidates {
  readonly topics: readonly Topic[];
  readonly candidates: readonly RankingCandidate[];
  readonly unusable: readonly UnusableRow[];
}

/**
 * The items one user's batch can be built from: fetched within the window, from a source
 * that is not muted, and never shown in an earlier batch, with their enrichment tags
 * (`[]` when not enriched yet; ranking then matches on the source's own topics).
 * At most `BATCH_CANDIDATE_POOL_MAX`, newest first. Rows that break the shared contracts
 * are reported in `unusable`.
 */
export async function loadBatchCandidates(
  db: Kysely<Database>,
  userId: string,
  now: Date,
): Promise<BatchCandidates> {
  const fetchedSince = new Date(now.getTime() - BATCH_CANDIDATE_WINDOW_HOURS * MS_PER_HOUR);
  const rows = await db
    .selectFrom('items as i')
    .innerJoin('sources as s', (join) =>
      join.onRef('s.id', '=', 'i.source_id').onRef('s.user_id', '=', 'i.user_id'),
    )
    .leftJoin('item_enrichments as e', (join) =>
      join.onRef('e.item_id', '=', 'i.id').onRef('e.user_id', '=', 'i.user_id'),
    )
    .select([...CANDIDATE_COLUMNS, 'e.tags'])
    .where('i.user_id', '=', userId)
    .where('i.origin', '=', 'source')
    .$narrowType<SourceItemColumns>()
    .where('s.muted', '=', false)
    .where('i.fetched_at', '>=', fetchedSince)
    .where((eb) =>
      eb.not(
        eb.exists(
          eb
            .selectFrom('batch_items as shown')
            .select('shown.item_id')
            .whereRef('shown.item_id', '=', 'i.id')
            .whereRef('shown.user_id', '=', 'i.user_id'),
        ),
      ),
    )
    .orderBy('i.fetched_at', 'desc')
    .orderBy('i.id')
    .limit(BATCH_CANDIDATE_POOL_MAX)
    .execute();

  const topics = await loadTopics(db, userId);
  const topicIdsBySource = await loadSourceTopicIds(db, userId, [
    ...new Set(rows.map((row) => row.source_id)),
  ]);

  const candidates: RankingCandidate[] = [];
  const unusable: UnusableRow[] = [];
  for (const row of rows) {
    const result = toCandidate(row, topicIdsBySource.get(row.source_id) ?? [], row.tags ?? []);
    if (result.ok) candidates.push(result.candidate);
    else unusable.push(result.unusable);
  }
  return { topics, candidates, unusable };
}

/** A library card to serve (LF-45): its `items` row is created as the batch is stored. */
export interface LibraryBatchCard {
  readonly origin: 'library';
  readonly position: number;
  /** The id of the user's new `items` row for it. */
  readonly itemId: string;
  readonly candidate: LibraryCandidate;
  readonly reason: CardReason;
}

/** A card from a followed source, as ranking chose it. */
export interface SourceBatchCard {
  readonly origin: 'source';
  readonly card: RankedCard;
}

export type PlannedCard = LibraryBatchCard | SourceBatchCard;

export interface NewBatch {
  readonly userId: string;
  readonly batchDate: LocalDate;
  readonly size: BatchSize;
  readonly generatedAt: Date;
  /** In position order, 1, 2, 3 … */
  readonly cards: readonly PlannedCard[];
}

/** Score stored for a library card; ranking scores apply to source cards only. */
const LIBRARY_CARD_SCORE = 1;

/**
 * Stores a day's batch and its cards in one transaction. Returns `false`, storing
 * nothing, when the user already has a batch for that day: the unique
 * `(user_id, batch_date)` decides, so two overlapping runs can never make a second batch
 * and a rerun keeps the first one exactly as it was.
 */
export async function saveBatch(db: Kysely<Database>, batch: NewBatch): Promise<boolean> {
  return db.transaction().execute(async (trx) => {
    const inserted = await trx
      .insertInto('daily_batches')
      .values({
        id: newId(),
        user_id: batch.userId,
        batch_date: batch.batchDate,
        size: batch.size,
        generated_at: batch.generatedAt,
      })
      .onConflict((conflict) => conflict.columns(['user_id', 'batch_date']).doNothing())
      .returning('id')
      .executeTakeFirst();
    if (inserted === undefined) return false;
    if (batch.cards.length === 0) return true;

    // The user's copy of each library card (decision 0004). The batch row above is unique
    // per user and day, so an overlapping run stopped there and never reaches this insert.
    const libraryCards = batch.cards.filter((card) => card.origin === 'library');
    if (libraryCards.length > 0) {
      await trx
        .insertInto('items')
        .values(
          libraryCards.map((card) => ({
            id: card.itemId,
            user_id: batch.userId,
            origin: 'library' as const,
            content_item_id: card.candidate.contentItemId,
            content_version_id: card.candidate.versionId,
            title: card.candidate.title,
            published_at: card.candidate.publishedAt,
            fetched_at: batch.generatedAt,
          })),
        )
        .execute();
    }

    await trx
      .insertInto('batch_items')
      .values(
        batch.cards.map((planned) => {
          if (planned.origin === 'source') {
            const { card } = planned;
            return {
              user_id: batch.userId,
              batch_id: inserted.id,
              position: card.position,
              item_id: card.itemId,
              kind: card.kind,
              reason_code: card.reason.code,
              reason_label: card.reason.label,
              topic_id: card.topicId,
              score: card.score,
            };
          }
          return {
            user_id: batch.userId,
            batch_id: inserted.id,
            position: planned.position,
            item_id: planned.itemId,
            kind: 'concept' as const,
            reason_code: planned.reason.code,
            reason_label: planned.reason.label,
            topic_id: null,
            score: LIBRARY_CARD_SCORE,
          };
        }),
      )
      .execute();
    return true;
  });
}
