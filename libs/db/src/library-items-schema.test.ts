import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { newId } from './ids.js';
import { migrateDown } from './migrator.js';
import type { Database } from './schema.js';
import {
  createTestDatabase,
  insertTestItem,
  insertTestPublishedContent,
  insertTestSource,
  insertTestUser,
  type TestPublishedContent,
} from './testing/index.js';

/** LF-45: library items in `items` (decision 0004) and followed subjects. */

let db: Kysely<Database>;
let userId: string;
let content: TestPublishedContent;

beforeEach(async () => {
  db = await createTestDatabase();
  userId = (await insertTestUser(db)).id;
  content = await insertTestPublishedContent(db, { subject: 'science' });
});

afterEach(async () => {
  await db.destroy();
});

function libraryItem(overrides: Record<string, unknown> = {}) {
  return db
    .insertInto('items')
    .values({
      id: newId(),
      user_id: userId,
      origin: 'library',
      content_item_id: content.contentItemId,
      content_version_id: content.versionId,
      title: 'Why seasons happen',
      fetched_at: new Date('2026-12-12T06:00:00Z'),
      ...overrides,
    })
    .execute();
}

describe('library items', () => {
  it('stores a user copy of published content with no source columns', async () => {
    await libraryItem();

    const row = await db
      .selectFrom('items')
      .selectAll()
      .where('origin', '=', 'library')
      .executeTakeFirstOrThrow();
    expect(row).toMatchObject({
      source_id: null,
      url: null,
      content_item_id: content.contentItemId,
    });
  });

  it('keeps existing source items valid, with origin source by default', async () => {
    const sourceId = (await insertTestSource(db, { userId })).id;

    const item = await insertTestItem(db, { userId, sourceId });

    expect(item.origin).toBe('source');
  });

  it('never serves the same content to a user twice', async () => {
    await libraryItem();

    await expect(libraryItem()).rejects.toThrow(/items_user_content_item_unique/);
  });

  it('serves the same content to two different users', async () => {
    await libraryItem();
    const otherUser = (await insertTestUser(db)).id;

    await expect(libraryItem({ user_id: otherUser })).resolves.toBeDefined();
  });

  it.each([
    ['a library row with a source link', { url: 'https://example.org/a' }],
    ['a library row without its version', { content_version_id: null }],
    ['a source row pointing at content', { origin: 'source' }],
  ])('refuses %s', async (_case, overrides) => {
    await expect(libraryItem(overrides)).rejects.toThrow(/items_origin_shape/);
  });

  it('refuses a version that belongs to other content', async () => {
    const other = await insertTestPublishedContent(db, { subject: 'science' });

    await expect(libraryItem({ content_version_id: other.versionId })).rejects.toThrow(
      /items_content_version_fk/,
    );
  });
});

describe('user_subjects', () => {
  it('stores each followed subject once per user', async () => {
    await db.insertInto('user_subjects').values({ user_id: userId, subject: 'science' }).execute();

    await expect(
      db.insertInto('user_subjects').values({ user_id: userId, subject: 'science' }).execute(),
    ).rejects.toThrow(/user_subjects_pkey/);
  });

  it('refuses a subject that does not exist', async () => {
    await expect(
      db
        .insertInto('user_subjects')
        // A string the type does not allow, as a bad request might send.
        .values({ user_id: userId, subject: 'astrology' as 'science' })
        .execute(),
    ).rejects.toThrow(/user_subjects_subject_fkey/);
  });

  it('goes with its user', async () => {
    await db.insertInto('user_subjects').values({ user_id: userId, subject: 'science' }).execute();

    await db.deleteFrom('users').where('id', '=', userId).execute();

    expect(await db.selectFrom('user_subjects').selectAll().execute()).toEqual([]);
  });
});

describe('rolling back LF-45', () => {
  it('removes library rows with their cards and keeps every source item', async () => {
    const sourceId = (await insertTestSource(db, { userId })).id;
    await insertTestItem(db, { userId, sourceId });
    await libraryItem();
    await db.insertInto('user_subjects').values({ user_id: userId, subject: 'science' }).execute();

    await migrateDown(db); // LF-73: answer

    await migrateDown(db); // LF-59: daily pace

    await migrateDown(db); // LF-62: content covers

    await migrateDown(db); // LF-61: open sign-in
    await migrateDown(db); // LF-19: the `unsave` interaction
    await migrateDown(db); // LF-46: the `done` interaction
    await migrateDown(db); // LF-45

    const { rows } = await sql<{ count: number }>`SELECT count(*)::int AS count FROM items`.execute(
      db,
    );
    expect(rows[0]?.count).toBe(1);
  });
});
