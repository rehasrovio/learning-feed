import { newId, type Database } from '@learning-feed/db';
import type { Kysely } from 'kysely';
import type { Logger } from '../observability/logger.js';

/**
 * Blocks or unblocks the account with this email (LF-61), recording `account.blocked` or
 * `account.unblocked` in the audit trail in the same transaction. A blocked account is
 * refused on every API request and gets no batches; its data is kept. Idempotent: blocking
 * a blocked account keeps the first time. Returns false when no account has the email.
 */
export async function setAccountBlocked(
  db: Kysely<Database>,
  logger: Logger,
  {
    email,
    blocked,
    now,
  }: { readonly email: string; readonly blocked: boolean; readonly now: Date },
): Promise<boolean> {
  const normalised = email.trim().toLowerCase();
  const userId = await db.transaction().execute(async (trx) => {
    const user = await trx
      .selectFrom('users')
      .select(['id', 'blocked_at'])
      .where('email', '=', normalised)
      .forUpdate()
      .executeTakeFirst();
    if (user === undefined) return null;
    if ((user.blocked_at !== null) === blocked) return user.id;
    await trx
      .updateTable('users')
      .set({ blocked_at: blocked ? now : null })
      .where('id', '=', user.id)
      .execute();
    await trx
      .insertInto('audit_events')
      .values({
        id: newId(),
        actor_user_id: null,
        action: blocked ? 'account.blocked' : 'account.unblocked',
        subject_type: 'user',
        subject_id: user.id,
        occurred_at: now,
      })
      .execute();
    return user.id;
  });
  if (userId === null) {
    logger.log('warn', 'account.not_found', {});
    return false;
  }
  logger.log('info', blocked ? 'account.blocked' : 'account.unblocked', { userId });
  return true;
}
