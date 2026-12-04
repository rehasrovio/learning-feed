import {
  newId,
  QUARANTINE_DETAIL_MAX_CHARS,
  QUARANTINE_RAW_OUTPUT_MAX_CHARS,
  type Database,
  type QuarantineReason,
} from '@learning-feed/db';
import type { Enrichment } from '@learning-feed/shared';
import type { Kysely } from 'kysely';

/** Users read per query; lists are always paginated (AGENTS.md §9). */
export const USERS_PAGE_SIZE = 100;

/** One page of user ids, ordered by id; pass the last one as `afterId` for the next. */
export async function listUserIds(
  db: Kysely<Database>,
  afterId: string | null,
): Promise<{ readonly userIds: string[]; readonly nextAfterId: string | null }> {
  let query = db.selectFrom('users').select('id').orderBy('id').limit(USERS_PAGE_SIZE);
  if (afterId !== null) query = query.where('id', '>', afterId);
  const userIds = (await query.execute()).map((row) => row.id);
  const last = userIds.at(-1);
  return { userIds, nextAfterId: userIds.length === USERS_PAGE_SIZE && last ? last : null };
}

/** How many of the user's items were enriched at or after `since`. */
export async function countEnrichedSince(
  db: Kysely<Database>,
  userId: string,
  since: Date,
): Promise<number> {
  const row = await db
    .selectFrom('item_enrichments')
    .select((eb) => eb.fn.countAll<string>().as('count'))
    .where('user_id', '=', userId)
    .where('created_at', '>=', since)
    .executeTakeFirstOrThrow();
  return Number(row.count);
}

/**
 * Stores an item's enrichment. Returns `false`, storing nothing, when the item already
 * has one: the item id is the primary key and `ON CONFLICT DO NOTHING` keeps the first,
 * so overlapping runs never enrich an item twice.
 */
export async function saveEnrichment(
  db: Kysely<Database>,
  userId: string,
  enrichment: Enrichment,
): Promise<boolean> {
  const stored = await db
    .insertInto('item_enrichments')
    .values({
      item_id: enrichment.itemId,
      user_id: userId,
      summary: enrichment.summary,
      tags: [...enrichment.tags],
      method: enrichment.method,
      model: enrichment.model,
      created_at: new Date(enrichment.createdAt),
    })
    .onConflict((conflict) => conflict.column('item_id').doNothing())
    .returning('item_id')
    .executeTakeFirst();
  return stored !== undefined;
}

export interface QuarantinedAnswer {
  readonly userId: string;
  readonly itemId: string;
  readonly model: string;
  readonly reason: QuarantineReason;
  readonly detail: string;
  readonly rawOutput: string;
  readonly at: Date;
}

/** Keeps a model answer that failed validation, with why (AGENTS.md §15). */
export async function quarantineAnswer(
  db: Kysely<Database>,
  answer: QuarantinedAnswer,
): Promise<void> {
  await db
    .insertInto('enrichment_quarantine')
    .values({
      id: newId(),
      user_id: answer.userId,
      item_id: answer.itemId,
      model: answer.model,
      reason: answer.reason,
      detail: answer.detail.slice(0, QUARANTINE_DETAIL_MAX_CHARS),
      raw_output: answer.rawOutput.slice(0, QUARANTINE_RAW_OUTPUT_MAX_CHARS),
      created_at: answer.at,
    })
    .execute();
}
