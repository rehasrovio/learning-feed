import { isUniqueViolation, newId, type Database, type SourceRow } from '@learning-feed/db';
import { FETCH_ERROR_MAX_CHARS, type SourceType, type SourceView } from '@learning-feed/shared';
import type { Kysely, Transaction, Updateable } from 'kysely';
import { ConflictError, InvalidInputError } from '../common/domain-errors.js';

/**
 * Database access for the Sources feature, and nothing else: every query takes the
 * owner's `userId` and filters by it, so one user can never read or change another's
 * sources. Business rules live in `sources-service.ts`.
 */

/** Postgres SQLSTATE for a foreign key violation (https://www.postgresql.org/docs/current/errcodes-appendix.html). */
const FOREIGN_KEY_VIOLATION = '23503';
const SOURCE_URL_UNIQUE = 'sources_user_url_unique';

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

export interface SourcePageQuery {
  readonly userId: string;
  /** Only sources with a smaller (older) id; `null` for the first page. */
  readonly beforeId: string | null;
  readonly limit: number;
}

/** Up to `limit` of the user's sources, newest first. */
export async function selectSourcePage(
  db: Kysely<Database>,
  { userId, beforeId, limit }: SourcePageQuery,
): Promise<SourceRow[]> {
  let query = db
    .selectFrom('sources')
    .selectAll()
    .where('user_id', '=', userId)
    .orderBy('id', 'desc')
    .limit(limit);
  if (beforeId !== null) query = query.where('id', '<', beforeId);
  return query.execute();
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

export interface NewSource {
  readonly userId: string;
  readonly type: SourceType;
  readonly name: string;
  readonly url: string;
  readonly weight: number;
  readonly topicIds: readonly string[];
  readonly now: Date;
}

/**
 * Inserts a source and its topics in one transaction. Throws `ConflictError` when the user
 * already has a source with this URL, `InvalidInputError` for a topic that is not theirs.
 */
export async function insertSource(db: Kysely<Database>, source: NewSource): Promise<SourceRow> {
  try {
    return await db.transaction().execute(async (trx) => {
      const row = await trx
        .insertInto('sources')
        .values({
          id: newId(),
          user_id: source.userId,
          type: source.type,
          name: source.name,
          url: source.url,
          weight: source.weight,
          muted: false,
          created_at: source.now,
          updated_at: source.now,
        })
        .returningAll()
        .executeTakeFirstOrThrow();
      await replaceTopics(trx, {
        userId: source.userId,
        sourceId: row.id,
        topicIds: source.topicIds,
      });
      return row;
    });
  } catch (error) {
    if (isUniqueViolation(error, SOURCE_URL_UNIQUE)) {
      const message = 'You already follow this source.';
      throw new ConflictError(message, { url: [message] });
    }
    throw error;
  }
}

export interface SourceChanges {
  readonly name?: string | undefined;
  readonly weight?: number | undefined;
  readonly muted?: boolean | undefined;
  readonly topicIds?: readonly string[] | undefined;
}

/**
 * Applies `changes` to one of the user's sources in a single statement (no read first),
 * so concurrent edits cannot interleave a check and a write. Returns `null` when the user
 * has no source with that id, which includes another user's source.
 */
export async function updateSource(
  db: Kysely<Database>,
  {
    userId,
    sourceId,
    changes,
    now,
  }: { userId: string; sourceId: string; changes: SourceChanges; now: Date },
): Promise<SourceRow | null> {
  const values: Updateable<Database['sources']> = { updated_at: now };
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
      .returningAll()
      .executeTakeFirst();
    if (row === undefined) return null;
    if (topicIds !== undefined) await replaceTopics(trx, { userId, sourceId, topicIds });
    return row;
  });
}

/** Text shown for a failed fetch that recorded no message of its own. */
const FAILURE_REASON_TEXT: Readonly<Record<string, string>> = {
  timeout: 'Timed out',
  network: 'Could not connect',
  http_status: 'The site answered with an error',
  too_large: 'The feed was too large',
  invalid_feed: 'The feed could not be read',
  cancelled: 'The fetch was cancelled',
  unexpected: 'Something went wrong',
};

function fetchErrorText(reason: string | null, message: string | null): string {
  const text = message ?? (reason === null ? null : FAILURE_REASON_TEXT[reason]) ?? 'Fetch failed';
  return text.length > FETCH_ERROR_MAX_CHARS ? text.slice(0, FETCH_ERROR_MAX_CHARS) : text;
}

/**
 * The API view of `rows`, in the same order: topics, items fetched since `itemsSince`, and
 * the latest fetch of each. Three queries for the whole page, never one per source.
 */
export async function loadSourceViews(
  db: Kysely<Database>,
  { userId, rows, itemsSince }: { userId: string; rows: readonly SourceRow[]; itemsSince: Date },
): Promise<SourceView[]> {
  const ids = rows.map((row) => row.id);
  if (ids.length === 0) return [];

  const [topicRows, countRows, fetchRows] = await Promise.all([
    db
      .selectFrom('source_topics')
      .select(['source_id', 'topic_id'])
      .where('user_id', '=', userId)
      .where('source_id', 'in', ids)
      .orderBy('topic_id')
      .execute(),
    db
      .selectFrom('items')
      .select((eb) => ['source_id', eb.fn.countAll().as('item_count')])
      .where('user_id', '=', userId)
      .where('source_id', 'in', ids)
      .where('fetched_at', '>=', itemsSince)
      .groupBy('source_id')
      .execute(),
    db
      .selectFrom('source_fetches')
      .distinctOn('source_id')
      .select(['source_id', 'finished_at', 'status', 'failure_reason', 'failure_message'])
      .where('user_id', '=', userId)
      .where('source_id', 'in', ids)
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
  const latestFetchBySource = new Map(fetchRows.map((row) => [row.source_id, row]));

  return rows.map((row) => {
    const latestFetch = latestFetchBySource.get(row.id);
    return {
      id: row.id,
      type: row.type,
      name: row.name,
      url: row.url,
      weight: row.weight,
      muted: row.muted,
      topicIds: topicIdsBySource.get(row.id) ?? [],
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
      stats: {
        itemsLast30Days: itemCountBySource.get(row.id) ?? 0,
        // Interactions are not stored yet (LF-5), so saves cannot be counted.
        savedLast30Days: null,
        lastFetchedAt: latestFetch?.finished_at.toISOString() ?? null,
        lastFetchError:
          latestFetch?.status === 'failed'
            ? fetchErrorText(latestFetch.failure_reason, latestFetch.failure_message)
            : null,
      },
    };
  });
}
