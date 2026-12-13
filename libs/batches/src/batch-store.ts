import { newId, type Database } from '@learning-feed/db';
import type { LibraryCandidate } from '@learning-feed/ranking';
import {
  BATCH_SIZE_MAX,
  contentDocumentSchema,
  SUBJECT_SLUGS,
  type BatchSize,
  type PaceMinutes,
  type CardReason,
  type LocalDate,
  type SubjectSlug,
} from '@learning-feed/shared';
import { sql, type Kysely } from 'kysely';

/** Users read per query; lists are always paginated (AGENTS.md §9). */
export const USERS_PAGE_SIZE = 100;

/** Most library pieces read per user per build; lists are always bounded (AGENTS.md §9). */
export const BATCH_CANDIDATE_POOL_MAX = 500;

/** A row that could not be served, and why; logged, never shown. */
export interface UnusableRow {
  readonly itemId: string;
  readonly reason: string;
}

/** A user and the settings their daily build needs. */
export interface BatchUser {
  readonly id: string;
  /** Minutes a day (LF-59); sets how many ideas the batch holds. */
  readonly paceMinutes: PaceMinutes;
  readonly refreshMinuteOfDay: number;
  readonly timeZone: string;
}

/**
 * One page of users, ordered by id; pass the last id as `afterId` for the next. Blocked
 * accounts (LF-61) get no batches.
 */
export async function listBatchUsers(
  db: Kysely<Database>,
  afterId: string | null,
): Promise<{ readonly users: BatchUser[]; readonly nextAfterId: string | null }> {
  let query = db
    .selectFrom('users')
    .select(['id', 'pace_minutes', 'refresh_minute_of_day', 'time_zone'])
    .where('blocked_at', 'is', null)
    .orderBy('id')
    .limit(USERS_PAGE_SIZE);
  if (afterId !== null) query = query.where('id', '>', afterId);
  const users = (await query.execute()).map((row) => ({
    id: row.id,
    paceMinutes: row.pace_minutes,
    refreshMinuteOfDay: row.refresh_minute_of_day,
    timeZone: row.time_zone,
  }));
  const last = users.at(-1);
  return { users, nextAfterId: users.length === USERS_PAGE_SIZE && last ? last.id : null };
}

/** The batch settings of one user, or `undefined` when unknown or blocked (LF-61, LF-63). */
export async function findBatchUser(
  db: Kysely<Database>,
  userId: string,
): Promise<BatchUser | undefined> {
  const row = await db
    .selectFrom('users')
    .select(['id', 'pace_minutes', 'refresh_minute_of_day', 'time_zone'])
    .where('id', '=', userId)
    .where('blocked_at', 'is', null)
    .executeTakeFirst();
  return row === undefined
    ? undefined
    : {
        id: row.id,
        paceMinutes: row.pace_minutes,
        refreshMinuteOfDay: row.refresh_minute_of_day,
        timeZone: row.time_zone,
      };
}

