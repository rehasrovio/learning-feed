import type { Database } from '@learning-feed/db';
import {
  createTestDatabase,
  insertTestLibraryItem,
  insertTestPublishedContent,
} from '@learning-feed/db/testing';
import {
  apiErrorResponseSchema,
  currentUserResponseSchema,
  userSettingsSchema,
} from '@learning-feed/shared';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SESSION_COOKIE_NAME } from '../auth/auth-config.js';
import { createApp } from '../app.js';
import { REQUESTS_PER_MINUTE } from '../rate-limit/rate-limit.js';
import { createCapturingLogger, testConfig } from '../test-support.js';
import { call, insertAction, userIdFor } from '../today/testing/batch-test-data.js';

/**
 * Integration tests of sign-in open to anyone (LF-61) through the whole app on PGlite:
 * two real users kept apart, a blocked account, the rate limit and account deletion.
 */

const ANA = 'ana@example.org';
const BEN = 'ben@example.net';
const openConfig = { ...testConfig, auth: { ...testConfig.auth, allowedEmail: null } };

let db: Kysely<Database>;
let now: Date;

beforeEach(async () => {
  db = await createTestDatabase();
  now = new Date('2026-12-13T09:00:10Z');
});

afterEach(async () => {
  await db.destroy();
});

const app = () =>
  createApp({ config: openConfig, logger: createCapturingLogger(), db, now: () => now });

describe('open sign-in', () => {
  it('gives each new person their own account, as a reader', async () => {
    for (const email of [ANA, BEN]) {
      const response = await call(app(), 'GET', '/v1/me', { email });
      expect(currentUserResponseSchema.parse(await response.json())).toEqual({
        email,
        role: 'reader',
      });
    }
    const { rows } = await sql<{ count: number }>`
      SELECT count(*)::int AS count FROM users`.execute(db);
    expect(rows[0]?.count).toBe(2);
  });

  it("keeps one user's changes away from another's", async () => {
    const changed = await call(app(), 'PATCH', '/v1/settings', {
      email: ANA,
      body: { paceMinutes: 15 },
    });
    expect(changed.status).toBe(200);

    const bens = await call(app(), 'GET', '/v1/settings', { email: BEN });
    expect(userSettingsSchema.parse(await bens.json()).paceMinutes).toBe(10);
  });

  it('keeps the Content Studio to editors', async () => {
    const response = await call(app(), 'GET', '/v1/studio/queue', { email: ANA });

    expect(response.status).toBe(403);
  });

  it('refuses a blocked account on every data route, and only that account', async () => {
    const anaId = await userIdFor(db, ANA);
    await db.updateTable('users').set({ blocked_at: now }).where('id', '=', anaId).execute();

    for (const path of ['/v1/me', '/v1/today?date=2026-12-13', '/v1/library']) {
      const response = await call(app(), 'GET', path, { email: ANA });
      expect(response.status).toBe(403);
      expect(apiErrorResponseSchema.parse(await response.json()).error.message).toBe(
        'This account is blocked.',
      );
    }
    expect((await call(app(), 'GET', '/v1/me', { email: BEN })).status).toBe(200);
  });
});

describe('the rate limit', () => {
  it('answers 429 with Retry-After past the limit, per user, until the next minute', async () => {
    const api = app();
    for (let request = 0; request < REQUESTS_PER_MINUTE; request += 1) {
      expect((await call(api, 'GET', '/v1/me', { email: ANA })).status).toBe(200);
    }

    const limited = await call(api, 'GET', '/v1/me', { email: ANA });
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBe('50');
    expect(apiErrorResponseSchema.parse(await limited.json()).error.type).toBe('rate_limited');

    expect((await call(api, 'GET', '/v1/me', { email: BEN })).status).toBe(200);
    now = new Date('2026-12-13T09:01:00Z');
    expect((await call(api, 'GET', '/v1/me', { email: ANA })).status).toBe(200);
  });
});

describe('DELETE /v1/me', () => {
  /** Rows in every table with a `user_id` column that belong to `userId`. */
  async function rowsOf(userId: string): Promise<Record<string, number>> {
    const { rows: tables } = await sql<{ table_name: string }>`
      SELECT table_name FROM information_schema.columns
      WHERE table_schema = 'public' AND column_name = 'user_id'
      ORDER BY table_name`.execute(db);
    const counts: Record<string, number> = {};
    for (const { table_name: table } of tables) {
      const { rows } = await sql<{ count: number }>`
        SELECT count(*)::int AS count FROM ${sql.table(table)}
        WHERE user_id = ${userId}`.execute(db);
      counts[table] = rows[0]?.count ?? 0;
    }
    return counts;
  }

  async function giveData(email: string): Promise<string> {
    const followed = await call(app(), 'PUT', '/v1/subjects', {
      email,
      body: { followed: ['science'] },
    });
    expect(followed.status).toBe(200);
    const userId = await userIdFor(db, email);
    const content = await insertTestPublishedContent(db, { subject: 'science', title: email });
    const item = await insertTestLibraryItem(db, { userId, content, title: email });
    await insertAction(db, {
      userId,
      itemId: item.id,
      batchId: null,
      type: 'save',
      occurredAt: '2026-12-13T08:00:00Z',
    });
    return userId;
  }

  it("deletes the account and all its data, keeps others', and ends the session", async () => {
    const anaId = await giveData(ANA);
    const benId = await giveData(BEN);
    const before = await rowsOf(anaId);
    expect(Object.values(before).some((count) => count > 0)).toBe(true);

    const response = await call(app(), 'DELETE', '/v1/me', { email: ANA });

    expect(response.status).toBe(204);
    const cookie = response.headers
      .getSetCookie()
      .find((header) => header.startsWith(`${SESSION_COOKIE_NAME}=`));
    expect(cookie?.toLowerCase()).toContain('max-age=0');
    expect(Object.values(await rowsOf(anaId)).every((count) => count === 0)).toBe(true);
    const users = await db.selectFrom('users').select('email').execute();
    expect(users.map((user) => user.email)).toEqual([BEN]);
    expect(Object.values(await rowsOf(benId)).some((count) => count > 0)).toBe(true);
  });

  it('records the deletion in the audit trail without the email', async () => {
    const anaId = await giveData(ANA);

    await call(app(), 'DELETE', '/v1/me', { email: ANA });

    const events = await db.selectFrom('audit_events').selectAll().execute();
    expect(events).toMatchObject([
      { action: 'account.deleted', subject_type: 'user', subject_id: anaId, actor_user_id: null },
    ]);
    expect(JSON.stringify(events)).not.toContain(ANA);
  });
});
