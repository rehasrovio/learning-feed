import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isUniqueViolation } from './errors.js';
import { newId } from './ids.js';
import { migrateDown, migrateToLatest } from './migrator.js';
import type { Database, NewBatchItemRow, NewInteractionRow } from './schema.js';
import {
  createTestDatabase,
  insertTestItem,
  insertTestSource,
  insertTestUser,
} from './testing/index.js';

/** Tests of the LF-5 tables: user settings, daily batches, their cards and interactions. */

const BUILT_AT = new Date('2026-12-04T06:05:00Z');

function insertItem(db: Kysely<Database>, userId: string, sourceId: string) {
  return insertTestItem(db, { userId, sourceId });
}

async function insertBatch(db: Kysely<Database>, userId: string, batchDate = '2026-12-04') {
  return db
    .insertInto('daily_batches')
    .values({
      id: newId(),
      user_id: userId,
      batch_date: batchDate,
      size: 10,
      generated_at: BUILT_AT,
    })
    .returningAll()
    .executeTakeFirstOrThrow();
}

function card(
  owner: { userId: string; batchId: string; itemId: string },
  overrides: Partial<NewBatchItemRow> = {},
): NewBatchItemRow {
  return {
    user_id: owner.userId,
    batch_id: owner.batchId,
    item_id: owner.itemId,
    position: 1,
    kind: 'article',
    reason_code: 'fresh_from_source',
    reason_label: 'New from Source',
    topic_id: null,
    score: 2.5,
    ...overrides,
  };
}

function interaction(
  owner: { userId: string; itemId: string; batchId: string | null },
  overrides: Partial<NewInteractionRow> = {},
): NewInteractionRow {
  return {
    user_id: owner.userId,
    id: newId(),
    item_id: owner.itemId,
    batch_id: owner.batchId,
    type: 'save',
    occurred_at: new Date('2026-12-04T08:00:00Z'),
    received_at: new Date('2026-12-04T08:00:01Z'),
    ...overrides,
  };
}

