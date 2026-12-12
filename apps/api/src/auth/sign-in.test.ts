import type { Database } from '@learning-feed/db';
import { createTestDatabase } from '@learning-feed/db/testing';
import { meResponseSchema } from '@learning-feed/shared';
import type { Kysely } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp, type ApiBasePath } from '../app.js';
import {
  ALLOWED_EMAIL,
  API_ORIGIN,
  CookieJar,
  OTHER_EMAIL,
  createCapturingLogger,
  testConfig,
} from '../test-support.js';
import { SESSION_COOKIE_NAME, SESSION_MAX_AGE_SECONDS } from './auth-config.js';
import { createFakeGoogle, type FakeGoogleProfile } from './fake-google.js';

let db: Kysely<Database>;

beforeAll(async () => {
  db = await createTestDatabase();
});

afterAll(async () => {
  await db.destroy();
});

/**
 * Runs Google sign-in end to end against a fake Google: CSRF token, sign-in
 * redirect, then the OAuth callback. Returns the callback response and the
 * cookies the browser would hold afterwards.
 */
async function signInWithGoogle(
  profile: FakeGoogleProfile,
  basePath: ApiBasePath = '',
  config = testConfig,
) {
  const google = createFakeGoogle(profile);
  const logger = createCapturingLogger();
  const app = createApp({ config, logger, db, googleFetch: google.fetch, basePath });
  const jar = new CookieJar();
  const apiRoot = `${API_ORIGIN}${basePath}`;

  const csrfResponse = await app.request(`${apiRoot}/auth/csrf`);
  jar.store(csrfResponse);
  const { csrfToken } = (await csrfResponse.json()) as { csrfToken: string };

  const signInResponse = await app.request(`${apiRoot}/auth/signin/google`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', cookie: jar.header() },
    body: new URLSearchParams({ csrfToken, callbackUrl: `${API_ORIGIN}/` }),
  });
  jar.store(signInResponse);
  const authorizationUrl = new URL(signInResponse.headers.get('location') ?? '');
  google.nonce = authorizationUrl.searchParams.get('nonce') ?? undefined;

  const callbackParameters = new URLSearchParams({ code: 'fake-authorization-code' });
  const state = authorizationUrl.searchParams.get('state');
  if (state !== null) callbackParameters.set('state', state);

  const callbackResponse = await app.request(
    `${apiRoot}/auth/callback/google?${callbackParameters.toString()}`,
    { headers: { cookie: jar.header() } },
  );
  jar.store(callbackResponse);

  return { app, jar, logger, authorizationUrl, callbackResponse };
}

function sessionCookieHeader(response: Response): string | undefined {
  return response.headers
    .getSetCookie()
    .find((header) => header.startsWith(`${SESSION_COOKIE_NAME}=`));
}

/** Sign-in open to any Google account with a verified email (LF-61). */
const openConfig = { ...testConfig, auth: { ...testConfig.auth, allowedEmail: null } };

describe('Google sign-in when open to anyone (LF-61)', () => {
  it('gives any verified email a session', async () => {
    const { app, jar, callbackResponse } = await signInWithGoogle(
      { email: 'Newcomer@Example.org', emailVerified: true },
      '',
      openConfig,
    );

    expect(callbackResponse.headers.get('location')).toBe(`${API_ORIGIN}/`);
    const meResponse = await app.request(`${API_ORIGIN}/me`, {
      headers: { cookie: jar.header() },
    });
    expect(meResponseSchema.parse(await meResponse.json())).toEqual({
      email: 'newcomer@example.org',
    });
  });

  it('still refuses an email Google has not verified', async () => {
    const { callbackResponse } = await signInWithGoogle(
      { email: 'unverified@example.org', emailVerified: false },
      '',
      openConfig,
    );

    expect(callbackResponse.headers.get('location')).toBe(
      `${API_ORIGIN}/auth/error?error=AccessDenied`,
    );
    expect(sessionCookieHeader(callbackResponse)).toBeUndefined();
  });
});

