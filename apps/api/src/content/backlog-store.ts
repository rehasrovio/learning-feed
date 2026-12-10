import { isUniqueViolation, newId, type Database } from '@learning-feed/db';
import {
  backlogItemSchema,
  type BacklogItem,
  type CreateBacklogItemRequest,
} from '@learning-feed/shared';
import { sql, type Kysely } from 'kysely';
import { ConflictError } from '../common/domain-errors.js';

/**
 * The concept backlog (LF-38): content items waiting for a draft, with the references
 * their draft must be grounded in. The collect-sources job reads the references.
 */
export interface BacklogStore {
  /**
   * Adds a card or lesson to write, creating the concept when the subject has none of
   * that name (case-insensitive). Throws `ConflictError` when the concept already has an
   * item of that type.
   */
  add(request: CreateBacklogItemRequest): Promise<BacklogItem>;
}

const ONE_ITEM_PER_TYPE = 'content_items_concept_type_unique';

export function createBacklogStore(db: Kysely<Database>): BacklogStore {
  return {
    async add(request) {
      try {
        return await db.transaction().execute(async (trx) => {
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
      } catch (error) {
        if (isUniqueViolation(error, ONE_ITEM_PER_TYPE)) {
          throw new ConflictError(`This concept already has a ${request.type}.`, {
            concept: [`Already has a ${request.type}`],
          });
        }
        throw error;
      }
    },
  };
}
