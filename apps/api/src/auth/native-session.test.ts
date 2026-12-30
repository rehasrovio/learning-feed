import type { Database } from '@learning-feed/db';
import { createTestDatabase } from '@learning-feed/db/testing';
import { currentUserResponseSchema, nativeSessionResponseSchema } from '@learning-feed/shared';
import { exportJWK, generateKeyPair, SignJWT, type JWK, type JWTPayload } from 'jose';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp, REQUEST_BODY_MAX_BYTES } from '../app.js';
import type { ApiConfig } from '../config/config.js';
import { createCapturingLogger, sessionCookieFor, testConfig } from '../test-support.js';

/** The phone app's sign-in (LF-83) through the whole app, with keys made for the test. */

const APP_ID = 'com.example.learningfeed';
const ANA = 'ana@example.org';
const HOUR_SECONDS = 3600;
const APPLE = { iss: 'https://appleid.apple.com', aud: APP_ID };
const GOOGLE = { iss: 'https://accounts.google.com', aud: testConfig.auth.googleClientId };

type SigningKey = Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
let db: Kysely<Database>;
let trustedKey: SigningKey;
let otherKey: SigningKey;
let publicJwk: JWK;

beforeAll(async () => {
  db = await createTestDatabase();
  const trusted = await generateKeyPair('RS256');
  trustedKey = trusted.privateKey;
  otherKey = (await generateKeyPair('RS256')).privateKey;
  publicJwk = { ...(await exportJWK(trusted.publicKey)), kid: 'key-1', alg: 'RS256' };
});

afterAll(async () => {
  await db.destroy();
});

const keysFetch: typeof fetch = () => Promise.resolve(Response.json({ keys: [publicJwk] }));

function setUp(auth: Partial<ApiConfig['auth']> = {}, identityKeysFetch = keysFetch) {
  const logger = createCapturingLogger();
  const config = {
    ...testConfig,
    auth: { ...testConfig.auth, allowedEmail: null, nativeAppId: APP_ID, ...auth },
  };
  return { logger, app: createApp({ config, logger, db, identityKeysFetch }) };
}

async function idToken(claims: JWTPayload, key: SigningKey = trustedKey): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    sub: 'subject-1',
    email: ANA,
    email_verified: true,
    iat: now,
    exp: now + HOUR_SECONDS,
    ...claims,
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'key-1' })
    .sign(key);
}

type App = ReturnType<typeof createApp>;
const post = (app: App, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

async function signIn(app: App): Promise<string> {
  const response = await post(app, '/session', {
    provider: 'google',
    idToken: await idToken(GOOGLE),
  });
  return nativeSessionResponseSchema.parse(await response.json()).token;
}

describe('the phone app signing in', () => {
  it.each([
    ['google', GOOGLE],
    ['apple', APPLE],
    // Apple sends the flag as text in some tokens.
    ['apple', { ...APPLE, email_verified: 'true' }],
  ])('gives a %s account a session the data routes accept', async (provider, claims) => {
    const { app } = setUp();

    const response = await post(app, '/session', { provider, idToken: await idToken(claims) });

    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const { token } = nativeSessionResponseSchema.parse(await response.json());
    const me = await app.request('/v1/me', { headers: bearer(token) });
    expect(currentUserResponseSchema.parse(await me.json()).email).toBe(ANA);
  });

  it.each<[string, JWTPayload]>([
    ['made for another app', { ...GOOGLE, aud: 'another-app' }],
    ['from another issuer', { ...GOOGLE, iss: 'https://evil.example' }],
    ['from Apple sent as Google', APPLE],
    ['that expired', { ...GOOGLE, exp: 1 }],
    ['with an unverified email', { ...GOOGLE, email_verified: false }],
    ['without an email', { ...GOOGLE, email: undefined }],
  ])('refuses a token %s', async (_what, claims) => {
    const { app, logger } = setUp();

    const response = await post(app, '/session', {
      provider: 'google',
      idToken: await idToken(claims),
    });

    expect(response.status).toBe(401);
    expect(logger.entries.map((entry) => entry.event)).toContain('auth.native_sign_in.refused');
  });

  it('refuses a token signed with any other key, and text that is no token', async () => {
    const { app } = setUp();
    for (const token of [await idToken(GOOGLE, otherKey), 'not-a-token']) {
      const response = await post(app, '/session', { provider: 'google', idToken: token });
      expect(response.status).toBe(401);
    }
  });

  it('keeps to the single allowed account when one is set', async () => {
    const { app } = setUp({ allowedEmail: 'owner@example.com' });
    const response = await post(app, '/session', {
      provider: 'google',
      idToken: await idToken(GOOGLE),
    });
    expect(response.status).toBe(403);
  });

  it("reports a failure, not a bad sign-in, when the provider's keys cannot be read", async () => {
    const { app } = setUp({}, () => Promise.reject(new TypeError('offline')));
    const response = await post(app, '/session', {
      provider: 'google',
      idToken: await idToken(GOOGLE),
    });
    expect(response.status).toBe(500);
  });

  it('refuses a malformed or oversized body', async () => {
    const { app } = setUp();
    expect((await post(app, '/session', { provider: 'github', idToken: 'x' })).status).toBe(400);
    const huge = { provider: 'google', idToken: 'x'.repeat(REQUEST_BODY_MAX_BYTES) };
    expect((await post(app, '/session', huge)).status).toBe(413);
  });

  it('does not exist until the app id is configured', async () => {
    const { app } = setUp({ nativeAppId: null });
    const response = await post(app, '/session', {
      provider: 'google',
      idToken: await idToken(GOOGLE),
    });
    // As any unknown path answers without a session.
    expect(response.status).toBe(401);
  });
});

describe('the phone app renewing its session', () => {
  it('gives a new token that works', async () => {
    const { app } = setUp();
    const response = await post(app, '/session/refresh', undefined, bearer(await signIn(app)));

    const { token } = nativeSessionResponseSchema.parse(await response.json());
    expect((await app.request('/v1/me', { headers: bearer(token) })).status).toBe(200);
  });

  it('refuses a call without a session', async () => {
    const { app } = setUp();
    expect((await post(app, '/session/refresh')).status).toBe(401);
  });

  it("never turns a browser's cookie into a token a page could read", async () => {
    const { app } = setUp();
    const cookie = await sessionCookieFor({ email: ANA });
    expect((await post(app, '/session/refresh', undefined, { cookie })).status).toBe(403);
    const both = { cookie, ...bearer(await signIn(app)) };
    expect((await post(app, '/session/refresh', undefined, both)).status).toBe(403);
  });
});
