import {
  REQUEST_ID_MAX_CHARS,
  apiErrorResponseSchema,
  healthResponseSchema,
  readinessResponseSchema,
} from '@learning-feed/shared';
import type { Database } from '@learning-feed/db';
import { createTestDatabase } from '@learning-feed/db/testing';
import type { Kysely } from 'kysely';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  INTERACTIONS_BODY_MAX_BYTES,
  REQUEST_BODY_MAX_BYTES,
  VERCEL_BASE_PATH,
  createApp,
  createAppFromEnvironment,
  type AppDependencies,
} from './app.js';
import { READINESS_TIMEOUT_MS, type DatabaseProbe } from './health/health-routes.js';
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

function buildApp(options: Pick<AppDependencies, 'basePath' | 'probeDatabase'> = {}) {
  const logger = createCapturingLogger();
  return { app: createApp({ config: testConfig, logger, db, ...options }), logger };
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

  it('is never cached', async () => {
    const response = await buildApp().app.request('/health');

    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('does not touch the database', async () => {
    const probeDatabase = vi.fn<DatabaseProbe>(() => Promise.resolve());

    await buildApp({ probeDatabase }).app.request('/health');

    expect(probeDatabase).not.toHaveBeenCalled();
  });
});

describe('GET /ready', () => {
  const ownerCookie = () => sessionCookieFor({ email: ALLOWED_EMAIL });
  const requestReady = async (app: ReturnType<typeof buildApp>['app']) =>
    app.request('/ready', { headers: { cookie: await ownerCookie() } });

  /**
   * Wraps a probe so a test can wait until the request has passed the session check and
   * the readiness deadline is running. The session check decrypts the cookie with Web
   * Crypto, which fake timers do not advance, so moving the clock before this point
   * would expire nothing.
   */
  function observedProbe(probe: DatabaseProbe) {
    let markStarted: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const probeDatabase: DatabaseProbe = () => {
      markStarted();
      return probe();
    };
    return { probeDatabase, started };
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it('refuses a caller without a session with 401, without querying the database', async () => {
    const probeDatabase = vi.fn<DatabaseProbe>(() => Promise.resolve());

    const response = await buildApp({ probeDatabase }).app.request('/ready');

    expect(response.status).toBe(401);
    expect((await errorBody(response)).type).toBe('unauthenticated');
    expect(probeDatabase).not.toHaveBeenCalled();
  });

  it('refuses a session outside the allow-list with 403, without querying the database', async () => {
    const probeDatabase = vi.fn<DatabaseProbe>(() => Promise.resolve());

    const response = await buildApp({ probeDatabase }).app.request('/ready', {
      headers: { cookie: await sessionCookieFor({ email: OTHER_EMAIL }) },
    });

    expect(response.status).toBe(403);
    expect(probeDatabase).not.toHaveBeenCalled();
  });

  it('answers 200 ready to the allowed user when the database answers', async () => {
    const response = await requestReady(buildApp().app);

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(readinessResponseSchema.parse(await response.json())).toEqual({
      status: 'ready',
      checks: { database: 'ok' },
    });
  });

  it('answers 503 not ready when the database refuses, logging why without telling the caller', async () => {
    const { app, logger } = buildApp({
      probeDatabase: () => Promise.reject(new Error('connection refused')),
    });

    const response = await requestReady(app);

    expect(response.status).toBe(503);
    const body: unknown = await response.json();
    expect(readinessResponseSchema.parse(body)).toEqual({
      status: 'not_ready',
      checks: { database: 'failed' },
    });
    expect(JSON.stringify(body)).not.toContain('connection refused');
    const logged = logger.entries.find((entry) => entry.event === 'readiness.not_ready');
    expect(logged?.level).toBe('warn');
    expect(logged?.fields).toMatchObject({
      database: 'failed',
      message: 'connection refused',
      requestId: response.headers.get('x-request-id') ?? '',
    });
  });

  it('answers 503 timed out when the database does not answer within the deadline', async () => {
    vi.useFakeTimers();
    const { probeDatabase, started } = observedProbe(() => new Promise<void>(() => undefined));
    const { app } = buildApp({ probeDatabase });

    const pending = requestReady(app);
    await started;
    await vi.advanceTimersByTimeAsync(READINESS_TIMEOUT_MS);
    const response = await pending;

    expect(response.status).toBe(503);
    expect(readinessResponseSchema.parse(await response.json())).toEqual({
      status: 'not_ready',
      checks: { database: 'timed_out' },
    });
  });

  it('is still ready when the database answers just inside the deadline', async () => {
    vi.useFakeTimers();
    const slowButInTime: DatabaseProbe = () =>
      new Promise<void>((resolve) => setTimeout(resolve, READINESS_TIMEOUT_MS - 1));
    const { probeDatabase, started } = observedProbe(slowButInTime);
    const { app } = buildApp({ probeDatabase });

    const pending = requestReady(app);
    await started;
    await vi.advanceTimersByTimeAsync(READINESS_TIMEOUT_MS - 1);
    const response = await pending;

    expect(response.status).toBe(200);
  });
});

describe('the API mounted under /api (as on Vercel, sharing the web app origin)', () => {
  const mounted = () => buildApp({ basePath: VERCEL_BASE_PATH }).app;
  const ownerCookie = () => sessionCookieFor({ email: ALLOWED_EMAIL });

  it('serves liveness below the mount path without a session', async () => {
    expect((await mounted().request('/api/health')).status).toBe(200);
  });

  it('serves readiness below the mount path to the allowed user only', async () => {
    expect((await mounted().request('/api/ready')).status).toBe(401);
    const response = await mounted().request('/api/ready', {
      headers: { cookie: await ownerCookie() },
    });
    expect(response.status).toBe(200);
  });

  it('serves Auth.js below the mount path', async () => {
    const response = await mounted().request('https://app.learning-feed.test/api/auth/csrf');

    expect(response.status).toBe(200);
  });

  it('still requires a session for data routes', async () => {
    const response = await mounted().request('/api/v1/subjects');

    expect(response.status).toBe(401);
  });

  it('answers data routes for the allowed user', async () => {
    const response = await mounted().request('/api/v1/subjects', {
      headers: { cookie: await ownerCookie() },
    });

    expect(response.status).toBe(200);
  });

  it('gives POST /api/v1/interactions its larger body limit', async () => {
    // Over the default limit but under the interactions one: the body reaches validation.
    const response = await mounted().request('/api/v1/interactions', {
      method: 'POST',
      headers: { cookie: await ownerCookie(), 'content-type': 'application/json' },
      body: JSON.stringify({ padding: 'x'.repeat(REQUEST_BODY_MAX_BYTES * 2) }),
    });

    expect(response.status).toBe(400);
    expect((await errorBody(response)).type).toBe('validation_failed');
  });

  it('still refuses an interactions body over its own limit with 413', async () => {
    const response = await mounted().request('/api/v1/interactions', {
      method: 'POST',
      headers: { cookie: await ownerCookie(), 'content-type': 'application/json' },
      body: JSON.stringify({ padding: 'x'.repeat(INTERACTIONS_BODY_MAX_BYTES) }),
    });

    expect(response.status).toBe(413);
    expect((await errorBody(response)).type).toBe('payload_too_large');
  });

  it('keeps the default body limit on the other data routes', async () => {
    const response = await mounted().request('/api/v1/subjects', {
      method: 'PUT',
      headers: { cookie: await ownerCookie(), 'content-type': 'application/json' },
      body: JSON.stringify({ subjects: ['x'.repeat(REQUEST_BODY_MAX_BYTES * 2)] }),
    });

    expect(response.status).toBe(413);
  });

  it('does not answer the routes outside the mount path', async () => {
    const response = await mounted().request('/v1/subjects', {
      headers: { cookie: await ownerCookie() },
    });

    expect(response.status).toBe(404);
  });

  it('gives the 404 for a path outside the mount a request id, like every other error', async () => {
    const response = await mounted().request('/v1/subjects');

    const body = (await response.json()) as { error: { requestId: string } };
    expect(body.error.requestId.length).toBeGreaterThan(0);
    expect(response.headers.get('x-request-id')).toBe(body.error.requestId);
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
