import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { migrateDown } from './migrator.js';
import type { Database } from './schema.js';
import { newId } from './ids.js';
import { createTestDatabase, insertTestPublishedContent, insertTestUser } from './testing/index.js';

/**
 * `interactions.type` accepts `done` (LF-46), `unsave` (LF-19) and `answer` (LF-73). Rolling either back keeps
 * the rows it holds and refuses new ones.
 */

let db: Kysely<Database>;

beforeEach(async () => {
  db = await createTestDatabase();
});

afterEach(async () => {
  await db.destroy();
});

/** One interaction of `type` on a user's copy of a published card. */
async function insertInteraction(type: string): Promise<void> {
  const { id: userId } = await insertTestUser(db);
  const content = await insertTestPublishedContent(db, { subject: 'science' });
  const itemId = newId();
  await db
    .insertInto('items')
    .values({
      id: itemId,
      user_id: userId,
      origin: 'library',
      content_item_id: content.contentItemId,
      content_version_id: content.versionId,
      title: 'A card',
      fetched_at: new Date(),
    })
    .execute();
  // Raw SQL: the typed column accepts only the known types, and this test needs others.
  await sql`
    INSERT INTO interactions (id, user_id, item_id, type, occurred_at, received_at)
    VALUES (${newId()}, ${userId}, ${itemId}, ${type}, now(), now())`.execute(db);
}

async function countOf(type: string): Promise<number> {
  const { rows } = await sql<{ count: number }>`
    SELECT count(*)::int AS count FROM interactions WHERE type = ${type}`.execute(db);
  return rows[0]?.count ?? 0;
}

describe('the unsave and done interactions', () => {
  it('rolling back LF-19 keeps unsave rows, refuses new ones, and still accepts done', async () => {
    await insertInteraction('unsave');

    await migrateDown(db); // LF-73: answer

    await migrateDown(db); // LF-59: daily pace

    await migrateDown(db); // LF-62: content covers

    await migrateDown(db); // LF-61: open sign-in
    await migrateDown(db);

    expect(await countOf('unsave')).toBe(1);
    await expect(insertInteraction('unsave')).rejects.toThrow(/interactions_type_known/);
    await insertInteraction('done');
  });

  it('rolling back LF-46 too keeps done rows and refuses new ones', async () => {
    await insertInteraction('done');

    await migrateDown(db); // LF-73: answer

    await migrateDown(db); // LF-59: daily pace

    await migrateDown(db); // LF-62: content covers

    await migrateDown(db); // LF-61: open sign-in
    await migrateDown(db);
    await migrateDown(db);

    expect(await countOf('done')).toBe(1);
    await expect(insertInteraction('done')).rejects.toThrow(/interactions_type_known/);
  });

  it('rolling back LF-73 keeps answer rows, refuses new ones, and still accepts unsave', async () => {
    await insertInteraction('answer');

    await migrateDown(db); // LF-73: answer

    expect(await countOf('answer')).toBe(1);
    await expect(insertInteraction('answer')).rejects.toThrow(/interactions_type_known/);
    await insertInteraction('unsave');
  });

  it('still refuses an unknown type', async () => {
    await expect(insertInteraction('like')).rejects.toThrow(/interactions_type_known/);
  });
});
