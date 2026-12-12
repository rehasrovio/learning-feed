import type { Database } from '@learning-feed/db';
import { createTestDatabase, insertTestUser } from '@learning-feed/db/testing';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { deleteOldRequestCounts } from './request-counts.js';

let db: Kysely<Database>;

beforeEach(async () => {
  db = await createTestDatabase();
});

afterEach(async () => {
  await db.destroy();
});

const silent = { log: () => undefined };

describe('deleteOldRequestCounts', () => {
  it('deletes counters older than a day and keeps the rest', async () => {
    const { id } = await insertTestUser(db, { email: 'reader@example.org' });
    const now = new Date('2026-12-13T12:00:00Z');
    await db
      .insertInto('request_counts')
      .values([
        { user_id: id, window_start: new Date('2026-12-12T11:59:00Z'), count: 3 },
        { user_id: id, window_start: new Date('2026-12-12T12:00:00Z'), count: 4 },
        { user_id: id, window_start: new Date('2026-12-13T11:59:00Z'), count: 5 },
      ])
      .execute();

    expect(await deleteOldRequestCounts(db, silent, now)).toBe(1);
    expect(await deleteOldRequestCounts(db, silent, now)).toBe(0);
    const kept = await db.selectFrom('request_counts').select('count').orderBy('count').execute();
    expect(kept.map((row) => row.count)).toEqual([4, 5]);
  });
});
