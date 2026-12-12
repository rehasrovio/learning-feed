import {
  backlogItemSchema,
  type BacklogItem,
  type CreateBacklogItemRequest,
} from '@learning-feed/shared';
import { sql, type Kysely } from 'kysely';
import { isUniqueViolation } from '../errors.js';
import { newId } from '../ids.js';
import type { Database } from '../schema.js';

/**
 * Adding to the concept backlog (LF-38), shared by the Studio's `POST /v1/studio/backlog`
 * and the jobs' bulk `content-backlog-import` (LF-52), so both create items the same way.
 */

export type AddBacklogItemResult =
  | { readonly ok: true; readonly item: BacklogItem }
  /** The concept already has an item of this type; nothing was written. */
  | { readonly ok: false; readonly reason: 'duplicate' };

const ONE_ITEM_PER_TYPE = 'content_items_concept_type_unique';

/**
 * Adds a card or lesson to write, with its references waiting to be collected. The
 * concept is created when the subject has none of that name (case-insensitive). One
 * transaction: a duplicate leaves no new concept or reference behind.
 */
export async function addBacklogItem(
  db: Kysely<Database>,
  request: CreateBacklogItemRequest,
): Promise<AddBacklogItemResult> {
  try {
    const item = await db.transaction().execute(async (trx) => {
      await trx
        .insertInto('concepts')
        .values({
          id: newId(),
          subject: request.subject,
          subtopic: request.subtopic,
          name: request.concept,
        })
        .onConflict((conflict) => conflict.expression(sql`subject, lower(name)`).doNothing())
        .execute();
      const concept = await trx
        .selectFrom('concepts')
        .select(['id', 'name'])
        .where('subject', '=', request.subject)
        .where(sql<string>`lower(name)`, '=', request.concept.toLowerCase())
        .executeTakeFirstOrThrow();

      const itemId = newId();
      await trx
        .insertInto('content_items')
        .values({
          id: itemId,
          type: request.type,
          concept_id: concept.id,
          difficulty: request.difficulty,
        })
        .execute();
      await trx
        .insertInto('content_references')
        .values(
          request.referenceUrls.map((url, index) => ({
            content_item_id: itemId,
            url,
            position: index + 1,
          })),
        )
        .execute();

      return backlogItemSchema.parse({
        itemId,
        conceptId: concept.id,
        subject: request.subject,
        concept: concept.name,
        type: request.type,
        difficulty: request.difficulty,
        references: request.referenceUrls.map((url) => ({ url, status: 'pending' })),
      });
    });
    return { ok: true, item };
  } catch (error) {
    if (isUniqueViolation(error, ONE_ITEM_PER_TYPE)) return { ok: false, reason: 'duplicate' };
    throw error;
  }
}
