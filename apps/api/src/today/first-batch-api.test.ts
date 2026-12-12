import type { Database } from '@learning-feed/db';
import { createTestDatabase, insertTestPublishedContent } from '@learning-feed/db/testing';
import { todayResponseSchema, type TodayResponse } from '@learning-feed/shared';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createCapturingLogger, testConfig } from '../test-support.js';
import { call, seedBatch, userIdFor } from './testing/batch-test-data.js';

/** Integration tests of a new user's first batch, built by `GET /v1/today` (LF-63). */

const EMAIL = 'newcomer@example.org';
/** 09:00 UTC; the user's time zone stays the default, UTC, so today is 2026-12-13. */
const NOW = new Date('2026-12-13T09:00:00Z');
const TODAY = '2026-12-13';

let db: Kysely<Database>;

beforeEach(async () => {
  db = await createTestDatabase();
  for (const title of ['Why the sky is blue', 'Seasons', 'Tides']) {
    await insertTestPublishedContent(db, { subject: 'science', title });
  }
});

afterEach(async () => {
  await db.destroy();
});

const app = () =>
  createApp({
    config: { ...testConfig, auth: { ...testConfig.auth, allowedEmail: null } },
    logger: createCapturingLogger(),
    db,
    now: () => NOW,
  });

async function today(date = TODAY): Promise<TodayResponse> {
  const response = await call(app(), 'GET', `/v1/today?date=${date}`, { email: EMAIL });
  expect(response.status).toBe(200);
  return todayResponseSchema.parse(await response.json());
}

async function follow(subjects: readonly string[]): Promise<void> {
  const response = await call(app(), 'PUT', '/v1/subjects', {
    email: EMAIL,
    body: { followed: subjects },
  });
  expect(response.status).toBe(200);
}

async function batchCount(): Promise<number> {
  const rows = await db.selectFrom('daily_batches').select('id').execute();
  return rows.length;
}

describe('a new user’s first batch', () => {
  it('is built when they first open Today after choosing subjects', async () => {
    await follow(['science']);

    const first = await today();

    expect(first.status).toBe('ready');
    if (first.status !== 'ready') return;
    expect(first.batch.batchDate).toBe(TODAY);
    expect(first.cards).toHaveLength(3);
    expect(await today()).toEqual(first);
    expect(await batchCount()).toBe(1);
  });

  it('is not built before they follow a subject', async () => {
    expect(await today()).toEqual({
      status: 'not_ready',
      batchDate: TODAY,
      reason: 'no_sources',
    });
    expect(await batchCount()).toBe(0);
  });

  it('is built only for their today, not the day before or after', async () => {
    await follow(['science']);

    expect((await today('2026-12-14')).status).toBe('not_ready');
    expect((await today('2026-12-12')).status).toBe('not_ready');
    expect(await batchCount()).toBe(0);
  });

  it('leaves a user who already had a batch to the hourly job', async () => {
    const userId = await userIdFor(db, EMAIL);
    await seedBatch(db, { userId, batchDate: '2026-12-12' });
    await follow(['science']);

    expect(await today()).toMatchObject({ status: 'not_ready', reason: 'not_built_yet' });
    expect(await batchCount()).toBe(1);
  });
});
