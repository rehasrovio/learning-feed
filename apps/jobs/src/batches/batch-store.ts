import { newId, type Database } from '@learning-feed/db';
import type { RankedCard, RankingCandidate } from '@learning-feed/ranking';
import type { BatchSize, LocalDate, Topic } from '@learning-feed/shared';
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

export interface NewBatch {
  readonly userId: string;
  readonly batchDate: LocalDate;
  readonly size: BatchSize;
  readonly generatedAt: Date;
  readonly cards: readonly RankedCard[];
}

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

    await trx
      .insertInto('batch_items')
      .values(
        batch.cards.map((card) => ({
          user_id: batch.userId,
          batch_id: inserted.id,
          position: card.position,
          item_id: card.itemId,
          kind: card.kind,
          reason_code: card.reason.code,
          reason_label: card.reason.label,
          topic_id: card.topicId,
          score: card.score,
        })),
      )
      .execute();
    return true;
  });
}