/** True when the user has ever had a batch, on any day (LF-63). */
export async function hasAnyBatch(db: Kysely<Database>, userId: string): Promise<boolean> {
  const row = await db
    .selectFrom('daily_batches')
    .select('id')
    .where('user_id', '=', userId)
    .limit(1)
    .executeTakeFirst();
  return row !== undefined;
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

/** A library card to serve (LF-45): its `items` row is created as the batch is stored. */
export interface LibraryBatchCard {
  readonly source: 'new';
  readonly position: number;
  /** The id of the user's new `items` row for it. */
  readonly itemId: string;
  readonly candidate: LibraryCandidate;
  readonly reason: CardReason;
}

/**
 * A card from the user's Unread served again (LF-72). It keeps its own `items` row, so its
 * history (opens, saves) stays with it and the Library shows it once.
 */
export interface WaitingBatchCard {
  readonly source: 'unread';
  readonly position: number;
  /** The user's existing `items` row. */
  readonly itemId: string;
  readonly reason: CardReason;
}

/**
 * A card the user finished a few days ago, served again as its quick check (LF-73). It
 * keeps its own `items` row and is stored as a `resurfaced` card.
 */
export interface RevisitBatchCard {
  readonly source: 'revisit';
  readonly position: number;
  /** The user's existing `items` row. */
  readonly itemId: string;
  readonly reason: CardReason;
}

export type PlannedBatchCard = LibraryBatchCard | WaitingBatchCard | RevisitBatchCard;

/** A card is due for a revisit this many days after it was first finished… (LF-73) */
export const REVISIT_AFTER_DAYS = 3;
/** …and stays due until this many days after, longest ago first. */
export const REVISIT_UNTIL_DAYS = 14;
/** A card revisited within this many days is not asked again. */
export const REVISIT_GAP_DAYS = 14;

/**
 * Library cards the user first finished between `REVISIT_AFTER_DAYS` and
 * `REVISIT_UNTIL_DAYS` days before `batchDate` (in their time zone), whose published
 * version has a quick check, and that were not revisited in the `REVISIT_GAP_DAYS` before
 * it. Item ids, longest ago first; at most `BATCH_SIZE_MAX`.
 */
export async function loadRevisitPool(
  db: Kysely<Database>,
  user: Pick<BatchUser, 'id' | 'timeZone'>,
  batchDate: LocalDate,
): Promise<readonly string[]> {
  const { rows } = await sql<{ item_id: string }>`
    WITH finished AS (
      SELECT item_id, min(occurred_at) AS done_at
      FROM interactions
      WHERE user_id = ${user.id} AND type = 'done'
      GROUP BY item_id
    )
    SELECT f.item_id
    FROM finished f
    JOIN items i ON i.id = f.item_id AND i.user_id = ${user.id} AND i.origin = 'library'
    JOIN content_items ci ON ci.id = i.content_item_id AND ci.status = 'published'
    JOIN content_versions v
      ON v.content_item_id = ci.id AND v.version = ci.published_version
    WHERE ci.type = 'card'
      AND v.document->'body' ? 'quickCheck'
      AND (f.done_at AT TIME ZONE ${user.timeZone})::date
        BETWEEN ${batchDate}::date - ${REVISIT_UNTIL_DAYS}::int
            AND ${batchDate}::date - ${REVISIT_AFTER_DAYS}::int
      AND NOT EXISTS (
        SELECT 1
        FROM batch_items bi
        JOIN daily_batches b ON b.id = bi.batch_id
        WHERE bi.user_id = ${user.id} AND b.user_id = ${user.id}
          AND bi.item_id = f.item_id AND bi.kind = 'resurfaced'
          AND b.batch_date > ${batchDate}::date - ${REVISIT_GAP_DAYS}::int
      )
    ORDER BY f.done_at, f.item_id
    LIMIT ${BATCH_SIZE_MAX}
  `.execute(db);
  return rows.map((row) => row.item_id);
}

/** The user's Unread as the next batch sees it: how many, and the longest waiting. */
export interface UnreadPool {
  /** Every card in Unread once the new batch arrives. */
  readonly total: number;
  /** Item ids of published ones, longest waiting first; at most `BATCH_SIZE_MAX`. */
  readonly itemIds: readonly string[];
}

/**
 * The cards that will be in the user's Unread once the batch for `batchDate` arrives: served
 * in a batch dated before it, never finished, and not saved (latest save, skip or unsave is
 * not a save). The same rule as the Library's Unread (LF-68, LF-70). Longest waiting first:
 * oldest latest serving, then its place in that batch. Only cards whose content is still
 * published can be served again; `total` counts them all, as the Library does.
 */
export async function loadUnreadPool(
  db: Kysely<Database>,
  userId: string,
  batchDate: LocalDate,
): Promise<UnreadPool> {
  const { rows } = await sql<{ item_id: string; published: boolean; total: number }>`
    WITH served AS (
      SELECT DISTINCT ON (bi.item_id) bi.item_id, b.batch_date, bi.position
      FROM batch_items bi
      JOIN daily_batches b ON b.id = bi.batch_id
      WHERE bi.user_id = ${userId} AND b.user_id = ${userId} AND b.batch_date < ${batchDate}
      ORDER BY bi.item_id, b.batch_date DESC
    ),
    decisions AS (
      SELECT DISTINCT ON (item_id) item_id, type
      FROM interactions
      WHERE user_id = ${userId} AND type IN ('save', 'skip', 'unsave')
      ORDER BY item_id, occurred_at DESC, received_at DESC, id DESC
    ),
    unread AS (
      SELECT s.item_id, s.batch_date, s.position, ci.status = 'published' AS published
      FROM served s
      JOIN items i ON i.id = s.item_id AND i.user_id = ${userId} AND i.origin = 'library'
      JOIN content_items ci ON ci.id = i.content_item_id
      LEFT JOIN decisions d ON d.item_id = s.item_id
      WHERE d.type IS DISTINCT FROM 'save'
        AND NOT EXISTS (
          SELECT 1 FROM interactions done
          WHERE done.user_id = ${userId} AND done.item_id = s.item_id AND done.type = 'done'
        )
    ),
    counted AS (
      SELECT *, (count(*) OVER ())::int AS total FROM unread
    )
    SELECT item_id, published, total
    FROM counted
    ORDER BY published DESC, batch_date, position, item_id
    LIMIT ${BATCH_SIZE_MAX}
  `.execute(db);
  return {
    total: rows[0]?.total ?? 0,
    itemIds: rows.filter((row) => row.published).map((row) => row.item_id),
  };
}

export interface NewBatch {
  readonly userId: string;
  readonly batchDate: LocalDate;
  readonly size: BatchSize;
  readonly generatedAt: Date;
  /** In position order, 1, 2, 3 … */
  readonly cards: readonly PlannedBatchCard[];
}

/**
 * Score stored for every library card. The column predates the library: source cards
 * kept their ranking score there (LF-54 removed sources).
 */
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

    // The user's copy of each new library card (decision 0004). The batch row above is
    // unique per user and day, so an overlapping run stopped there and never reaches this
    // insert. Cards from Unread already have theirs.
    const fresh = batch.cards.filter((card) => card.source === 'new');
    if (fresh.length > 0) {
      await trx
        .insertInto('items')
        .values(
          fresh.map((card) => ({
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
        batch.cards.map((planned) => ({
          user_id: batch.userId,
          batch_id: inserted.id,
          position: planned.position,
          item_id: planned.itemId,
          kind: planned.source === 'revisit' ? ('resurfaced' as const) : ('concept' as const),
          reason_code: planned.reason.code,
          reason_label: planned.reason.label,
          topic_id: null,
          score: LIBRARY_CARD_SCORE,
        })),
      )
      .execute();
    return true;
  });
}