describe('daily batch schema', () => {
  let db: Kysely<Database>;
  let userId: string;
  let sourceId: string;
  let itemId: string;

  beforeEach(async () => {
    db = await createTestDatabase();
    userId = (await insertTestUser(db)).id;
    sourceId = (await insertTestSource(db, { userId })).id;
    itemId = (await insertItem(db, userId, sourceId)).id;
  });

  afterEach(async () => {
    await db.destroy();
  });

  describe('user settings', () => {
    it('default to a 10-minute pace (the older size 20) at 07:00 UTC', async () => {
      const user = await db
        .selectFrom('users')
        .select(['pace_minutes', 'batch_size', 'refresh_minute_of_day', 'time_zone'])
        .where('id', '=', userId)
        .executeTakeFirstOrThrow();

      expect(user).toEqual({
        pace_minutes: 10,
        batch_size: 20,
        refresh_minute_of_day: 420,
        time_zone: 'UTC',
      });
    });

    it('map each existing batch size to its pace when the pace arrives (LF-59)', async () => {
      await migrateDown(db); // LF-73: answer
      await migrateDown(db); // LF-59: daily pace
      const sizes = [10, 20, 30] as const;
      const ids = [userId, (await insertTestUser(db)).id, (await insertTestUser(db)).id];
      for (const [index, id] of ids.entries()) {
        await sql`UPDATE users SET batch_size = ${sizes[index]} WHERE id = ${id}`.execute(db);
      }

      await migrateToLatest(db);

      const rows = await db
        .selectFrom('users')
        .select(['id', 'pace_minutes'])
        .where('id', 'in', ids)
        .execute();
      expect(ids.map((id) => rows.find((row) => row.id === id)?.pace_minutes)).toEqual([5, 10, 15]);
    });

    it.each([
      [{ batch_size: 15 as 10 }, /users_batch_size_known/],
      [{ pace_minutes: 7 as 5 }, /users_pace_minutes_known/],
      [{ refresh_minute_of_day: 1440 }, /users_refresh_minute_range/],
      [{ time_zone: '' }, /users_time_zone_length/],
    ])('refuses %j', async (change, constraint) => {
      await expect(
        db.updateTable('users').set(change).where('id', '=', userId).execute(),
      ).rejects.toThrow(constraint);
    });
  });

  describe('daily_batches', () => {
    it('reads the batch date back as the same YYYY-MM-DD text, not a shifted Date', async () => {
      const batch = await insertBatch(db, userId, '2026-12-31');

      expect(batch.batch_date).toBe('2026-12-31');
    });

    it('allows one batch per user per day', async () => {
      await insertBatch(db, userId);
      const error: unknown = await insertBatch(db, userId).catch((caught: unknown) => caught);

      expect(isUniqueViolation(error, 'daily_batches_user_date_unique')).toBe(true);
    });

    it('lets another user and another day each have their own batch', async () => {
      const otherUserId = (await insertTestUser(db)).id;

      await insertBatch(db, userId, '2026-12-04');
      await insertBatch(db, userId, '2026-12-05');
      await insertBatch(db, otherUserId, '2026-12-04');

      expect(await db.selectFrom('daily_batches').select('id').execute()).toHaveLength(3);
    });

    it('refuses a size other than 10, 20 or 30', async () => {
      await expect(
        db
          .insertInto('daily_batches')
          .values({
            id: newId(),
            user_id: userId,
            batch_date: '2026-12-04',
            size: 25 as 20,
            generated_at: BUILT_AT,
          })
          .execute(),
      ).rejects.toThrow(/daily_batches_size_known/);
    });
  });

  describe('batch_items', () => {
    it('refuses the same item twice in one batch, and the same position twice', async () => {
      const batchId = (await insertBatch(db, userId)).id;
      const secondItemId = (await insertItem(db, userId, sourceId)).id;
      await db.insertInto('batch_items').values(card({ userId, batchId, itemId })).execute();

      await expect(
        db
          .insertInto('batch_items')
          .values(card({ userId, batchId, itemId }, { position: 2 }))
          .execute(),
      ).rejects.toThrow(/batch_items_batch_item_unique/);
      await expect(
        db
          .insertInto('batch_items')
          .values(card({ userId, batchId, itemId: secondItemId }))
          .execute(),
      ).rejects.toThrow(/batch_items_pkey/);
    });

    it("refuses a card that points at another user's item", async () => {
      const otherUserId = (await insertTestUser(db)).id;
      const otherSourceId = (await insertTestSource(db, { userId: otherUserId })).id;
      const othersItemId = (await insertItem(db, otherUserId, otherSourceId)).id;
      const batchId = (await insertBatch(db, userId)).id;

      await expect(
        db
          .insertInto('batch_items')
          .values(card({ userId, batchId, itemId: othersItemId }))
          .execute(),
      ).rejects.toThrow(/batch_items_item_fk/);
    });

    it.each([
      [{ position: 31 }, /batch_items_position_range/],
      [{ reason_label: 'x'.repeat(121) }, /batch_items_reason_label_length/],
      [{ reason_code: 'because' as 'topic_match' }, /batch_items_reason_code_known/],
      [{ score: -1 }, /batch_items_score_not_negative/],
    ])('refuses %j', async (overrides, constraint) => {
      const batchId = (await insertBatch(db, userId)).id;

      await expect(
        db.insertInto('batch_items').values(card({ userId, batchId, itemId }, overrides)).execute(),
      ).rejects.toThrow(constraint);
    });

    it('keeps the card but clears its chip when the topic is deleted', async () => {
      const topicId = (
        await db
          .insertInto('topics')
          .values({ id: newId(), user_id: userId, name: 'Rust' })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
      const batchId = (await insertBatch(db, userId)).id;
      await db
        .insertInto('batch_items')
        .values(card({ userId, batchId, itemId }, { topic_id: topicId }))
        .execute();

      await db.deleteFrom('topics').where('id', '=', topicId).execute();

      const kept = await db.selectFrom('batch_items').selectAll().executeTakeFirstOrThrow();
      expect(kept).toMatchObject({ user_id: userId, item_id: itemId, topic_id: null });
    });
  });

  describe('interactions', () => {
    let batchId: string;

    beforeEach(async () => {
      batchId = (await insertBatch(db, userId)).id;
      await db.insertInto('batch_items').values(card({ userId, batchId, itemId })).execute();
    });

    it('stores one action per client id per user', async () => {
      const first = interaction({ userId, itemId, batchId });
      await db.insertInto('interactions').values(first).execute();

      await expect(db.insertInto('interactions').values(first).execute()).rejects.toThrow(
        /interactions_pkey/,
      );
    });

    it('lets two users use the same client id without touching each other', async () => {
      const otherUserId = (await insertTestUser(db)).id;
      const otherSourceId = (await insertTestSource(db, { userId: otherUserId })).id;
      const othersItemId = (await insertItem(db, otherUserId, otherSourceId)).id;
      const sharedId = newId();

      await db
        .insertInto('interactions')
        .values(interaction({ userId, itemId, batchId }, { id: sharedId }))
        .execute();
      await db
        .insertInto('interactions')
        .values(
          interaction(
            { userId: otherUserId, itemId: othersItemId, batchId: null },
            { id: sharedId },
          ),
        )
        .execute();

      expect(await db.selectFrom('interactions').select('user_id').execute()).toHaveLength(2);
    });

    it('refuses an action on a batch card that is not in that batch', async () => {
      const notInBatchId = (await insertItem(db, userId, sourceId)).id;

      await expect(
        db
          .insertInto('interactions')
          .values(interaction({ userId, itemId: notInBatchId, batchId }))
          .execute(),
      ).rejects.toThrow(/interactions_batch_card_fk/);
    });

    it("refuses an action on another user's item", async () => {
      const otherUserId = (await insertTestUser(db)).id;

      await expect(
        db
          .insertInto('interactions')
          .values(interaction({ userId: otherUserId, itemId, batchId: null }))
          .execute(),
      ).rejects.toThrow(/interactions_item_fk/);
    });

    it('refuses an action that happened after it was received', async () => {
      await expect(
        db
          .insertInto('interactions')
          .values(
            interaction(
              { userId, itemId, batchId },
              {
                occurred_at: new Date('2026-12-04T09:00:00Z'),
                received_at: new Date('2026-12-04T08:00:00Z'),
              },
            ),
          )
          .execute(),
      ).rejects.toThrow(/interactions_not_in_future/);
    });

    it('go, with batches and cards, when their user is deleted', async () => {
      await db
        .insertInto('interactions')
        .values(interaction({ userId, itemId, batchId }))
        .execute();

      await db.deleteFrom('users').where('id', '=', userId).execute();

      expect(await db.selectFrom('interactions').select('id').execute()).toEqual([]);
      expect(await db.selectFrom('batch_items').select('item_id').execute()).toEqual([]);
      expect(await db.selectFrom('daily_batches').select('id').execute()).toEqual([]);
    });
  });
});
