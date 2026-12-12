import { newId, type Database } from '@learning-feed/db';
import { createTestDatabase } from '@learning-feed/db/testing';
import {
  INTERACTIONS_PER_REQUEST_MAX,
  apiErrorResponseSchema,
  recordInteractionsResponseSchema,
  todayResponseSchema,
  type ApiErrorResponse,
  type InteractionInput,
  type RecordInteractionsResponse,
} from '@learning-feed/shared';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { INTERACTIONS_BODY_MAX_BYTES, REQUEST_BODY_MAX_BYTES, createApp } from '../app.js';
import { ALLOWED_EMAIL, OTHER_EMAIL, createCapturingLogger, testConfig } from '../test-support.js';
import { call, seedBatch, userIdFor, type SeededBatch } from '../today/testing/batch-test-data.js';

/**
 * Integration tests of `POST /v1/interactions` through the whole app (session, user
 * resolution, validation, data access) on a real Postgres in-process (PGlite).
 */

const NOW = new Date('2026-12-04T09:00:00Z');
const PATH = '/v1/interactions';

let db: Kysely<Database>;
let ownerId: string;
let batch: SeededBatch;

beforeEach(async () => {
  db = await createTestDatabase();
  ownerId = await userIdFor(db, ALLOWED_EMAIL);
  batch = await seedBatch(db, { userId: ownerId, batchDate: '2026-12-04' });
});

afterEach(async () => {
  await db.destroy();
});

function appFor(email: string = ALLOWED_EMAIL) {
  const logger = createCapturingLogger();
  const app = createApp({
    config: { ...testConfig, auth: { ...testConfig.auth, allowedEmail: email } },
    logger,
    db,
    now: () => NOW,
  });
  return { app, logger };
}

function action(overrides: Partial<InteractionInput> = {}): InteractionInput {
  return {
    id: newId(),
    itemId: batch.itemIds[0] ?? '',
    batchId: batch.batchId,
    type: 'save',
    occurredAt: '2026-12-04T08:30:00Z',
    ...overrides,
  };
}

async function post(
  interactions: readonly InteractionInput[],
  email: string = ALLOWED_EMAIL,
): Promise<Response> {
  return call(appFor(email).app, 'POST', PATH, { email, body: { interactions } });
}

async function resultsOf(response: Response): Promise<RecordInteractionsResponse['results']> {
  expect(response.status).toBe(200);
  return recordInteractionsResponseSchema.parse(await response.json()).results;
}

async function errorOf(response: Response): Promise<ApiErrorResponse['error']> {
  return apiErrorResponseSchema.parse(await response.json()).error;
}

async function storedActions() {
  return db
    .selectFrom('interactions')
    .selectAll()
    .orderBy('user_id')
    .orderBy('occurred_at')
    .execute();
}

