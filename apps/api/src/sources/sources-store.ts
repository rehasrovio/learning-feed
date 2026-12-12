import { isUniqueViolation, type Database, type SourceRow } from '@learning-feed/db';
import { sql, type Kysely, type NotNull, type Transaction, type Updateable } from 'kysely';
import { ConflictError, InvalidInputError } from '../common/domain-errors.js';
import type { LatestFetch, Source, SourceActivity, SourcesStore } from './sources-service.js';

/** Postgres SQLSTATE for a foreign key violation (https://www.postgresql.org/docs/current/errcodes-appendix.html). */
const FOREIGN_KEY_VIOLATION = '23503';
/** The constraint that keeps a source's URL unique per user (LF-3 migration). */
const SOURCE_URL_UNIQUE = 'sources_user_url_unique';

const SOURCE_COLUMNS = [
  'id',
  'type',
  'name',
  'url',
  'weight',
  'muted',
  'created_at',
  'updated_at',
] as const;

function toSource(row: Pick<SourceRow, (typeof SOURCE_COLUMNS)[number]>): Source {
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    url: row.url,
    weight: row.weight,
    muted: row.muted,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Per-source counts of what came of its items, keyed by source id. */
interface OutcomeCounts {
  readonly shown: number;
  readonly saved: number;
  readonly skipped: number;
}

/**
 * Cards shown, items saved and items skipped for each source in `sourceIds`, since
 * `since`, in one query: the user's cards (by when their batch was built) and their save
 * and skip actions (by when they acted) are stacked into one list of events, each tagged
 * with its item's source, and counted per source. A card counts once per batch it was in;
 * a save or skip counts each item once, however often the action was repeated.
 */
async function loadOutcomeCounts(
  db: Kysely<Database>,
  { userId, sourceIds, since }: { userId: string; sourceIds: readonly string[]; since: Date },
): Promise<Map<string, OutcomeCounts>> {
  const cards = db
    .selectFrom('batch_items as card')
    .innerJoin('daily_batches as batch', (join) =>
      join.onRef('batch.id', '=', 'card.batch_id').onRef('batch.user_id', '=', 'card.user_id'),
    )
    .innerJoin('items as item', (join) =>
      join.onRef('item.id', '=', 'card.item_id').onRef('item.user_id', '=', 'card.user_id'),
    )
    .select(['item.source_id', sql<string>`'shown'`.as('event'), 'card.item_id'])
    .where('card.user_id', '=', userId)
    .where('item.source_id', 'in', sourceIds)
    .where('batch.generated_at', '>=', since);
  const actions = db
    .selectFrom('interactions as action')
    .innerJoin('items as item', (join) =>
      join.onRef('item.id', '=', 'action.item_id').onRef('item.user_id', '=', 'action.user_id'),
    )
    .select(['item.source_id', sql<string>`action.type`.as('event'), 'action.item_id'])
    .where('action.user_id', '=', userId)
    .where('item.source_id', 'in', sourceIds)
    .where('action.type', 'in', ['save', 'skip'])
    .where('action.occurred_at', '>=', since);

  const rows = await db
    .selectFrom(cards.unionAll(actions).as('event'))
    .select((eb) => [
      'event.source_id',
      eb.fn.countAll<string>().filterWhere('event.event', '=', 'shown').as('shown'),
      eb.fn
        .count<string>('event.item_id')
        .distinct()
        .filterWhere('event.event', '=', 'save')
        .as('saved'),
      eb.fn
        .count<string>('event.item_id')
        .distinct()
        .filterWhere('event.event', '=', 'skip')
        .as('skipped'),
    ])
    .groupBy('event.source_id')
    // Only source items match `sourceIds`, and every source item has a source.
    .$narrowType<{ source_id: NotNull }>()
    .execute();

  return new Map(
    rows.map((row): [string, OutcomeCounts] => [
      row.source_id,
      { shown: Number(row.shown), saved: Number(row.saved), skipped: Number(row.skipped) },
    ]),
  );
}

function isForeignKeyViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === FOREIGN_KEY_VIOLATION
  );
}

function unknownTopic(): InvalidInputError {
  const message = 'One of these topics does not exist.';
  return new InvalidInputError(message, { topicIds: [message] });
}

function alreadyFollowed(): ConflictError {
  const message = 'You already follow this source.';
  return new ConflictError(message, { url: [message] });
}

async function replaceTopics(
  trx: Transaction<Database>,
  { userId, sourceId, topicIds }: { userId: string; sourceId: string; topicIds: readonly string[] },
): Promise<void> {
  await trx
    .deleteFrom('source_topics')
    .where('user_id', '=', userId)
    .where('source_id', '=', sourceId)
    .execute();
  if (topicIds.length === 0) return;
  try {
    await trx
      .insertInto('source_topics')
      .values(
        topicIds.map((topicId) => ({ user_id: userId, source_id: sourceId, topic_id: topicId })),
      )
      .execute();
  } catch (error) {
    // The foreign key on (topic_id, user_id) refuses another user's topic as well as a missing one.
    if (isForeignKeyViolation(error)) throw unknownTopic();
    throw error;
  }
}

