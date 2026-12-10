import type { Database } from '@learning-feed/db';
import { createTestDatabase } from '@learning-feed/db/testing';
import { apiErrorResponseSchema, currentUserResponseSchema } from '@learning-feed/shared';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import {
  ALLOWED_EMAIL,
  createCapturingLogger,
  sessionCookieFor,
  testConfig,
} from '../test-support.js';

/** Integration tests of roles: `GET /v1/me` and the editor-only `/v1/studio` routes. */

let db: Kysely<Database>;

beforeEach(async () => {
  db = await createTestDatabase();
});

afterEach(async () => {
  await db.destroy();
});

const app = () => createApp({ config: testConfig, logger: createCapturingLogger(), db });

async function get(path: string, signedIn = true): Promise<Response> {
  const headers: Record<string, string> = {};
  if (signedIn) headers['cookie'] = await sessionCookieFor({ email: ALLOWED_EMAIL });
  return app().request(path, { headers });
}

async function makeEditor(email: string): Promise<void> {
  await db.updateTable('users').set({ role: 'editor' }).where('email', '=', email).execute();
}

describe('GET /v1/me', () => {
  it('answers a new user as a reader', async () => {
    const response = await get('/v1/me');

    expect(response.status).toBe(200);
    expect(currentUserResponseSchema.parse(await response.json())).toEqual({
      email: ALLOWED_EMAIL,
      role: 'reader',
    });
  });

  it('answers an editor as an editor from their next request on', async () => {
    await get('/v1/me');
    await makeEditor(ALLOWED_EMAIL);

    const response = await get('/v1/me');
    expect(currentUserResponseSchema.parse(await response.json()).role).toBe('editor');
  });
});

describe('/v1/studio', () => {
  it.each(['/v1/studio/queue', '/v1/studio/content/anything'])(
    'refuses a reader with 403 at %s',
    async (path) => {
      const response = await get(path);

      expect(response.status).toBe(403);
      expect(apiErrorResponseSchema.parse(await response.json()).error.type).toBe('forbidden');
    },
  );

  it('asks an anonymous request to sign in (401) before checking the role', async () => {
    const response = await get('/v1/studio/queue', false);

    expect(response.status).toBe(401);
  });

  it('lets an editor past the guard', async () => {
    await get('/v1/me');
    await makeEditor(ALLOWED_EMAIL);

    const response = await get('/v1/studio/queue');

    // No review routes exist until LF-41: past the guard, the path is simply unknown.
    expect(response.status).toBe(404);
  });
});
