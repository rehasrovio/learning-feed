import {
  REQUEST_ID_MAX_CHARS,
  apiErrorResponseSchema,
  healthResponseSchema,
} from '@learning-feed/shared';
import type { Database } from '@learning-feed/db';
import { createTestDatabase } from '@learning-feed/db/testing';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp, createAppFromEnvironment } from './app.js';
import { ConfigError } from './config/config.js';
import {
  ALLOWED_EMAIL,
  OTHER_EMAIL,
  createCapturingLogger,
  sessionCookieFor,
  testConfig,
} from './test-support.js';

let db: Kysely<Database>;

beforeAll(async () => {
  db = await createTestDatabase();
});

afterAll(async () => {
  await db.destroy();
});

function buildApp() {
  const logger = createCapturingLogger();
  return { app: createApp({ config: testConfig, logger, db }), logger };
}

async function errorBody(response: Response) {
  return apiErrorResponseSchema.parse(await response.json()).error;
}

describe('GET /health', () => {
  it('answers 200 without a session, with a body that matches the shared schema', async () => {
    const response = await buildApp().app.request('/health');

    expect(response.status).toBe(200);
    expect(healthResponseSchema.parse(await response.json())).toEqual({ status: 'ok' });
  });
});

describe('Auth.js routes', () => {
  it('are public, so a signed-out browser can start sign-in', async () => {
    const response = await buildApp().app.request('https://api.learning-feed.test/auth/csrf');

    expect(response.status).toBe(200);
  });
});

describe('GET /me', () => {
  it('refuses a request without a session with 401 in the shared error format', async () => {
    const response = await buildApp().app.request('/me');

    expect(response.status).toBe(401);
    const error = await errorBody(response);
    expect(error.type).toBe('unauthenticated');
    expect(error.requestId).toBe(response.headers.get('x-request-id'));
  });

  it('replaces an oversized incoming request id so the error still matches the schema', async () => {
    const response = await buildApp().app.request('/me', {
      headers: { 'x-request-id': 'r'.repeat(REQUEST_ID_MAX_CHARS + 1) },
    });

    const error = await errorBody(response);
    expect(error.requestId).not.toBe('r'.repeat(REQUEST_ID_MAX_CHARS + 1));
    expect(error.requestId.length).toBeLessThanOrEqual(REQUEST_ID_MAX_CHARS);
  });

  it('refuses a valid session for an email outside the allow-list with 403', async () => {
    const { app, logger } = buildApp();
    const response = await app.request('/me', {
      headers: { cookie: await sessionCookieFor({ email: OTHER_EMAIL }) },
    });

    expect(response.status).toBe(403);
    expect((await errorBody(response)).type).toBe('forbidden');
    expect(logger.entries).toContainEqual(
      expect.objectContaining({ level: 'warn', event: 'auth.request.forbidden' }),
    );
  });

  it('refuses a session signed with another secret with 401', async () => {
    const response = await buildApp().app.request('/me', {
      headers: {
        cookie: await sessionCookieFor({
          email: ALLOWED_EMAIL,
          secret: 'another-secret-that-is-also-32-characters',
        }),
      },
    });

    expect(response.status).toBe(401);
  });

  it('refuses an expired session with 401', async () => {
    const response = await buildApp().app.request('/me', {
      headers: { cookie: await sessionCookieFor({ email: ALLOWED_EMAIL, maxAgeSeconds: -3600 }) },
    });

    expect(response.status).toBe(401);
  });

  it('refuses a tampered session cookie with 401', async () => {
    const cookie = await sessionCookieFor({ email: ALLOWED_EMAIL });
    const response = await buildApp().app.request('/me', {
      headers: { cookie: `${cookie.slice(0, -4)}AAAA` },
    });

    expect(response.status).toBe(401);
  });

  it('answers the allowed user with their email', async () => {
    const response = await buildApp().app.request('/me', {
      headers: { cookie: await sessionCookieFor({ email: ALLOWED_EMAIL }) },
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ email: ALLOWED_EMAIL });
  });
});

describe('unknown routes', () => {
  it('answer 401 without a session, so the API does not reveal which paths exist', async () => {
    const response = await buildApp().app.request('/does-not-exist');

    expect(response.status).toBe(401);
  });

  it('answer 404 in the shared error format for the allowed user', async () => {
    const response = await buildApp().app.request('/does-not-exist', {
      headers: { cookie: await sessionCookieFor({ email: ALLOWED_EMAIL }) },
    });

    expect(response.status).toBe(404);
    expect((await errorBody(response)).type).toBe('not_found');
  });
});

describe('createAppFromEnvironment', () => {
  it('refuses to start when the auth configuration is missing', () => {
    expect(() => createAppFromEnvironment({})).toThrow(ConfigError);
  });

  it('refuses to start without a database URL', () => {
    expect(() =>
      createAppFromEnvironment({
        AUTH_SECRET: testConfig.auth.secret,
        AUTH_GOOGLE_ID: testConfig.auth.googleClientId,
        AUTH_GOOGLE_SECRET: testConfig.auth.googleClientSecret,
        ALLOWED_EMAIL,
      }),
    ).toThrow(/DATABASE_URL/);
  });

  it('starts with a valid environment', async () => {
    const app = createAppFromEnvironment({
      AUTH_SECRET: testConfig.auth.secret,
      AUTH_GOOGLE_ID: testConfig.auth.googleClientId,
      AUTH_GOOGLE_SECRET: testConfig.auth.googleClientSecret,
      ALLOWED_EMAIL,
      DATABASE_URL: testConfig.databaseUrl,
    });

    // `/health` never touches the database, so nothing connects to it here.
    expect((await app.request('/health')).status).toBe(200);
  });
});
