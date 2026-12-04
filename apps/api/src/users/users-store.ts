import { newId, type Database } from '@learning-feed/db';
import type { Kysely } from 'kysely';

/** Data access for `users`: resolves a signed-in email to its row. */
export interface UsersStore {
  /**
   * The id of the user with this lower-cased email, creating the row on first use.
   * Idempotent and safe under concurrent first requests.
   */
  findOrCreateIdByEmail(email: string): Promise<string>;
}

export function createUsersStore(db: Kysely<Database>): UsersStore {
  const findId = async (email: string) =>
    (await db.selectFrom('users').select('id').where('email', '=', email).executeTakeFirst())?.id;

  return {
    async findOrCreateIdByEmail(email) {
      // Nearly every request finds the row, so read first and avoid a write per request.
      const existingId = await findId(email);
      if (existingId !== undefined) return existingId;

      // The unique email decides a race between two first requests: the loser inserts
      // nothing and reads the winner's row.
      const inserted = await db
        .insertInto('users')
        .values({ id: newId(), email })
        .onConflict((conflict) => conflict.column('email').doNothing())
        .returning('id')
        .executeTakeFirst();
      if (inserted !== undefined) return inserted.id;

      const winnerId = await findId(email);
      if (winnerId === undefined) {
        throw new Error('A user row vanished between insert and read');
      }
      return winnerId;
    },
  };
}
