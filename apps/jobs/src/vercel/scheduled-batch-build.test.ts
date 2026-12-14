import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Database } from '@learning-feed/db';
import {
  createTestDatabase,
  insertTestPublishedContent,
  insertTestUser,
} from '@learning-feed/db/testing';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ConfigError } from '../config/config.js';
import type { LogFields, Logger, LogLevel } from '../observability/logger.js';
import {
  SCHEDULE_RUN_EVENT_TYPE,
  createScheduledBatchFunction,
  handleScheduledBatchBuild,
} from './scheduled-batch-build.js';

/** 06:10 UTC: after the build time (06:00) of the default 07:00 UTC refresh. */
const BUILD_AT = new Date('2026-12-04T06:10:00Z');

/** The headers Vercel Schedules sends with a run (https://vercel.com/docs/schedules/handle-runs). */
const SCHEDULE_RUN_HEADERS = {
  'ce-specversion': '1.0',
  'ce-type': SCHEDULE_RUN_EVENT_TYPE,
  'ce-source': '/schedule/default/build-batch',
  'ce-id': 'exec_123',
  'ce-vssschedulename': 'build-batch',
  'ce-vssscheduledat': '2026-12-04T06:00:00.000Z',
};

function capturingLogger() {
  const entries: { level: LogLevel; event: string; fields: LogFields }[] = [];
  const logger: Logger = {
    log(level, event, fields = {}) {
      entries.push({ level, event, fields });
    },
  };
  return { logger, entries };
}

describe('scheduled batch build', () => {
  let db: Kysely<Database>;
  let userId: string;
  let log: ReturnType<typeof capturingLogger>;

  beforeEach(async () => {
    db = await createTestDatabase();
    userId = (await insertTestUser(db)).id;
    log = capturingLogger();
    await db.insertInto('user_subjects').values({ user_id: userId, subject: 'science' }).execute();
    for (let n = 0; n < 12; n += 1) {
      await insertTestPublishedContent(db, { subject: 'science' });
    }
  });

  afterEach(async () => {
    await db.destroy();
  });

  function run(headers: Record<string, string> = SCHEDULE_RUN_HEADERS) {
    return handleScheduledBatchBuild(headers, { db, logger: log.logger, now: () => BUILD_AT });
  }

  async function batchCount(): Promise<number> {
    const rows = await db
      .selectFrom('daily_batches')
      .select('id')
      .where('user_id', '=', userId)
      .execute();
    return rows.length;
  }

  it('builds the due batch on a schedule run and logs the run with its execution id', async () => {
    const answer = await run();

    expect(answer).toMatchObject({
      status: 200,
      body: { outcome: 'succeeded', summary: { built: 1, failed: 0 } },
    });
    expect(await batchCount()).toBe(1);
    const started = log.entries.find((entry) => entry.event === 'batch.schedule_run_started');
    expect(started?.fields).toMatchObject({ executionId: 'exec_123', schedule: 'build-batch' });
  });

  it('never builds a second batch when runs repeat or overlap', async () => {
    const [first, second] = await Promise.all([run(), run()]);
    const third = await run();

    expect([first.status, second.status, third.status]).toEqual([200, 200, 200]);
    expect(await batchCount()).toBe(1);
    expect(third.body).toMatchObject({ summary: { built: 0, alreadyBuilt: 1 } });
  });

  it('refuses a request without the schedule run headers and builds nothing', async () => {
    const answer = await run({ 'content-type': 'application/json' });

    expect(answer).toEqual({ status: 400, body: { outcome: 'refused' } });
    expect(await batchCount()).toBe(0);
  });

  it('refuses a request whose event type is not a Vercel schedule run', async () => {
    const answer = await run({ ...SCHEDULE_RUN_HEADERS, 'ce-type': 'com.example.other' });

    expect(answer.status).toBe(400);
    expect(await batchCount()).toBe(0);
  });

  it('answers 500 and logs the error when the run breaks, so the run shows as failed', async () => {
    await db.destroy();

    const answer = await run();

    expect(answer).toEqual({ status: 500, body: { outcome: 'error' } });
    expect(log.entries).toContainEqual(
      expect.objectContaining({ level: 'error', event: 'batch.schedule_run_failed' }),
    );
    // A fresh database for afterEach to close.
    db = await createTestDatabase();
  });
});

describe('the scheduled function as Vercel runs it', () => {
  let server: Server | undefined;
  let db: Kysely<Database> | undefined;

  afterEach(async () => {
    const running = server;
    server = undefined;
    if (running !== undefined) {
      await new Promise<void>((resolve) =>
        running.close(() => {
          resolve();
        }),
      );
    }
    await db?.destroy();
    db = undefined;
  });

  it('answers a schedule run over HTTP with the run outcome', async () => {
    const testDb = await createTestDatabase();
    db = testDb;
    const listener = createScheduledBatchFunction({
      environment: { DATABASE_URL: 'postgres://user:secret@db.example.test/app' },
      openDatabase: () => testDb,
      logger: capturingLogger().logger,
    });
    const started = createServer((request, response) => void listener(request, response));
    server = started;
    await new Promise<void>((resolve) => started.listen(0, '127.0.0.1', resolve));
    const { port } = started.address() as AddressInfo;

    const answer = await fetch(`http://127.0.0.1:${String(port)}/`, {
      method: 'POST',
      headers: SCHEDULE_RUN_HEADERS,
    });

    expect(answer.status).toBe(200);
    expect(await answer.json()).toMatchObject({ outcome: 'succeeded' });
  });

  it('refuses to start without a database connection string', () => {
    expect(() =>
      createScheduledBatchFunction({
        environment: {},
        openDatabase: () => {
          throw new Error('must not open a database');
        },
        logger: capturingLogger().logger,
      }),
    ).toThrow(ConfigError);
  });
});
