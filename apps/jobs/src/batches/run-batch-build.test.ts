import { newId, type Database } from '@learning-feed/db';
import {
  createTestDatabase,
  insertTestItem,
  insertTestSource,
  insertTestUser,
} from '@learning-feed/db/testing';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LogFields, Logger, LogLevel } from '../observability/logger.js';
import { saveBatch } from './batch-store.js';
import { runBatchBuild } from './run-batch-build.js';

/** 06:10 UTC: after the build time (06:00) of the default 07:00 UTC refresh. */
const BUILD_AT = new Date('2026-12-04T06:10:00Z');
const HOUR_MS = 3_600_000;

function capturingLogger() {
  const entries: { level: LogLevel; event: string; fields: LogFields }[] = [];
  const logger: Logger = {
    log(level, event, fields = {}) {
      entries.push({ level, event, fields });
    },
  };
  return { logger, entries };
}

function hoursBefore(instant: Date, hours: number): Date {
  return new Date(instant.getTime() - hours * HOUR_MS);
}

describe('daily batch build', () => {
  let db: Kysely<Database>;
  let userId: string;
  let log: ReturnType<typeof capturingLogger>;

  beforeEach(async () => {
    db = await createTestDatabase();
    userId = (await insertTestUser(db)).id;
    log = capturingLogger();
  });

  afterEach(async () => {
    await db.destroy();
  });

  function build(at: Date = BUILD_AT, signal?: AbortSignal) {
    return runBatchBuild({
      db,
      logger: log.logger,
      now: () => at,
      ...(signal === undefined ? {} : { signal }),
    });
  }

  async function addItems(sourceId: string, count: number, owner = userId): Promise<string[]> {
    const ids: string[] = [];
    for (let n = 0; n < count; n += 1) {
      const fetchedAt = hoursBefore(BUILD_AT, n + 1);
      ids.push((await insertTestItem(db, { userId: owner, sourceId, fetchedAt })).id);
    }
    return ids;
  }

  async function batches(owner = userId) {
    return db
      .selectFrom('daily_batches')
      .selectAll()
      .where('user_id', '=', owner)
      .orderBy('batch_date')
      .execute();
  }

  async function cardsOf(batchId: string) {
    return db
      .selectFrom('batch_items')
      .selectAll()
      .where('batch_id', '=', batchId)
      .orderBy('position')
      .execute();
  }

  it('builds a batch of the user’s size for their day, each card with its reason', async () => {
    const sourceId = (await insertTestSource(db, { userId, name: 'Systems Blog' })).id;
    await addItems(sourceId, 12);

    const summary = await build();

    expect(summary).toMatchObject({ built: 1, failed: 0, cancelled: false });
    const [batch, ...others] = await batches();
    expect(others).toEqual([]);
    expect(batch).toMatchObject({ batch_date: '2026-12-04', size: 10, generated_at: BUILD_AT });
    const cards = await cardsOf(batch?.id ?? '');
    expect(cards.map((card) => card.position)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(cards[0]).toMatchObject({
      kind: 'article',
      reason_code: 'fresh_from_source',
      reason_label: 'New from Systems Blog',
      topic_id: null,
    });
    expect(log.entries.find((entry) => entry.event === 'batch.built')?.fields).toMatchObject({
      userId,
      batchDate: '2026-12-04',
      cards: 10,
      candidates: 12,
    });
  });

  it('uses the user’s batch size', async () => {
    await db.updateTable('users').set({ batch_size: 20 }).where('id', '=', userId).execute();
    const sourceId = (await insertTestSource(db, { userId })).id;
    await addItems(sourceId, 25);

    await build();

    const [batch] = await batches();
    expect(batch?.size).toBe(20);
    expect(await cardsOf(batch?.id ?? '')).toHaveLength(20);
  });

  it('rebuilding the same day changes nothing: the same batch, never a second one', async () => {
    const sourceId = (await insertTestSource(db, { userId })).id;
    await addItems(sourceId, 5);
    await build();
    const before = await batches();
    const cardsBefore = await cardsOf(before[0]?.id ?? '');
    await addItems(sourceId, 5);

    const summary = await build(new Date(BUILD_AT.getTime() + HOUR_MS));

    expect(summary).toMatchObject({ built: 0, alreadyBuilt: 1 });
    expect(await batches()).toEqual(before);
    expect(await cardsOf(before[0]?.id ?? '')).toEqual(cardsBefore);
  });

  it('stores nothing for a day that already has a batch, even when two runs overlap', async () => {
    const first = await saveBatch(db, {
      userId,
      batchDate: '2026-12-04',
      size: 10,
      generatedAt: BUILD_AT,
      cards: [],
    });
    const second = await saveBatch(db, {
      userId,
      batchDate: '2026-12-04',
      size: 20,
      generatedAt: BUILD_AT,
      cards: [],
    });

    expect([first, second]).toEqual([true, false]);
    expect((await batches()).map((batch) => batch.size)).toEqual([10]);
  });

  it('builds nothing before the build time, two and a half hours before the refresh time', async () => {
    const sourceId = (await insertTestSource(db, { userId })).id;
    await addItems(sourceId, 3);

    const summary = await build(new Date('2026-12-04T04:29:00Z'));

    expect(summary).toMatchObject({ notDue: 1, built: 0 });
    expect(await batches()).toEqual([]);
  });

  it('reads the refresh time in the user’s own time zone', async () => {
    // 09:30 in Kolkata (UTC+5:30) is 04:00 UTC, so the build starts at 01:30 UTC.
    await db
      .updateTable('users')
      .set({ time_zone: 'Asia/Kolkata', refresh_minute_of_day: 9 * 60 + 30 })
      .where('id', '=', userId)
      .execute();
    const sourceId = (await insertTestSource(db, { userId })).id;
    await addItems(sourceId, 3);

    expect(await build(new Date('2026-12-04T01:29:00Z'))).toMatchObject({ notDue: 1 });
    expect(await build(new Date('2026-12-04T01:30:00Z'))).toMatchObject({ built: 1 });
    expect((await batches()).map((batch) => batch.batch_date)).toEqual(['2026-12-04']);
  });

  it('never shows an item twice: the next day draws only on items not shown before', async () => {
    await db.updateTable('users').set({ batch_size: 10 }).where('id', '=', userId).execute();
    const sourceId = (await insertTestSource(db, { userId })).id;
    await addItems(sourceId, 13);
    await build();

    await build(new Date(BUILD_AT.getTime() + 24 * HOUR_MS));

    const [today, tomorrow] = await batches();
    const shownToday = (await cardsOf(today?.id ?? '')).map((card) => card.item_id);
    const shownTomorrow = (await cardsOf(tomorrow?.id ?? '')).map((card) => card.item_id);
    expect(tomorrow?.batch_date).toBe('2026-12-05');
    expect(shownTomorrow).toHaveLength(3);
    expect(shownTomorrow.filter((id) => shownToday.includes(id))).toEqual([]);
  });

  it('ranks enriched items on their tags and shows the matching topic on the chip', async () => {
    const topicId = (
      await db
        .insertInto('topics')
        .values({ id: newId(), user_id: userId, name: 'Rust' })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    const sourceId = (await insertTestSource(db, { userId })).id;
    const [plain, tagged] = await addItems(sourceId, 2);
    await db
      .insertInto('item_enrichments')
      .values({
        item_id: tagged ?? '',
        user_id: userId,
        summary: 'About Rust.',
        tags: ['rust'],
        method: 'extractive',
        model: null,
      })
      .execute();

    await build();

    const cards = await cardsOf((await batches())[0]?.id ?? '');
    expect(cards.map((card) => card.item_id)).toEqual([tagged, plain]);
    expect(cards[0]).toMatchObject({
      topic_id: topicId,
      reason_code: 'topic_match',
      reason_label: 'About Rust, one of your topics',
    });
  });

  it('without enrichment, still builds and matches on the source’s own topics', async () => {
    const topicId = (
      await db
        .insertInto('topics')
        .values({ id: newId(), user_id: userId, name: 'Databases' })
        .returning('id')
        .executeTakeFirstOrThrow()
    ).id;
    const filed = (await insertTestSource(db, { userId })).id;
    await db
      .insertInto('source_topics')
      .values({ user_id: userId, source_id: filed, topic_id: topicId })
      .execute();
    await addItems(filed, 1);

    await build();

    const cards = await cardsOf((await batches())[0]?.id ?? '');
    expect(cards[0]?.topic_id).toBe(topicId);
  });

  it('leaves out muted sources and keeps any source to its fair share', async () => {
    const loud = (await insertTestSource(db, { userId, weight: 5 })).id;
    const quiet = (await insertTestSource(db, { userId, weight: 1 })).id;
    const muted = (await insertTestSource(db, { userId, weight: 5, muted: true })).id;
    await addItems(loud, 10);
    await addItems(quiet, 10);
    const mutedItems = await addItems(muted, 10);

    await build();

    const cards = await cardsOf((await batches())[0]?.id ?? '');
    const items = await db
      .selectFrom('items')
      .select(['id', 'source_id'])
      .where(
        'id',
        'in',
        cards.map((card) => card.item_id),
      )
      .execute();
    const perSource = (sourceId: string) =>
      items.filter((item) => item.source_id === sourceId).length;
    expect(cards).toHaveLength(10);
    expect(cards.some((card) => mutedItems.includes(card.item_id))).toBe(false);
    expect(perSource(loud)).toBe(5);
    expect(perSource(quiet)).toBe(5);
  });

  it('builds nothing for a user without sources, or with nothing new to show', async () => {
    const withNothingNew = (await insertTestUser(db)).id;
    await insertTestSource(db, { userId: withNothingNew });

    const summary = await build();

    expect(summary).toMatchObject({ withoutSources: 1, withoutCandidates: 1, built: 0 });
    expect(await db.selectFrom('daily_batches').select('id').execute()).toEqual([]);
  });

  it('only uses the user’s own items', async () => {
    const otherUserId = (await insertTestUser(db)).id;
    const othersSource = (await insertTestSource(db, { userId: otherUserId })).id;
    const othersItems = await addItems(othersSource, 5, otherUserId);
    const ownSource = (await insertTestSource(db, { userId })).id;
    await addItems(ownSource, 2);

    await build();

    const own = await cardsOf((await batches(userId))[0]?.id ?? '');
    expect(own).toHaveLength(2);
    expect(own.some((card) => othersItems.includes(card.item_id))).toBe(false);
    expect(own.every((card) => card.user_id === userId)).toBe(true);
  });

  it('logs one user’s failure and still builds for the others', async () => {
    const broken = (await insertTestUser(db)).id;
    await db
      .updateTable('users')
      .set({ time_zone: 'Mars/Olympus_Mons' })
      .where('id', '=', broken)
      .execute();
    const sourceId = (await insertTestSource(db, { userId })).id;
    await addItems(sourceId, 2);

    const summary = await build();

    expect(summary).toMatchObject({ built: 1, failed: 1 });
    expect(log.entries).toContainEqual(
      expect.objectContaining({
        level: 'error',
        event: 'batch.user_failed',
        fields: expect.objectContaining({ userId: broken }) as unknown,
      }),
    );
  });

  it('starts no user once shutdown is requested', async () => {
    const sourceId = (await insertTestSource(db, { userId })).id;
    await addItems(sourceId, 2);
    const shutdown = new AbortController();
    shutdown.abort();

    const summary = await build(BUILD_AT, shutdown.signal);

    expect(summary).toMatchObject({ cancelled: true, built: 0 });
    expect(await batches()).toEqual([]);
  });
});
