import type { Database } from '@learning-feed/db';
import { createTestDatabase } from '@learning-feed/db/testing';
import {
  USER_SETTINGS_DEFAULTS,
  apiErrorResponseSchema,
  userSettingsSchema,
  type ApiErrorResponse,
} from '@learning-feed/shared';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import {
  ALLOWED_EMAIL,
  OTHER_EMAIL,
  createCapturingLogger,
  sessionCookieFor,
  testConfig,
} from '../test-support.js';

/** Integration tests of `/v1/settings` through the whole app on PGlite. */

let db: Kysely<Database>;

beforeEach(async () => {
  db = await createTestDatabase();
});

afterEach(async () => {
  await db.destroy();
});

/** The app with `email` as the allowed user (a second user is the same database, re-allowed). */
function appFor(email: string) {
  return createApp({
    config: { ...testConfig, auth: { ...testConfig.auth, allowedEmail: email } },
    logger: createCapturingLogger(),
    db,
  });
}

async function call(
  app: ReturnType<typeof createApp>,
  method: 'GET' | 'PATCH',
  { email = ALLOWED_EMAIL, body }: { email?: string | null; body?: unknown } = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (email !== null) headers['cookie'] = await sessionCookieFor({ email });
  if (body !== undefined) headers['content-type'] = 'application/json';
  return app.request('/v1/settings', {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function errorOf(response: Response): Promise<ApiErrorResponse['error']> {
  return apiErrorResponseSchema.parse(await response.json()).error;
}

describe('/v1/settings', () => {
  it('refuses a request without a session with 401', async () => {
    const response = await call(appFor(ALLOWED_EMAIL), 'GET', { email: null });

    expect(response.status).toBe(401);
  });

  it('refuses an email outside the allow-list with 403', async () => {
    const response = await call(appFor(ALLOWED_EMAIL), 'PATCH', {
      email: OTHER_EMAIL,
      body: { batchSize: 20 },
    });

    expect(response.status).toBe(403);
  });

  it("returns a new user's defaults", async () => {
    const response = await call(appFor(ALLOWED_EMAIL), 'GET');

    expect(response.status).toBe(200);
    expect(userSettingsSchema.parse(await response.json())).toEqual(USER_SETTINGS_DEFAULTS);
  });

  it('changes only the fields sent and keeps them for the next read', async () => {
    const app = appFor(ALLOWED_EMAIL);

    const patched = await call(app, 'PATCH', {
      body: { paceMinutes: 15, timeZone: 'Asia/Kolkata' },
    });
    expect(patched.status).toBe(200);
    const read = userSettingsSchema.parse(await (await call(app, 'GET')).json());

    expect(read).toEqual({
      paceMinutes: 15,
      batchSize: 30,
      refreshMinuteOfDay: USER_SETTINGS_DEFAULTS.refreshMinuteOfDay,
      timeZone: 'Asia/Kolkata',
    });
    const row = await db
      .selectFrom('users')
      .select(['pace_minutes', 'batch_size', 'refresh_minute_of_day', 'time_zone'])
      .executeTakeFirstOrThrow();
    expect(row).toEqual({
      pace_minutes: 15,
      batch_size: 30,
      refresh_minute_of_day: 420,
      time_zone: 'Asia/Kolkata',
    });
  });

  it.each([
    [10, 5],
    [20, 10],
    [30, 15],
  ] as const)(
    'takes the older batch size %i from clients before the pace as a %i-minute pace',
    async (batchSize, paceMinutes) => {
      const app = appFor(ALLOWED_EMAIL);

      const patched = await call(app, 'PATCH', { body: { batchSize } });

      expect(patched.status).toBe(200);
      expect(userSettingsSchema.parse(await patched.json())).toMatchObject({
        paceMinutes,
        batchSize,
      });
    },
  );

  it.each([
    ['an unknown time zone', { timeZone: 'Mars/Olympus_Mons' }, 'timeZone'],
    ['a batch size outside 10, 20 and 30', { batchSize: 15 }, 'batchSize'],
    ['a pace outside 5, 10 and 15', { paceMinutes: 20 }, 'paceMinutes'],
    ['a pace with the older batch size', { paceMinutes: 5, batchSize: 10 }, 'batchSize'],
    ['a refresh time past 23:59', { refreshMinuteOfDay: 1440 }, 'refreshMinuteOfDay'],
  ])('refuses %s with a field error and changes nothing', async (_, body, field) => {
    const app = appFor(ALLOWED_EMAIL);

    const response = await call(app, 'PATCH', { body });

    expect(response.status).toBe(400);
    const error = await errorOf(response);
    expect(error.type).toBe('validation_failed');
    expect(error.fieldErrors?.[field]?.length).toBeGreaterThan(0);
    const read = userSettingsSchema.parse(await (await call(app, 'GET')).json());
    expect(read).toEqual(USER_SETTINGS_DEFAULTS);
  });

  it('refuses an empty change and unknown fields', async () => {
    const app = appFor(ALLOWED_EMAIL);

    expect((await call(app, 'PATCH', { body: {} })).status).toBe(400);
    expect((await call(app, 'PATCH', { body: { batchSize: 20, colour: 'blue' } })).status).toBe(
      400,
    );
  });

  it("never reads or changes another user's settings", async () => {
    await call(appFor(ALLOWED_EMAIL), 'PATCH', { body: { paceMinutes: 15 } });
    const other = appFor(OTHER_EMAIL);

    const otherRead = userSettingsSchema.parse(
      await (await call(other, 'GET', { email: OTHER_EMAIL })).json(),
    );
    await call(other, 'PATCH', { email: OTHER_EMAIL, body: { timeZone: 'Europe/Lisbon' } });
    const firstRead = userSettingsSchema.parse(
      await (await call(appFor(ALLOWED_EMAIL), 'GET')).json(),
    );

    expect(otherRead).toEqual(USER_SETTINGS_DEFAULTS);
    expect(firstRead).toEqual({ ...USER_SETTINGS_DEFAULTS, paceMinutes: 15, batchSize: 30 });
  });
});
