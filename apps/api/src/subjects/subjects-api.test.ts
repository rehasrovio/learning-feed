import type { Database } from '@learning-feed/db';
import { createTestDatabase } from '@learning-feed/db/testing';
import {
  apiErrorResponseSchema,
  followedSubjectsSchema,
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

/** Integration tests of `/v1/subjects` through the whole app on PGlite. */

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
  method: 'GET' | 'PUT',
  { email = ALLOWED_EMAIL, body }: { email?: string | null; body?: unknown } = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (email !== null) headers['cookie'] = await sessionCookieFor({ email });
  if (body !== undefined) headers['content-type'] = 'application/json';
  return appFor(email ?? ALLOWED_EMAIL).request('/v1/subjects', {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

async function followedOf(response: Response): Promise<string[]> {
  return followedSubjectsSchema.parse(await response.json()).followed;
}

async function errorOf(response: Response): Promise<ApiErrorResponse['error']> {
  return apiErrorResponseSchema.parse(await response.json()).error;
}

describe('/v1/subjects', () => {
  it('starts with no followed subjects', async () => {
    const response = await call('GET');

    expect(response.status).toBe(200);
    expect(await followedOf(response)).toEqual([]);
  });

  it('replaces the followed subjects and answers them in catalogue order', async () => {
    await call('PUT', { body: { followed: ['technology'] } });

    const response = await call('PUT', { body: { followed: ['science', 'psychology'] } });

    expect(response.status).toBe(200);
    expect(await followedOf(response)).toEqual(['psychology', 'science']);
    expect(await followedOf(await call('GET'))).toEqual(['psychology', 'science']);
  });

  it('unfollows everything with an empty list', async () => {
    await call('PUT', { body: { followed: ['science'] } });

    expect(await followedOf(await call('PUT', { body: { followed: [] } }))).toEqual([]);
  });

  it.each([
    ['an unknown subject', { followed: ['astrology'] }],
    ['a repeated subject', { followed: ['science', 'science'] }],
    ['an unexpected field', { followed: [], extra: true }],
    ['no list', {}],
  ])('refuses %s with a validation error and changes nothing', async (_case, body) => {
    await call('PUT', { body: { followed: ['science'] } });

    const response = await call('PUT', { body });

    expect(response.status).toBe(400);
    expect((await errorOf(response)).type).toBe('validation_failed');
    expect(await followedOf(await call('GET'))).toEqual(['science']);
  });

  it("keeps each user's subjects to that user", async () => {
    await call('PUT', { body: { followed: ['science'] } });

    expect(await followedOf(await call('GET', { email: OTHER_EMAIL }))).toEqual([]);
    await call('PUT', { email: OTHER_EMAIL, body: { followed: ['technology'] } });

    expect(await followedOf(await call('GET'))).toEqual(['science']);
  });

  it('requires a session', async () => {
    expect((await call('GET', { email: null })).status).toBe(401);
  });
});
