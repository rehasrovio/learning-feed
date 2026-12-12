import type { Database } from '@learning-feed/db';
import {
  createTestDatabase,
  insertTestItem,
  insertTestSource,
  insertTestUser,
} from '@learning-feed/db/testing';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Logger } from '../observability/logger.js';
import { runBatchBuild } from './run-batch-build.js';

/**
 * LF-8 "weight and mute change the next batch", end to end on a real (PGlite) database:
 * a batch is built, a source's weight or mute is changed the way the Sources API stores
 * it, and the next day's batch is built and compared.
 *
 * The API's sources store cannot be imported here (apps depend only on libraries), so
 * `changeSource` runs the same statement it does: one UPDATE of `sources.weight` /
 * `sources.muted` scoped by id and user. apps/api's route tests prove PATCH /v1/sources
 * writes exactly those columns; this file proves the daily build reads them.
 */

/** 06:10 UTC: after the build time (06:00) of the default 07:00 UTC refresh. */
const DAY_ONE = new Date('2026-12-04T06:10:00Z');
const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

const silentLogger: Logger = { log: () => undefined };

describe('source weight and mute reach the next daily batch', () => {
  let db: Kysely<Database>;
  let userId: string;

  beforeEach(async () => {
    db = await createTestDatabase();
    userId = (await insertTestUser(db)).id;
  });

  afterEach(async () => {
    await db.destroy();
  });

  /** The change PATCH /v1/sources/:id stores (apps/api `createSourcesStore().update`). */
  async function changeSource(
    sourceId: string,
    changes: { readonly weight?: number; readonly muted?: boolean },
    at: Date,
  ): Promise<void> {
    const changed = await db
      .updateTable('sources')
      .set({ ...changes, updated_at: at })
      .where('id', '=', sourceId)
      .where('user_id', '=', userId)
      .executeTakeFirst();
    expect(changed.numUpdatedRows).toBe(1n);
  }

  /**
   * Adds `count` items to each source. Item n of source k is fetched (n × sources + k + 1)
   * hours before day one, so the sources take turns being freshest and no two items tie.
   */
  async function addItems(sourceIds: readonly string[], count: number): Promise<void> {
    for (let n = 0; n < count; n += 1) {
      for (const [k, sourceId] of sourceIds.entries()) {
        const hoursBefore = n * sourceIds.length + k + 1;
        await insertTestItem(db, {
          userId,
          sourceId,
          fetchedAt: new Date(DAY_ONE.getTime() - hoursBefore * HOUR_MS),
        });
      }
    }
  }

  /** Builds the batch due on `day` (0 = day one) and returns its cards in order. */
  async function buildDay(day: number) {
    const summary = await runBatchBuild({
      db,
      logger: silentLogger,
      now: () => new Date(DAY_ONE.getTime() + day * DAY_MS),
    });
    expect(summary.built).toBe(1);
    return db
      .selectFrom('batch_items as card')
      .innerJoin('daily_batches as batch', 'batch.id', 'card.batch_id')
      .innerJoin('items as item', 'item.id', 'card.item_id')
      .select(['item.source_id', 'card.position', 'card.reason_code'])
      .where('card.user_id', '=', userId)
      .where('batch.generated_at', '=', new Date(DAY_ONE.getTime() + day * DAY_MS))
      .orderBy('card.position')
      .execute();
  }

  function countBySource(
    cards: readonly { source_id: string | null }[],
    sourceIds: readonly string[],
  ): number[] {
    return sourceIds.map((id) => cards.filter((card) => card.source_id === id).length);
  }

  it('a higher weight puts a source first and gives it more cards; a lower one gives it fewer', async () => {
    // Four sources, so each may take 3 of the 10 cards. A has the least fresh items, B the freshest.
    const [b, c, d, a] = await Promise.all(
      ['B', 'C', 'D', 'A'].map(async (name) => (await insertTestSource(db, { userId, name })).id),
    );
    if (a === undefined || b === undefined || c === undefined || d === undefined) {
      throw new Error('sources were not stored');
    }
    const order = [b, c, d, a];
    await addItems(order, 8);

    const before = await buildDay(0);
    // All neutral: freshness decides, so the sources with the fresher items get more.
    expect(countBySource(before, order)).toEqual([3, 3, 2, 2]);
    expect(before[0]?.source_id).not.toBe(a);

    await changeSource(a, { weight: 5 }, new Date(DAY_ONE.getTime() + HOUR_MS));
    await changeSource(b, { weight: 1 }, new Date(DAY_ONE.getTime() + HOUR_MS));
    const after = await buildDay(1);

    expect(countBySource(after, order)).toEqual([1, 3, 3, 3]);
    expect(after.slice(0, 3)).toEqual(
      [1, 2, 3].map((position) => ({
        source_id: a,
        position,
        reason_code: 'high_source_weight',
      })),
    );
    expect(after.at(-1)?.source_id).toBe(b);
  });

  it('muting a source leaves it out of the next batch, and unmuting brings it back', async () => {
    const [kept, muted] = await Promise.all(
      ['Kept', 'Muted later'].map(
        async (name) => (await insertTestSource(db, { userId, name })).id,
      ),
    );
    if (kept === undefined || muted === undefined) throw new Error('sources were not stored');
    const sources = [kept, muted];
    await addItems(sources, 15);

    expect(countBySource(await buildDay(0), sources)).toEqual([5, 5]);

    await changeSource(muted, { muted: true }, new Date(DAY_ONE.getTime() + HOUR_MS));
    expect(countBySource(await buildDay(1), sources)).toEqual([10, 0]);

    await changeSource(muted, { muted: false }, new Date(DAY_ONE.getTime() + DAY_MS + HOUR_MS));
    // Day one and two used every kept item; the unmuted source fills day three.
    expect(countBySource(await buildDay(2), sources)).toEqual([0, 10]);
  });

  it('a change after today’s batch was built leaves today’s batch as it is', async () => {
    const source = (await insertTestSource(db, { userId })).id;
    await addItems([source], 12);
    const today = await buildDay(0);

    await changeSource(source, { muted: true }, new Date(DAY_ONE.getTime() + HOUR_MS));
    const rerun = await runBatchBuild({
      db,
      logger: silentLogger,
      now: () => new Date(DAY_ONE.getTime() + HOUR_MS),
    });

    expect(rerun).toMatchObject({ built: 0, alreadyBuilt: 1 });
    const stored = await db
      .selectFrom('batch_items')
      .select('position')
      .where('user_id', '=', userId)
      .execute();
    expect(stored).toHaveLength(today.length);
  });
});
