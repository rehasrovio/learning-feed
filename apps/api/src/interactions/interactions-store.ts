import type { Database } from '@learning-feed/db';
import type { Kysely } from 'kysely';
import type { InteractionsStore } from './interactions-service.js';

/**
 * `InteractionsStore` on Postgres. Every query filters on `user_id`. The lists it reads
 * are bounded by the request: at most `INTERACTIONS_PER_REQUEST_MAX` items, and at most
 * that many batches of at most 30 cards each.
 */
export function createInteractionsStore(db: Kysely<Database>): InteractionsStore {
  return {
    async findOwnItemIds(userId, itemIds) {
      if (itemIds.length === 0) return new Set();
      const rows = await db
        .selectFrom('items')
        .select('id')
        .where('user_id', '=', userId)
        .where('id', 'in', [...itemIds])
        .execute();
      return new Set(rows.map((row) => row.id));
    },

    async findOwnCards(userId, batchIds) {
      if (batchIds.length === 0) return [];
      const rows = await db
        .selectFrom('batch_items')
        .select(['batch_id', 'item_id'])
        .where('user_id', '=', userId)
        .where('batch_id', 'in', [...batchIds])
        .execute();
      return rows.map((row) => ({ batchId: row.batch_id, itemId: row.item_id }));
    },

    async insertNew(userId, interactions) {
      if (interactions.length === 0) return new Set();
      // The key is (user_id, id): an id this user already sent is skipped, so a retried
      // sync stores nothing twice, and the first version of an action is kept.
      const rows = await db
        .insertInto('interactions')
        .values(
          interactions.map((action) => ({
            user_id: userId,
            id: action.id,
            item_id: action.itemId,
            batch_id: action.batchId,
            type: action.type,
            occurred_at: action.occurredAt,
            received_at: action.receivedAt,
          })),
        )
        .onConflict((conflict) => conflict.columns(['user_id', 'id']).doNothing())
        .returning('id')
        .execute();
      return new Set(rows.map((row) => row.id));
    },
  };
}
