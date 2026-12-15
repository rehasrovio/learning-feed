import type { Database } from '@learning-feed/db';
import {
  coverSchema,
  readerTeaser,
  todayRevisitSchema,
  type ContentType,
  type Cover,
  type Difficulty,
  type LocalDate,
  type SourceType,
  type SubjectSlug,
  type TodayCard,
  type TodayRevisit,
} from '@learning-feed/shared';
import { sql, type Kysely } from 'kysely';
import type { StoredTodayBatch, TodayStore } from './today-service.js';

type Decision = NonNullable<TodayCard['decision']>;

/** The columns that say where a card came from. */
interface OriginColumns {
  readonly source_id: string | null;
  readonly source_name: string | null;
  readonly source_type: SourceType | null;
  readonly content_id: string | null;
  readonly content_type: ContentType | null;
  readonly content_subject: SubjectSlug | null;
  readonly content_difficulty: Difficulty | null;
  readonly read_time_minutes: number | null;
  readonly cover: unknown;
}

/**
 * The item's cover (LF-62), from `content_covers`. Covers are validated when stored, so
 * one that no longer parses is a stored-data defect; the card then shows its subject's
 * cover rather than failing the whole batch.
 */
function coverOf(stored: unknown): Cover | null {
  if (stored === null || stored === undefined) return null;
  const parsed = coverSchema.safeParse(stored);
  return parsed.success ? parsed.data : null;
}

/**
 * What a revisit asks (LF-73): the quick check and Key idea of the version shown. Content
 * is validated when stored, so a revisit whose version has no valid quick check (it was
 * corrected since) is shown as a plain card rather than failing the batch.
 */
function revisitOf(kind: string, quickCheck: unknown, keyIdea: string | null): TodayRevisit | null {
  if (kind !== 'resurfaced' || quickCheck === null) return null;
  const parsed = todayRevisitSchema.safeParse({ quickCheck, keyIdea });
  return parsed.success ? parsed.data : null;
}

/**
 * A card's source, or its library content (LF-45). The database gives every item exactly
 * one origin (`items_origin_shape`), so a row with neither is a broken invariant.
 */
function originOf(row: OriginColumns): Pick<TodayCard, 'source' | 'content'> {
  if (row.source_id !== null && row.source_name !== null && row.source_type !== null) {
    return {
      source: { id: row.source_id, name: row.source_name, type: row.source_type },
      content: null,
    };
  }
  if (
    row.content_id !== null &&
    row.content_type !== null &&
    row.content_subject !== null &&
    row.content_difficulty !== null &&
    row.read_time_minutes !== null
  ) {
    return {
      source: null,
      content: {
        id: row.content_id,
        type: row.content_type,
        subject: row.content_subject,
        difficulty: row.content_difficulty,
        readTimeMinutes: row.read_time_minutes,
        cover: coverOf(row.cover),
      },
    };
  }
  throw new Error('A batch card has neither a source nor library content');
}

