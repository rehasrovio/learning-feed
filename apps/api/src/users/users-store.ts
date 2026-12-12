import { newId, type Database } from '@learning-feed/db';
import type { UserRole } from '@learning-feed/shared';
import type { Kysely } from 'kysely';
import { createAuditStore } from '../audit/audit-store.js';

/** A user's id, what they may do, and whether the account is blocked. */
export interface UserAccount {
  readonly id: string;
  readonly role: UserRole;
  /** A blocked account is refused on every request (LF-61). */
  readonly blocked: boolean;
}

/** Data access for `users`: resolves a signed-in email to its row, and deletes accounts. */
export interface UsersStore {
  /**
   * The user with this lower-cased email, creating the row (as a reader) on first use.
   * Idempotent and safe under concurrent first requests.
   */
  findOrCreateByEmail(email: string): Promise<UserAccount>;
  /**
   * Deletes the account and, through the foreign keys, every row that carries its
   * `user_id` (LF-61). Records `account.deleted` in the audit trail in the same
   * transaction; that record keeps no email.
   */
  deleteAccount(userId: string, occurredAt: Date): Promise<void>;
}

interface UserRow {
  readonly id: string;
  readonly role: UserRole;
  readonly blocked_at: Date | null;
}

const toAccount = ({ id, role, blocked_at }: UserRow): UserAccount => ({
  id,
  role,
  blocked: blocked_at !== null,
});

export function createUsersStore(db: Kysely<Database>): UsersStore {
  const find = async (email: string): Promise<UserRow | undefined> =>
    db
      .selectFrom('users')
      .select(['id', 'role', 'blocked_at'])
      .where('email', '=', email)
      .executeTakeFirst();

  return {
    async findOrCreateByEmail(email) {
      // Nearly every request finds the row, so read first and avoid a write per request.
      const existing = await find(email);
      if (existing !== undefined) return toAccount(existing);

      // The unique email decides a race between two first requests: the loser inserts
      // nothing and reads the winner's row.
      const inserted = await db
        .insertInto('users')
        .values({ id: newId(), email })
        .onConflict((conflict) => conflict.column('email').doNothing())
        .returning(['id', 'role', 'blocked_at'])
        .executeTakeFirst();
      if (inserted !== undefined) return toAccount(inserted);

      const winner = await find(email);
      if (winner === undefined) {
        throw new Error('A user row vanished between insert and read');
      }
      return toAccount(winner);
    },

    async deleteAccount(userId, occurredAt) {
      await db.transaction().execute(async (trx) => {
        await createAuditStore(trx).record({
          actorUserId: null,
          action: 'account.deleted',
          subjectType: 'user',
          subjectId: userId,
          occurredAt,
        });
        await trx.deleteFrom('users').where('id', '=', userId).execute();
      });
    },
  };
}
