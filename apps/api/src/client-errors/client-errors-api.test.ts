import type { Database } from '@learning-feed/db';
import { createTestDatabase } from '@learning-feed/db/testing';
import type { ClientErrorReport } from '@learning-feed/shared';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { createCapturingLogger, testConfig } from '../test-support.js';
import { call, userIdFor } from '../today/testing/batch-test-data.js';

/** Integration tests of `POST /v1/client-errors` (LF-65). */

const EMAIL = 'reader@example.org';

const unreachableSave: ClientErrorReport = {
  occurredAt: '2026-12-12T14:24:10.000Z',
  method: 'PUT',
  path: '/v1/subjects',
  kind: 'unreachable',
  status: null,
  attempts: 3,
  requestId: null,
  online: true,
  visibility: 'hidden',
};

let db: Kysely<Database>;
let logger: ReturnType<typeof createCapturingLogger>;

beforeEach(async () => {
  db = await createTestDatabase();
  logger = createCapturingLogger();
});

afterEach(async () => {
  await db.destroy();
});

const app = () =>
  createApp({
    config: { ...testConfig, auth: { ...testConfig.auth, allowedEmail: null } },
    logger,
    db,
  });

const failures = () => logger.entries.filter((entry) => entry.event === 'client.request_failed');

describe('POST /v1/client-errors', () => {
  it('logs each report with the caller, and answers 204', async () => {
    const response = await call(app(), 'POST', '/v1/client-errors', {
      email: EMAIL,
      body: {
        reports: [unreachableSave, { ...unreachableSave, method: 'PATCH', path: '/v1/settings' }],
      },
    });

    expect(response.status).toBe(204);
    const userId = await userIdFor(db, EMAIL);
    expect(failures()).toEqual([
      {
        level: 'warn',
        event: 'client.request_failed',
        fields: expect.objectContaining({
          userId,
          method: 'PUT',
          path: '/v1/subjects',
          kind: 'unreachable',
          attempts: 3,
          online: true,
          visibility: 'hidden',
        }) as unknown,
      },
      expect.objectContaining({
        fields: expect.objectContaining({ path: '/v1/settings' }) as unknown,
      }),
    ]);
  });

  it.each([
    ['no reports', { reports: [] }],
    ['more than 20 reports', { reports: Array(21).fill(unreachableSave) }],
    ['a path with a query string', { reports: [{ ...unreachableSave, path: '/v1/today?date=x' }] }],
    ['an unknown kind', { reports: [{ ...unreachableSave, kind: 'crashed' }] }],
  ])('refuses %s, logging nothing', async (_name, body) => {
    const response = await call(app(), 'POST', '/v1/client-errors', { email: EMAIL, body });

    expect(response.status).toBe(400);
    expect(failures()).toEqual([]);
  });

  it('needs a signed-in session', async () => {
    const response = await call(app(), 'POST', '/v1/client-errors', {
      email: null,
      body: { reports: [unreachableSave] },
    });

    expect(response.status).toBe(401);
    expect(failures()).toEqual([]);
  });
});
