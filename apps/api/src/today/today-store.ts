import type { Database } from '@learning-feed/db';
import type { LocalDate, TodayCard } from '@learning-feed/shared';
import type { Kysely, NotNull } from 'kysely';
import type { StoredTodayBatch, TodayStore } from './today-service.js';

type Decision = NonNullable<TodayCard['decision']>;

/** `TodayStore` on Postgres. Every query filters on `user_id`. */
export function createTodayStore(db: Kysely<Database>): TodayStore {
  /** The latest save or skip per card of the batch (later `occurred_at`, then later receipt). */
  async function latestDecisions(userId: string, batchId: string): Promise<Map<string, Decision>> {
    const rows = await db
      .selectFrom('interactions')
      .distinctOn('item_id')
      .select(['item_id', 'type'])
      .where('user_id', '=', userId)
      .where('batch_id', '=', batchId)
      .where('type', 'in', ['save', 'skip'])
      .orderBy('item_id')
      .orderBy('occurred_at', 'desc')
      .orderBy('received_at', 'desc')
      .orderBy('id', 'desc')
      .execute();
    const decisions = new Map<string, Decision>();
    for (const row of rows) {
      if (row.type === 'save' || row.type === 'skip') decisions.set(row.item_id, row.type);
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
        .innerJoin('sources as s', (join) =>
          join.onRef('s.id', '=', 'i.source_id').onRef('s.user_id', '=', 'i.user_id'),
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
          'i.title',
          'i.author',
          'i.published_at',
          'i.duration_seconds',
          's.id as source_id',
          's.name as source_name',
          's.type as source_type',
          't.id as topic_id',
          't.name as topic_name',
          'e.summary',
          'e.tags',
        ])
        .where('bi.user_id', '=', userId)
        .where('bi.batch_id', '=', batch.id)
        // Joined to its source, so a source item, whose link the database requires.
        .$narrowType<{ url: NotNull }>()
        .orderBy('bi.position')
        .execute();

      const decisions = await latestDecisions(userId, batch.id);
      const opened = await openedItemIds(userId, batch.id);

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
          source: { id: row.source_id, name: row.source_name, type: row.source_type },
          topic:
            row.topic_id === null || row.topic_name === null
              ? null
              : { id: row.topic_id, name: row.topic_name },
          summary: row.summary,
          tags: row.tags ?? [],
          decision: decisions.get(row.item_id) ?? null,
          opened: opened.has(row.item_id),
        })),
      };
    },

    async hasSources(userId) {
      const row = await db
        .selectFrom('sources')
        .select('id')
        .where('user_id', '=', userId)
        .limit(1)
        .executeTakeFirst();
      return row !== undefined;
    },
  };
}