describe('POST /v1/interactions', () => {
  it('refuses a request without a session with 401 and stores nothing', async () => {
    const response = await call(appFor().app, 'POST', PATH, {
      email: null,
      body: { interactions: [action()] },
    });

    expect(response.status).toBe(401);
    expect(await storedActions()).toEqual([]);
  });

  it('records each action and answers in the order sent', async () => {
    const save = action();
    const open = action({ itemId: batch.itemIds[1] ?? '', type: 'open' });
    const fromLibrary = action({ batchId: null, type: 'more_like_this' });

    const results = await resultsOf(await post([save, open, fromLibrary]));

    expect(results).toEqual([
      { id: save.id, status: 'recorded' },
      { id: open.id, status: 'recorded' },
      { id: fromLibrary.id, status: 'recorded' },
    ]);
    expect(await storedActions()).toHaveLength(3);
    expect((await storedActions())[0]).toMatchObject({
      user_id: ownerId,
      id: save.id,
      item_id: save.itemId,
      batch_id: batch.batchId,
      type: 'save',
      occurred_at: new Date('2026-12-04T08:30:00Z'),
      received_at: NOW,
    });
  });

  it('answers `duplicate` for an action sent again, storing it once and keeping the first', async () => {
    const save = action();
    await post([save]);

    const results = await resultsOf(await post([{ ...save, type: 'skip' }, action()]));

    expect(results[0]).toEqual({ id: save.id, status: 'duplicate' });
    expect(results[1]?.status).toBe('recorded');
    const stored = await storedActions();
    expect(stored).toHaveLength(2);
    expect(stored.find((row) => row.id === save.id)?.type).toBe('save');
  });

  it('stores an action dated in the future (a clock running ahead) at the time it arrived', async () => {
    const ahead = action({ occurredAt: '2026-12-05T09:00:00Z' });

    await resultsOf(await post([ahead]));

    expect((await storedActions())[0]?.occurred_at).toEqual(NOW);
  });

  it('shows the action on the card in Today', async () => {
    await post([action({ type: 'skip' }), action({ type: 'open' })]);

    const response = await call(appFor().app, 'GET', '/v1/today');
    const today = todayResponseSchema.parse(await response.json());

    expect(today.status === 'ready' && today.cards[0]).toMatchObject({
      decision: 'skip',
      opened: true,
    });
  });

  it('refuses an action on an item that is not in the batch it names, storing nothing', async () => {
    const elsewhere = await seedBatch(db, {
      userId: ownerId,
      batchDate: '2026-12-05',
      topicName: 'Databases',
    });

    const response = await post([action(), action({ itemId: elsewhere.itemIds[0] ?? '' })]);

    expect(response.status).toBe(400);
    const error = await errorOf(response);
    expect(error.type).toBe('validation_failed');
    expect(Object.keys(error.fieldErrors ?? {})).toEqual(['interactions.1.batchId']);
    expect(await storedActions()).toEqual([]);
  });

  it('refuses an action on an unknown item', async () => {
    const response = await post([action({ itemId: newId() })]);

    expect(response.status).toBe(400);
    expect(Object.keys((await errorOf(response)).fieldErrors ?? {})).toEqual([
      'interactions.0.itemId',
    ]);
  });

  it('records done and unsave from the Library, outside any batch (LF-19)', async () => {
    const done = action({ batchId: null, type: 'done' });
    const unsave = action({ batchId: null, type: 'unsave' });

    expect(await resultsOf(await post([done, unsave]))).toEqual([
      { id: done.id, status: 'recorded' },
      { id: unsave.id, status: 'recorded' },
    ]);
    expect((await storedActions()).map((row) => row.type)).toEqual(['done', 'unsave']);
  });

  describe('between users', () => {
    it('refuses an action on another user’s item or batch, as if it did not exist', async () => {
      await userIdFor(db, OTHER_EMAIL);

      const onItem = await post([action({ batchId: null })], OTHER_EMAIL);
      const onCard = await post([action()], OTHER_EMAIL);

      expect(onItem.status).toBe(400);
      expect(Object.keys((await errorOf(onItem)).fieldErrors ?? {})).toEqual([
        'interactions.0.itemId',
      ]);
      expect(onCard.status).toBe(400);
      expect(await storedActions()).toEqual([]);
    });

    it('lets two users send the same action id without either seeing a duplicate', async () => {
      const otherId = await userIdFor(db, OTHER_EMAIL);
      const theirs = await seedBatch(db, { userId: otherId, batchDate: '2026-12-04' });
      const sharedId = newId();

      const mine = await resultsOf(await post([action({ id: sharedId })]));
      const other = await resultsOf(
        await post(
          [action({ id: sharedId, itemId: theirs.itemIds[0] ?? '', batchId: theirs.batchId })],
          OTHER_EMAIL,
        ),
      );

      expect(mine).toEqual([{ id: sharedId, status: 'recorded' }]);
      expect(other).toEqual([{ id: sharedId, status: 'recorded' }]);
      expect((await storedActions()).map((row) => row.user_id).sort()).toEqual(
        [ownerId, otherId].sort(),
      );
    });
  });

  describe('validation', () => {
    it.each([
      ['an empty list', () => ({ interactions: [] })],
      ['an unknown type', () => ({ interactions: [{ ...action(), type: 'like' }] })],
      [
        'a timestamp with an offset',
        () => ({ interactions: [{ ...action(), occurredAt: '2026-12-04T09:00:00+01:00' }] }),
      ],
      ['an unknown field', () => ({ interactions: [{ ...action(), userId: newId() }] })],
      [
        'the same id twice',
        () => {
          const twice = action();
          return { interactions: [twice, twice] };
        },
      ],
    ])('refuses %s with 400', async (_case, bodyOf) => {
      const response = await call(appFor().app, 'POST', PATH, { body: bodyOf() });

      expect(response.status).toBe(400);
      expect((await errorOf(response)).type).toBe('validation_failed');
    });

    it('refuses malformed JSON with 400', async () => {
      const response = await call(appFor().app, 'POST', PATH, { rawBody: '{"interactions":' });

      expect(response.status).toBe(400);
    });

    it('accepts a full request of queued actions, larger than other routes allow', async () => {
      const full = Array.from({ length: INTERACTIONS_PER_REQUEST_MAX }, () => action());
      expect(JSON.stringify({ interactions: full }).length).toBeGreaterThan(REQUEST_BODY_MAX_BYTES);

      const results = await resultsOf(await post(full));

      expect(results).toHaveLength(INTERACTIONS_PER_REQUEST_MAX);
    });

    it('refuses more actions than one request may carry', async () => {
      const tooMany = Array.from({ length: INTERACTIONS_PER_REQUEST_MAX + 1 }, () => action());

      expect((await post(tooMany)).status).toBe(400);
    });

    it('refuses a body over its size limit with 413', async () => {
      const response = await call(appFor().app, 'POST', PATH, {
        rawBody: JSON.stringify({ padding: 'x'.repeat(INTERACTIONS_BODY_MAX_BYTES) }),
      });

      expect(response.status).toBe(413);
      expect((await errorOf(response)).type).toBe('payload_too_large');
    });
  });
});
