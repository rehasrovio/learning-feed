import type { Database } from '@learning-feed/db';
import { createTestDatabase, insertTestUser } from '@learning-feed/db/testing';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { setAccountBlocked } from './block-user.js';

let db: Kysely<Database>;
const silent = { log: () => undefined };
const now = new Date('2026-12-13T10:00:00Z');

beforeEach(async () => {
  db = await createTestDatabase();
});

afterEach(async () => {
  await db.destroy();
});

const blockedAt = async (id: string) =>
  (await db.selectFrom('users').select('blocked_at').where('id', '=', id).executeTakeFirstOrThrow())
    .blocked_at;

describe('setAccountBlocked', () => {
  it('blocks and unblocks by email, with one audit record per change', async () => {
    const { id } = await insertTestUser(db, { email: 'spam@example.org' });

    expect(
      await setAccountBlocked(db, silent, { email: 'Spam@Example.org', blocked: true, now }),
    ).toBe(true);
    expect(
      await setAccountBlocked(db, silent, { email: 'spam@example.org', blocked: true, now }),
    ).toBe(true);
    expect(await blockedAt(id)).toEqual(now);
    await setAccountBlocked(db, silent, { email: 'spam@example.org', blocked: false, now });
    expect(await blockedAt(id)).toBeNull();

    const actions = await db
      .selectFrom('audit_events')
      .select(['action', 'subject_id'])
      .orderBy('action')
      .execute();
    expect(actions).toEqual([
      { action: 'account.blocked', subject_id: id },
      { action: 'account.unblocked', subject_id: id },
    ]);
  });

  it('says so when no account has the email', async () => {
    expect(
      await setAccountBlocked(db, silent, { email: 'nobody@example.org', blocked: true, now }),
    ).toBe(false);
  });
});
