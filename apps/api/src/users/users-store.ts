import { newId, type Database } from '@learning-feed/db';
import type { UserRole } from '@learning-feed/shared';
import type { Kysely } from 'kysely';

/** A user's id and what they may do. */
export interface UserAccount {
  readonly id: string;
  readonly role: UserRole;
}

/** Data access for `users`: resolves a signed-in email to its row. */
export interface UsersStore {
  /**
   * The user with this lower-cased email, creating the row (as a reader) on first use.
   * Idempotent and safe under concurrent first requests.
   */
  findOrCreateByEmail(email: string): Promise<UserAccount>;
}

export function createUsersStore(db: Kysely<Database>): UsersStore {
  const find = async (email: string): Promise<UserAccount | undefined> =>
    db.selectFrom('users').select(['id', 'role']).where('email', '=', email).executeTakeFirst();

  return {
    async findOrCreateByEmail(email) {
      // Nearly every request finds the row, so read first and avoid a write per request.
      const existing = await find(email);
      if (existing !== undefined) return existing;

      // The unique email decides a race between two first requests: the loser inserts
      // nothing and reads the winner's row.
      const inserted = await db
        .insertInto('users')
        .values({ id: newId(), email })
        .onConflict((conflict) => conflict.column('email').doNothing())
        .returning(['id', 'role'])
        .executeTakeFirst();
      if (inserted !== undefined) return inserted;

      const winner = await find(email);
      if (winner === undefined) {
        throw new Error('A user row vanished between insert and read');
      }
      return winner;
    },
  };
}