/**
 * `SourcesStore` on Postgres. Every query takes the owner's `userId` and filters by it, so
 * one user can never read or change another's sources.
 */
export function createSourcesStore(db: Kysely<Database>): SourcesStore {
  return {
    async listPage(userId, { before, limit }) {
      let query = db
        .selectFrom('sources')
        .select(SOURCE_COLUMNS)
        .where('user_id', '=', userId)
        .orderBy('id', 'desc')
        .limit(limit);
      if (before !== undefined) query = query.where('id', '<', before);
      const rows = await query.execute();
      return rows.map(toSource);
    },

    async insert(userId, source) {
      try {
        return await db.transaction().execute(async (trx) => {
          const row = await trx
            .insertInto('sources')
            .values({
              id: source.id,
              user_id: userId,
              type: source.type,
              name: source.name,
              url: source.url,
              weight: source.weight,
              muted: false,
              created_at: source.createdAt,
              updated_at: source.createdAt,
            })
            .returning(SOURCE_COLUMNS)
            .executeTakeFirstOrThrow();
          await replaceTopics(trx, { userId, sourceId: row.id, topicIds: source.topicIds });
          return toSource(row);
        });
      } catch (error) {
        if (isUniqueViolation(error, SOURCE_URL_UNIQUE)) throw alreadyFollowed();
        throw error;
      }
    },

    // A single UPDATE … WHERE id AND user_id (no read first), so concurrent edits cannot
    // interleave a check and a write.
    async update(userId, sourceId, { changes, updatedAt }) {
      const values: Updateable<Database['sources']> = { updated_at: updatedAt };
      if (changes.name !== undefined) values.name = changes.name;
      if (changes.weight !== undefined) values.weight = changes.weight;
      if (changes.muted !== undefined) values.muted = changes.muted;
      const { topicIds } = changes;

      return db.transaction().execute(async (trx) => {
        const row = await trx
          .updateTable('sources')
          .set(values)
          .where('id', '=', sourceId)
          .where('user_id', '=', userId)
          .returning(SOURCE_COLUMNS)
          .executeTakeFirst();
        if (row === undefined) return undefined;
        if (topicIds !== undefined) await replaceTopics(trx, { userId, sourceId, topicIds });
        return toSource(row);
      });
    },

    // Four queries for the whole page: topics, recent item counts, latest fetches, and
    // cards shown / saves / skips.
    async loadActivity(userId, { sourceIds, since }) {
      if (sourceIds.length === 0) return new Map();

      const [topicRows, countRows, fetchRows, outcomeCounts] = await Promise.all([
        db
          .selectFrom('source_topics')
          .select(['source_id', 'topic_id'])
          .where('user_id', '=', userId)
          .where('source_id', 'in', sourceIds)
          .orderBy('topic_id')
          .execute(),
        db
          .selectFrom('items')
          .select((eb) => ['source_id', eb.fn.countAll().as('item_count')])
          .where('user_id', '=', userId)
          .where('source_id', 'in', sourceIds)
          .where('fetched_at', '>=', since)
          .groupBy('source_id')
          .execute(),
        db
          .selectFrom('source_fetches')
          .distinctOn('source_id')
          .select(['source_id', 'finished_at', 'status', 'failure_reason', 'failure_message'])
          .where('user_id', '=', userId)
          .where('source_id', 'in', sourceIds)
          .orderBy('source_id')
          .orderBy('started_at', 'desc')
          .execute(),
        loadOutcomeCounts(db, { userId, sourceIds, since }),
      ]);

      const topicIdsBySource = new Map<string, string[]>();
      for (const { source_id, topic_id } of topicRows) {
        topicIdsBySource.set(source_id, [...(topicIdsBySource.get(source_id) ?? []), topic_id]);
      }
      const itemCountBySource = new Map(
        countRows.map((row) => [row.source_id, Number(row.item_count)]),
      );
      const latestFetchBySource = new Map(
        fetchRows.map((row): [string, LatestFetch] => [
          row.source_id,
          {
            finishedAt: row.finished_at,
            // The check constraint `source_fetches_failure_has_reason` gives every failed
            // fetch a reason, so the second test only narrows the type.
            failure:
              row.status === 'failed' && row.failure_reason !== null
                ? { reason: row.failure_reason, message: row.failure_message }
                : null,
          },
        ]),
      );

      return new Map(
        sourceIds.map((sourceId): [string, SourceActivity] => [
          sourceId,
          {
            topicIds: topicIdsBySource.get(sourceId) ?? [],
            recentItemCount: itemCountBySource.get(sourceId) ?? 0,
            shownCount: outcomeCounts.get(sourceId)?.shown ?? 0,
            savedCount: outcomeCounts.get(sourceId)?.saved ?? 0,
            skippedCount: outcomeCounts.get(sourceId)?.skipped ?? 0,
            latestFetch: latestFetchBySource.get(sourceId) ?? null,
          },
        ]),
      );
    },
  };
}
