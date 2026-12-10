import { describe, expect, it } from 'vitest';
import { createFixtureStudioSource } from '../fixture-studio-source.js';
import { RejectedRequestError } from '../request-errors.js';
import { createApiClient } from './api-client.js';
import { fakeFetch, jsonResponse } from './fake-fetch.js';
import { createHttpStudioSource } from './http-studio-source.js';

const signal = new AbortController().signal;

/** A real detail answer, made by the fixture Studio, for the fake server to send. */
async function someDetail() {
  const fixture = createFixtureStudioSource();
  const { itemId } = await fixture.addToBacklog({
    subject: 'science',
    concept: 'Seasons',
    type: 'card',
    difficulty: 'beginner',
    referenceUrls: ['https://example.org/seasons'],
  });
  return fixture.detail(itemId, signal);
}

describe('the HTTP Studio source', () => {
  it('asks for a queue with its filters and the default page size', async () => {
    const fetch = fakeFetch(() => jsonResponse(200, { items: [], nextCursor: null }));
    const studio = createHttpStudioSource(createApiClient({ baseUrl: '/api', fetch }));

    await studio.queue({ queue: 'rejected', subject: 'science' }, signal);

    expect(fetch.calls[0]?.url).toBe(
      '/api/v1/studio/queue?queue=rejected&subject=science&limit=20',
    );
  });

  it("sends the draft's ETag in If-Match when saving and approving", async () => {
    const detail = await someDetail();
    const fetch = fakeFetch(() => jsonResponse(200, detail));
    const studio = createHttpStudioSource(createApiClient({ baseUrl: '/api', fetch }));
    const draft = detail.draft;
    if (draft === null) throw new Error('The fixture has no draft');

    await studio.updateDraft(detail.item.id, '"d-1"', {
      document: draft.document,
      claims: draft.claims,
      sourceIds: draft.sourceIds,
    });
    await studio.approve(detail.item.id, '"d-2"');

    expect(
      fetch.calls.map((call) => [call.init.method, new Headers(call.init.headers).get('if-match')]),
    ).toEqual([
      ['PATCH', '"d-1"'],
      ['POST', '"d-2"'],
    ]);
  });

  it('reports a stale draft as a conflict', async () => {
    const fetch = fakeFetch(() =>
      jsonResponse(409, {
        error: { type: 'conflict', message: 'The draft changed.', requestId: 'r-1' },
      }),
    );
    const studio = createHttpStudioSource(createApiClient({ baseUrl: '/api', fetch }));

    const failure = studio.approve('d0000000-0000-4000-8000-000000000001', '"d-1"');

    await expect(failure).rejects.toBeInstanceOf(RejectedRequestError);
    await expect(failure).rejects.toMatchObject({ type: 'conflict' });
  });
});
