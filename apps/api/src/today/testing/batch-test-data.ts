import { newId, type Database } from '@learning-feed/db';
import { insertTestItem, insertTestSource, insertTestUser } from '@learning-feed/db/testing';
import type { InteractionType } from '@learning-feed/shared';
import type { Kysely } from 'kysely';
import type { createApp } from '../../app.js';
import { ALLOWED_EMAIL, sessionCookieFor } from '../../test-support.js';

/**
 * Test-only helpers for the Today and interactions routes: a stored batch as the daily
 * build would leave it, and a call through the whole app with a session.
 */

export interface CallOptions {
  /** The session's email; the allowed user by default, `null` for no session. */
  readonly email?: string | null;
  readonly body?: unknown;
  readonly rawBody?: string;
}

/** Calls the app with a session for `email`. */
export async function call(
  app: ReturnType<typeof createApp>,
  method: string,
  path: string,
  { email = ALLOWED_EMAIL, body, rawBody }: CallOptions = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (email !== null) headers['cookie'] = await sessionCookieFor({ email });
  const payload = rawBody ?? (body === undefined ? undefined : JSON.stringify(body));
  if (payload !== undefined) headers['content-type'] = 'application/json';
  return app.request(path, {
    method,
    headers,
    ...(payload === undefined ? {} : { body: payload }),
  });
}

/** The `users` row of `email`, created as the API would on the first request. */
export async function userIdFor(db: Kysely<Database>, email: string): Promise<string> {
  const existing = await db
    .selectFrom('users')
    .select('id')
    .where('email', '=', email)
    .executeTakeFirst();
  return existing?.id ?? (await insertTestUser(db, { email })).id;
}

export interface SeededBatch {
  readonly batchId: string;
  readonly sourceId: string;
  readonly topicId: string;
  /** Item ids in card order. */
  readonly itemIds: readonly string[];
}

export interface SeedBatchOptions {
  readonly userId: string;
  readonly batchDate: string;
  readonly cardCount?: number;
  /** Topic names are unique per user, so a second batch needs another name. */
  readonly topicName?: string;
}

/**
 * A batch of `cardCount` cards from one source "Systems Blog", the first card about the
 * topic `topicName` with an enrichment, the others without a topic or summary.
 */
export async function seedBatch(
  db: Kysely<Database>,
  { userId, batchDate, cardCount = 3, topicName = 'Distributed Systems' }: SeedBatchOptions,
): Promise<SeededBatch> {
  const sourceId = (await insertTestSource(db, { userId, name: 'Systems Blog' })).id;
  const topicId = newId();
  await db.insertInto('topics').values({ id: topicId, user_id: userId, name: topicName }).execute();

  const itemIds: string[] = [];
  for (let n = 1; n <= cardCount; n += 1) {
    const item = await insertTestItem(db, {
      userId,
      sourceId,
      title: `Post ${String(n)} of ${batchDate}`,
      publishedAt: new Date('2026-12-04T04:00:00Z'),
    });
    itemIds.push(item.id);
  }
  const firstItemId = itemIds[0];
  if (firstItemId !== undefined) {
    await db
      .insertInto('item_enrichments')
      .values({
        item_id: firstItemId,
        user_id: userId,
        summary: 'How consensus works.',
        tags: ['consensus'],
        method: 'ai',
        model: 'gemini-test',
      })
      .execute();
  }

  const batchId = newId();
  await db
    .insertInto('daily_batches')
    .values({
      id: batchId,
      user_id: userId,
      batch_date: batchDate,
      size: 10,
      generated_at: new Date('2026-12-04T06:05:00Z'),
    })
    .execute();
  await db
    .insertInto('batch_items')
    .values(
      itemIds.map((itemId, index) => ({
        user_id: userId,
        batch_id: batchId,
        position: index + 1,
        item_id: itemId,
        kind: 'article' as const,
        reason_code: index === 0 ? ('topic_match' as const) : ('fresh_from_source' as const),
        reason_label:
          index === 0 ? `About ${topicName}, one of your topics` : 'New from Systems Blog',
        topic_id: index === 0 ? topicId : null,
        score: 10 - index,
      })),
    )
    .execute();
  return { batchId, sourceId, topicId, itemIds };
}

export interface StoredAction {
  readonly userId: string;
  readonly itemId: string;
  readonly batchId: string | null;
  readonly type: InteractionType;
  readonly occurredAt: string;
}

/** Stores an action directly, as an earlier sync would have. */
export async function insertAction(db: Kysely<Database>, action: StoredAction): Promise<void> {
  await db
    .insertInto('interactions')
    .values({
      user_id: action.userId,
      id: newId(),
      item_id: action.itemId,
      batch_id: action.batchId,
      type: action.type,
      occurred_at: new Date(action.occurredAt),
      received_at: new Date(action.occurredAt),
    })
    .execute();
}