describe('Google sign-in', () => {
  it('sends the browser to Google with the configured client id', async () => {
    const { authorizationUrl } = await signInWithGoogle({
      email: ALLOWED_EMAIL,
      emailVerified: true,
    });

    expect(authorizationUrl.origin).toBe('https://accounts.google.com');
    expect(authorizationUrl.searchParams.get('client_id')).toBe(testConfig.auth.googleClientId);
    expect(authorizationUrl.searchParams.get('redirect_uri')).toBe(
      `${API_ORIGIN}/auth/callback/google`,
    );
  });

  it('gives the allowed email a session that then authorises API requests', async () => {
    const { app, jar, callbackResponse } = await signInWithGoogle({
      email: ALLOWED_EMAIL,
      emailVerified: true,
    });

    expect(callbackResponse.status).toBe(302);
    expect(callbackResponse.headers.get('location')).toBe(`${API_ORIGIN}/`);

    const meResponse = await app.request(`${API_ORIGIN}/me`, {
      headers: { cookie: jar.header() },
    });
    expect(meResponse.status).toBe(200);
    expect(meResponseSchema.parse(await meResponse.json())).toEqual({ email: ALLOWED_EMAIL });
  });

  it('sets the session cookie httpOnly, Secure and SameSite=Lax with a long lifetime', async () => {
    const { callbackResponse } = await signInWithGoogle({
      email: ALLOWED_EMAIL,
      emailVerified: true,
    });

    const cookie = sessionCookieHeader(callbackResponse);
    expect(cookie).toBeDefined();
    const attributes = (cookie ?? '').split(';').map((part) => part.trim().toLowerCase());
    expect(attributes).toContain('httponly');
    expect(attributes).toContain('secure');
    expect(attributes).toContain('samesite=lax');
    expect(attributes).toContain('path=/');

    const expires = attributes.find((part) => part.startsWith('expires='));
    const lifetimeSeconds =
      (Date.parse(expires?.slice('expires='.length) ?? '') - Date.now()) / 1000;
    expect(lifetimeSeconds).toBeGreaterThan(SESSION_MAX_AGE_SECONDS - 60);
  });

  it('refuses an email outside the allow-list and sets no session', async () => {
    const { app, jar, logger, callbackResponse } = await signInWithGoogle({
      email: OTHER_EMAIL,
      emailVerified: true,
    });

    expect(callbackResponse.status).toBe(302);
    expect(callbackResponse.headers.get('location')).toBe(
      `${API_ORIGIN}/auth/error?error=AccessDenied`,
    );
    expect(sessionCookieHeader(callbackResponse)).toBeUndefined();

    const meResponse = await app.request(`${API_ORIGIN}/me`, {
      headers: { cookie: jar.header() },
    });
    expect(meResponse.status).toBe(401);

    expect(logger.entries).toContainEqual({
      level: 'warn',
      event: 'auth.sign_in.refused',
      fields: {
        email: 'i***@example.com',
        emailVerified: true,
        requestId: callbackResponse.headers.get('x-request-id'),
      },
    });
  });

  it('tags the sign-in log with the request id the response carries', async () => {
    const { logger, callbackResponse } = await signInWithGoogle({
      email: ALLOWED_EMAIL,
      emailVerified: true,
    });

    const requestId = callbackResponse.headers.get('x-request-id');
    expect(requestId).toBeTruthy();
    expect(logger.entries).toContainEqual({
      level: 'info',
      event: 'auth.sign_in.allowed',
      fields: { requestId },
    });
  });

  it('refuses the allowed email when Google has not verified it', async () => {
    const { callbackResponse } = await signInWithGoogle({
      email: ALLOWED_EMAIL,
      emailVerified: false,
    });

    expect(callbackResponse.headers.get('location')).toBe(
      `${API_ORIGIN}/auth/error?error=AccessDenied`,
    );
    expect(sessionCookieHeader(callbackResponse)).toBeUndefined();
  });

  it('never writes the full refused email to the logs', async () => {
    const { logger } = await signInWithGoogle({ email: OTHER_EMAIL, emailVerified: true });

    expect(JSON.stringify(logger.entries)).not.toContain(OTHER_EMAIL);
  });
});

describe('Google sign-in with the API mounted under /api (as on Vercel)', () => {
  const basePath = '/api';

  it('asks Google to return to the callback below the mount path', async () => {
    const { authorizationUrl } = await signInWithGoogle(
      { email: ALLOWED_EMAIL, emailVerified: true },
      basePath,
    );

    expect(authorizationUrl.searchParams.get('redirect_uri')).toBe(
      `${API_ORIGIN}/api/auth/callback/google`,
    );
  });

  it('completes sign-in, and the session then authorises /api/me', async () => {
    const { app, jar, callbackResponse } = await signInWithGoogle(
      { email: ALLOWED_EMAIL, emailVerified: true },
      basePath,
    );

    expect(callbackResponse.status).toBe(302);
    expect(sessionCookieHeader(callbackResponse)).toBeDefined();

    const meResponse = await app.request(`${API_ORIGIN}/api/me`, {
      headers: { cookie: jar.header() },
    });
    expect(meResponse.status).toBe(200);
    expect(meResponseSchema.parse(await meResponse.json())).toEqual({ email: ALLOWED_EMAIL });
  });
});
