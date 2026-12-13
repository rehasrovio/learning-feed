import { newId, type Database } from '@learning-feed/db';
import {
  createTestDatabase,
  insertTestPublishedContent,
  insertTestUser,
} from '@learning-feed/db/testing';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { LogFields, Logger, LogLevel } from '../observability/logger.js';
import { saveBatch, UNREAD_BACKLOG_LIMIT } from '@learning-feed/batches';
import { sql } from 'kysely';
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

  /** Publishes `count` science cards and makes `owner` follow science. */
  async function addContent(count: number, owner = userId): Promise<string[]> {
    await db
      .insertInto('user_subjects')
      .values({ user_id: owner, subject: 'science' })
      .onConflict((conflict) => conflict.doNothing())
      .execute();
    const ids: string[] = [];
    for (let n = 0; n < count; n += 1) {
      ids.push((await insertTestPublishedContent(db, { subject: 'science' })).contentItemId);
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

  it('builds a batch at the user’s pace for their day, each card with its reason', async () => {
    await addContent(12);

    const summary = await build();

    expect(summary).toMatchObject({ built: 1, failed: 0, cancelled: false });
    const [batch, ...others] = await batches();
    expect(others).toEqual([]);
    // The default 10-minute pace: 5 ideas, in a batch whose size is the older bound of 20.
    expect(batch).toMatchObject({ batch_date: '2026-12-04', size: 20, generated_at: BUILD_AT });
    const cards = await cardsOf(batch?.id ?? '');
    expect(cards.map((card) => card.position)).toEqual([1, 2, 3, 4, 5]);
    expect(cards[0]).toMatchObject({
      kind: 'concept',
      reason_code: 'key_concept',
      reason_label: 'New in Science',
      topic_id: null,
    });
    expect(log.entries.find((entry) => entry.event === 'batch.built')?.fields).toMatchObject({
      userId,
      batchDate: '2026-12-04',
      paceMinutes: 10,
      ideas: 5,
      cards: 5,
      candidates: 12,
    });
  });

  it.each([
    [5, 3, 10],
    [10, 5, 20],
    [15, 8, 30],
  ] as const)(
    'a %i-minute pace makes a batch of %i ideas (size %i)',
    async (paceMinutes, ideas, size) => {
      await db
        .updateTable('users')
        .set({ pace_minutes: paceMinutes })
        .where('id', '=', userId)
        .execute();
      await addContent(25);

      await build();

      const [batch] = await batches();
      expect(batch?.size).toBe(size);
      expect(await cardsOf(batch?.id ?? '')).toHaveLength(ideas);
    },
  );

  it('rebuilding the same day changes nothing: the same batch, never a second one', async () => {
    await addContent(5);
    await build();
    const before = await batches();
    const cardsBefore = await cardsOf(before[0]?.id ?? '');
    await addContent(5);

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
    await addContent(3);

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
    await addContent(3);

    expect(await build(new Date('2026-12-04T01:29:00Z'))).toMatchObject({ notDue: 1 });
    expect(await build(new Date('2026-12-04T01:30:00Z'))).toMatchObject({ built: 1 });
    expect((await batches()).map((batch) => batch.batch_date)).toEqual(['2026-12-04']);
  });

  it('never serves a piece twice: the next day draws only on content not served before', async () => {
    await db.updateTable('users').set({ pace_minutes: 15 }).where('id', '=', userId).execute();
    await addContent(11);
    await build();

    await build(new Date(BUILD_AT.getTime() + 24 * HOUR_MS));

    const [today, tomorrow] = await batches();
    const shownToday = (await cardsOf(today?.id ?? '')).map((card) => card.item_id);
    const shownTomorrow = (await cardsOf(tomorrow?.id ?? '')).map((card) => card.item_id);
    expect(tomorrow?.batch_date).toBe('2026-12-05');
    expect(shownTomorrow).toHaveLength(3);
    expect(shownTomorrow.filter((id) => shownToday.includes(id))).toEqual([]);
  });

  it('builds nothing for a user without subjects, or with nothing new to show', async () => {
    const withNothingNew = (await insertTestUser(db)).id;
    await db
      .insertInto('user_subjects')
      .values({ user_id: withNothingNew, subject: 'psychology' })
      .execute();

    const summary = await build();

    expect(summary).toMatchObject({ withoutSubjects: 1, withoutCandidates: 1, built: 0 });
    expect(await db.selectFrom('daily_batches').select('id').execute()).toEqual([]);
  });

  it('serves each user only the subjects they follow', async () => {
    const otherUserId = (await insertTestUser(db)).id;
    await db
      .insertInto('user_subjects')
      .values({ user_id: otherUserId, subject: 'psychology' })
      .execute();
    const othersContent = await insertTestPublishedContent(db, { subject: 'psychology' });
    await addContent(2);

    await build();

    const own = await db
      .selectFrom('items')
      .select(['content_item_id', 'user_id'])
      .where('user_id', '=', userId)
      .execute();
    expect(own).toHaveLength(2);
    expect(own.some((item) => item.content_item_id === othersContent.contentItemId)).toBe(false);
    const others = await cardsOf((await batches(otherUserId))[0]?.id ?? '');
    expect(others.every((card) => card.user_id === otherUserId)).toBe(true);
  });

  it('logs one user’s failure and still builds for the others', async () => {
    const broken = (await insertTestUser(db)).id;
    await db
      .updateTable('users')
      .set({ time_zone: 'Mars/Olympus_Mons' })
      .where('id', '=', broken)
      .execute();
    await addContent(2);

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
    await addContent(2);
    const shutdown = new AbortController();
    shutdown.abort();

    const summary = await build(BUILD_AT, shutdown.signal);

    expect(summary).toMatchObject({ cancelled: true, built: 0 });
    expect(await batches()).toEqual([]);
  });

  describe('drawing on Unread (LF-72)', () => {
    const DAY_MS = 24 * HOUR_MS;
    const dayAt = (day: number) => new Date(BUILD_AT.getTime() + day * DAY_MS);

    /** Two days at 15 minutes (8 ideas): 16 cards left unfinished, one past the limit. */
    async function fallBehind(owner = userId) {
      await db.updateTable('users').set({ pace_minutes: 15 }).where('id', '=', owner).execute();
      await addContent(40, owner);
      await build(dayAt(0));
      await build(dayAt(1));
      const [first, second] = await batches(owner);
      return {
        first: (await cardsOf(first?.id ?? '')).map((card) => card.item_id),
        second: (await cardsOf(second?.id ?? '')).map((card) => card.item_id),
      };
    }

    async function act(itemId: string, type: 'done' | 'save' | 'skip') {
      const at = dayAt(1);
      await db
        .insertInto('interactions')
        .values({
          id: newId(),
          user_id: userId,
          item_id: itemId,
          type,
          occurred_at: at,
          received_at: at,
        })
        .execute();
    }

    it('past the limit, serves the longest-waiting cards again, after the new ones', async () => {
      const { first } = await fallBehind();
      expect(first.length * 2).toBe(UNREAD_BACKLOG_LIMIT + 1);
      const itemsBefore = await db.selectFrom('items').select('id').execute();

      await build(dayAt(2));

      const third = await cardsOf((await batches()).at(-1)?.id ?? '');
      expect(third.map((card) => card.reason_label)).toEqual([
        'New in Science',
        'New in Science',
        'New in Science',
        'New in Science',
        'Waiting in your Library',
        'Waiting in your Library',
        'Waiting in your Library',
        'Waiting in your Library',
      ]);
      expect(third.slice(4).map((card) => card.item_id)).toEqual(first.slice(0, 4));
      const itemsAfter = await db.selectFrom('items').select('id').execute();
      expect(itemsAfter).toHaveLength(itemsBefore.length + 4);
      expect(
        log.entries.find((entry) => entry.fields['batchDate'] === '2026-12-06')?.fields,
      ).toMatchObject({
        fromUnread: 4,
        unread: 16,
      });
    });

    it.each(['done', 'save'] as const)(
      'does not count a card marked %s, which brings Unread back to the limit',
      async (type) => {
        const { first } = await fallBehind();
        await act(first[0] ?? '', type);

        await build(dayAt(2));

        const third = await cardsOf((await batches()).at(-1)?.id ?? '');
        expect(third.every((card) => card.reason_label === 'New in Science')).toBe(true);
      },
    );

    it('still counts and serves a skipped card: a skip means not now', async () => {
      const { first } = await fallBehind();
      await act(first[0] ?? '', 'skip');

      await build(dayAt(2));

      const third = await cardsOf((await batches()).at(-1)?.id ?? '');
      expect(third.slice(4).map((card) => card.item_id)).toEqual(first.slice(0, 4));
    });

    it('counts only the user’s own Unread', async () => {
      const other = (await insertTestUser(db)).id;
      await fallBehind(other);
      await db.updateTable('users').set({ pace_minutes: 15 }).where('id', '=', userId).execute();
      await addContent(8);
      await build(dayAt(1));

      await build(dayAt(2));

      const mine = await batches();
      const cards = await cardsOf(mine.at(-1)?.id ?? '');
      expect(cards.every((card) => card.reason_label === 'New in Science')).toBe(true);
      const theirs = await cardsOf((await batches(other)).at(-1)?.id ?? '');
      expect(theirs.filter((card) => card.reason_label === 'Waiting in your Library')).toHaveLength(
        4,
      );
    });

    it('rebuilding the day keeps the same cards', async () => {
      await fallBehind();
      await build(dayAt(2));
      const before = await cardsOf((await batches()).at(-1)?.id ?? '');

      await build(new Date(dayAt(2).getTime() + HOUR_MS));

      expect(await cardsOf((await batches()).at(-1)?.id ?? '')).toEqual(before);
    });
  });

  describe('revisits (LF-73)', () => {
    const DAY_MS = 24 * HOUR_MS;
    const dayAt = (day: number) => new Date(BUILD_AT.getTime() + day * DAY_MS);

    /** Day 0's batch at 15 minutes (8 ideas), with its first `finished` cards done that day. */
    async function finishOnDayZero(finished: number) {
      await db.updateTable('users').set({ pace_minutes: 15 }).where('id', '=', userId).execute();
      await addContent(60);
      await build(dayAt(0));
      const [first] = await batches();
      const itemIds = (await cardsOf(first?.id ?? '')).map((card) => card.item_id);
      for (const [index, itemId] of itemIds.slice(0, finished).entries()) {
        const at = new Date(dayAt(0).getTime() + index * 60_000);
        await db
          .insertInto('interactions')
          .values({
            id: newId(),
            user_id: userId,
            item_id: itemId,
            type: 'done',
            occurred_at: at,
            received_at: at,
          })
          .execute();
      }
      return itemIds;
    }

    async function revisitsOn(day: number) {
      await build(dayAt(day));
      const latest = (await batches()).at(-1);
      return (await cardsOf(latest?.id ?? '')).filter((card) => card.kind === 'resurfaced');
    }

    it('asks finished cards again from the third day, a third of the places, longest ago first', async () => {
      const itemIds = await finishOnDayZero(3);

      expect(await revisitsOn(2)).toEqual([]);
      const revisits = await revisitsOn(3);

      expect(revisits.map((card) => card.item_id)).toEqual(itemIds.slice(0, 2));
      expect(revisits.map((card) => [card.position, card.reason_label])).toEqual([
        [7, 'A quick look back'],
        [8, 'A quick look back'],
      ]);
    });

    it('does not ask a card again within two weeks, and moves on to the next', async () => {
      const itemIds = await finishOnDayZero(3);
      await revisitsOn(3);

      const next = await revisitsOn(4);

      expect(next.map((card) => card.item_id)).toEqual([itemIds[2]]);
    });

    it('stops asking two weeks after the card was finished', async () => {
      await finishOnDayZero(1);

      expect(await revisitsOn(15)).toEqual([]);
    });

    it('asks only cards whose published version has a quick check', async () => {
      await finishOnDayZero(2);
      // Content published before LF-60 has no quick check. Published versions are immutable
      // (a trigger), so the test steps around it to make such content.
      await sql`ALTER TABLE content_versions DISABLE TRIGGER USER`.execute(db);
      await sql`UPDATE content_versions SET document = document #- '{body,quickCheck}'`.execute(db);
      await sql`ALTER TABLE content_versions ENABLE TRIGGER USER`.execute(db);

      expect(await revisitsOn(3)).toEqual([]);
    });
  });
});