/** `TodayStore` on Postgres. Every query filters on `user_id`. */
export function createTodayStore(db: Kysely<Database>): TodayStore {
  /**
   * The latest save or skip per card of the batch (later `occurred_at`, then later receipt).
   * A later `unsave` takes the save back, leaving no decision: Undo after Save (LF-56), or
   * Remove from Library, which is sent with no batch. So any batch counts, as in the
   * Library, and Today and the Library always agree on what is saved (LF-71).
   *
   * A skip only counts in the batch it was made in: it means "not now", so a card skipped
   * on an earlier day and served again from Unread (LF-72) starts afresh.
   */
  async function latestDecisions(
    userId: string,
    batchId: string,
    itemIds: readonly string[],
  ): Promise<Map<string, Decision>> {
    const decisions = new Map<string, Decision>();
    if (itemIds.length === 0) return decisions;
    const rows = await db
      .selectFrom('interactions')
      .distinctOn('item_id')
      .select(['item_id', 'type', 'batch_id'])
      .where('user_id', '=', userId)
      .where('item_id', 'in', itemIds)
      .where('type', 'in', ['save', 'skip', 'unsave'])
      .orderBy('item_id')
      .orderBy('occurred_at', 'desc')
      .orderBy('received_at', 'desc')
      .orderBy('id', 'desc')
      .execute();
    for (const row of rows) {
      if (row.type === 'save') decisions.set(row.item_id, 'save');
      if (row.type === 'skip' && row.batch_id === batchId) decisions.set(row.item_id, 'skip');
    }
    return decisions;
  }

  /** The cards of the batch the user opened at least once. */
  async function openedItemIds(userId: string, batchId: string): Promise<Set<string>> {
    const rows = await db
      .selectFrom('interactions')
      .select('item_id')
      .distinct()
      .where('user_id', '=', userId)
      .where('batch_id', '=', batchId)
      .where('type', '=', 'open')
      .execute();
    return new Set(rows.map((row) => row.item_id));
  }

  /**
   * The cards the user finished, at any time and from anywhere (in this batch, or from the
   * Library with no batch), as the Library's Done counts them (LF-70).
   */
  async function doneItemIds(userId: string, itemIds: readonly string[]): Promise<Set<string>> {
    if (itemIds.length === 0) return new Set();
    const rows = await db
      .selectFrom('interactions')
      .select('item_id')
      .distinct()
      .where('user_id', '=', userId)
      .where('item_id', 'in', itemIds)
      .where('type', '=', 'done')
      .execute();
    return new Set(rows.map((row) => row.item_id));
  }

  return {
    async findTimeZone(userId) {
      const row = await db
        .selectFrom('users')
        .select('time_zone')
        .where('id', '=', userId)
        .executeTakeFirstOrThrow();
      return row.time_zone;
    },

    async findBatch(userId, batchDate: LocalDate): Promise<StoredTodayBatch | undefined> {
      const batch = await db
        .selectFrom('daily_batches')
        .select(['id', 'batch_date', 'size', 'generated_at'])
        .where('user_id', '=', userId)
        .where('batch_date', '=', batchDate)
        .executeTakeFirst();
      if (batch === undefined) return undefined;

      // A batch has at most 30 cards (the size check on daily_batches), so this is bounded.
      const cards = await db
        .selectFrom('batch_items as bi')
        .innerJoin('items as i', (join) =>
          join.onRef('i.id', '=', 'bi.item_id').onRef('i.user_id', '=', 'bi.user_id'),
        )
        .leftJoin('sources as s', (join) =>
          join.onRef('s.id', '=', 'i.source_id').onRef('s.user_id', '=', 'i.user_id'),
        )
        // Library cards (LF-45): the content, its subject, and the version to show, which
        // is the latest published one, or the one served if the item was archived since.
        .leftJoin('content_items as ci', 'ci.id', 'i.content_item_id')
        .leftJoin('concepts as c', 'c.id', 'ci.concept_id')
        .leftJoin('content_covers as cover', 'cover.content_item_id', 'ci.id')
        .leftJoin('content_versions as served', 'served.id', 'i.content_version_id')
        .leftJoin('content_versions as latest', (join) =>
          join
            .onRef('latest.content_item_id', '=', 'ci.id')
            .onRef('latest.version', '=', 'ci.published_version'),
        )
        .leftJoin('topics as t', (join) =>
          join.onRef('t.id', '=', 'bi.topic_id').onRef('t.user_id', '=', 'bi.user_id'),
        )
        .leftJoin('item_enrichments as e', (join) =>
          join.onRef('e.item_id', '=', 'i.id').onRef('e.user_id', '=', 'i.user_id'),
        )
        .select([
          'bi.position',
          'bi.kind',
          'bi.reason_code',
          'bi.reason_label',
          'i.id as item_id',
          'i.url',
          sql<string>`coalesce(latest.document->>'title', i.title)`.as('title'),
          'i.author',
          'i.published_at',
          'i.duration_seconds',
          's.id as source_id',
          's.name as source_name',
          's.type as source_type',
          'ci.id as content_id',
          'ci.type as content_type',
          'ci.difficulty as content_difficulty',
          'c.subject as content_subject',
          sql<number | null>`coalesce(latest.read_time_minutes, served.read_time_minutes)`.as(
            'read_time_minutes',
          ),
          sql<string | null>`coalesce(latest.document, served.document)->'body'->>'explanation'`.as(
            'explanation',
          ),
          sql<
            string | null
          >`coalesce(latest.document, served.document)->'body'->'sections'->0->>'body'`.as(
            'first_section_body',
          ),
          'cover.cover',
          sql`coalesce(latest.document, served.document)->'body'->'quickCheck'`.as('quick_check'),
          sql<string | null>`coalesce(latest.document, served.document)->'body'->>'keyIdea'`.as(
            'key_idea',
          ),
          't.id as topic_id',
          't.name as topic_name',
          'e.summary',
          'e.tags',
        ])
        .where('bi.user_id', '=', userId)
        .where('bi.batch_id', '=', batch.id)
        .orderBy('bi.position')
        .execute();

      const decisions = await latestDecisions(
        userId,
        batch.id,
        cards.map((row) => row.item_id),
      );
      const opened = await openedItemIds(userId, batch.id);
      const done = await doneItemIds(
        userId,
        cards.map((row) => row.item_id),
      );

      return {
        batch: {
          id: batch.id,
          batchDate: batch.batch_date,
          size: batch.size,
          generatedAt: batch.generated_at,
        },
        cards: cards.map((row): TodayCard => ({
          position: row.position,
          kind: row.kind,
          reason: { code: row.reason_code, label: row.reason_label },
          item: {
            id: row.item_id,
            url: row.url,
            title: row.title,
            author: row.author,
            publishedAt: row.published_at?.toISOString() ?? null,
            durationSeconds: row.duration_seconds,
          },
          ...originOf(row),
          topic:
            row.topic_id === null || row.topic_name === null
              ? null
              : { id: row.topic_id, name: row.topic_name },
          summary:
            row.summary ??
            readerTeaser({
              keyIdea: row.key_idea,
              explanation: row.explanation,
              firstSectionBody: row.first_section_body,
            }),
          tags: row.tags ?? [],
          decision: decisions.get(row.item_id) ?? null,
          opened: opened.has(row.item_id),
          done: done.has(row.item_id),
          revisit: revisitOf(row.kind, row.quick_check, row.key_idea),
        })),
      };
    },

    async followsSubjects(userId) {
      const subject = await db
        .selectFrom('user_subjects')
        .select('subject')
        .where('user_id', '=', userId)
        .limit(1)
        .executeTakeFirst();
      return subject !== undefined;
    },
  };
}
