import { isUniqueViolation, type Database, type SourceRow } from '@learning-feed/db';
import type { Kysely, Transaction, Updateable } from 'kysely';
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

    // Three queries for the whole page: topics, recent item counts and latest fetches.
    async loadActivity(userId, { sourceIds, itemsSince }) {
      if (sourceIds.length === 0) return new Map();

      const [topicRows, countRows, fetchRows] = await Promise.all([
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
          .where('fetched_at', '>=', itemsSince)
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
            latestFetch: latestFetchBySource.get(sourceId) ?? null,
          },
        ]),
      );
    },
  };
}
