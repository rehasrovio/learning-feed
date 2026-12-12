import { addBacklogItem, type Database } from '@learning-feed/db';
import type { BacklogItem, CreateBacklogItemRequest } from '@learning-feed/shared';
import type { Kysely } from 'kysely';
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

export function createBacklogStore(db: Kysely<Database>): BacklogStore {
  return {
    async add(request) {
      const result = await addBacklogItem(db, request);
      if (!result.ok) {
        throw new ConflictError(`This concept already has a ${request.type}.`, {
          concept: [`Already has a ${request.type}`],
        });
      }
      return result.item;
    },
  };
}
