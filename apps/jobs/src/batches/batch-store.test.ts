import type { Database } from '@learning-feed/db';
import { createTestDatabase, insertTestUser } from '@learning-feed/db/testing';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listBatchUsers } from './batch-store.js';

let db: Kysely<Database>;

beforeEach(async () => {
  db = await createTestDatabase();
});

afterEach(async () => {
  await db.destroy();
});

describe('listBatchUsers', () => {
  it('leaves blocked accounts out, so they get no batches (LF-61)', async () => {
    const active = await insertTestUser(db, { email: 'active@example.org' });
    const blocked = await insertTestUser(db, { email: 'blocked@example.org' });
    await db
      .updateTable('users')
      .set({ blocked_at: new Date('2026-12-13T09:00:00Z') })
      .where('id', '=', blocked.id)
      .execute();

    const { users } = await listBatchUsers(db, null);

    expect(users.map((user) => user.id)).toEqual([active.id]);
  });
});
