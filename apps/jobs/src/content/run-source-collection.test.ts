import type { Database } from '@learning-feed/db';
import { newId } from '@learning-feed/db';
import { createTestDatabase } from '@learning-feed/db/testing';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHttpClient, type HttpClient } from '../http/http-client.js';
import { SourceFetchError } from '../http/source-fetch-error.js';
import type { Logger } from '../observability/logger.js';
import { resolveToPublicAddress } from '../testing/recorded-fetch.js';
import { MAX_ATTEMPTS, RETRY_AFTER_MS, runSourceCollection } from './run-source-collection.js';

const NOW = new Date('2026-12-10T12:00:00Z');
const ARTICLE = `<html><head><title>Seasons</title></head><body><article><p>${'Earth has seasons because its axis is tilted. '.repeat(20)}</p></article></body></html>`;
const STUB = '<html><body><article><p>Subscribe to read.</p></article></body></html>';

let db: Kysely<Database>;
const silent: Logger = { log: () => undefined };

beforeEach(async () => {
  db = await createTestDatabase();
});

afterEach(async () => {
  await db.destroy();
});

/** An HTTP client answering from a table of URL to body, or a fetch error. */
function fakeHttp(pages: Record<string, string | SourceFetchError>): HttpClient & {
  requested: string[];
} {
  const requested: string[] = [];
  return {
    requested,
    getText(url) {
      requested.push(url);
      const page = pages[url];
      if (page === undefined) return Promise.reject(new SourceFetchError('http_status', '404'));
      if (page instanceof SourceFetchError) return Promise.reject(page);
      return Promise.resolve(page);
    },
  };
}

/** A backlog card with these reference URLs; returns its item id. */
async function backlogItem(urls: readonly string[]): Promise<string> {
  const conceptId = newId();
  await db
    .insertInto('concepts')
    .values({ id: conceptId, subject: 'science', subtopic: null, name: `Concept ${conceptId}` })
    .execute();
  const itemId = newId();
  await db
    .insertInto('content_items')
    .values({ id: itemId, type: 'card', concept_id: conceptId, difficulty: 'beginner' })
    .execute();
  await db
    .insertInto('content_references')
    .values(urls.map((url, index) => ({ content_item_id: itemId, url, position: index + 1 })))
    .execute();
  return itemId;
}

function references(itemId: string) {
  return db
    .selectFrom('content_references')
    .selectAll()
    .where('content_item_id', '=', itemId)
    .orderBy('position')
    .execute();
}

const run = (http: HttpClient, now = NOW) =>
  runSourceCollection({ db, http, logger: silent, now: () => now });

describe('runSourceCollection', () => {
  it('stores the readable text of each reference and links it', async () => {
    const itemId = await backlogItem(['https://example.org/seasons']);

    const summary = await run(fakeHttp({ 'https://example.org/seasons': ARTICLE }));

    expect(summary).toMatchObject({ collected: 1, failed: 0, cancelled: false });
    const [reference] = await references(itemId);
    expect(reference).toMatchObject({ status: 'collected', attempts: 1, failure_reason: null });
    const source = await db
      .selectFrom('content_sources')
      .selectAll()
      .where('id', '=', reference?.content_source_id ?? '')
      .executeTakeFirstOrThrow();
    expect(source).toMatchObject({ url: 'https://example.org/seasons', title: 'Seasons' });
    expect(source.extracted_text).toContain('axis is tilted');
    expect(source.text_sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('records each failure with its reason and carries on with the rest', async () => {
    const itemId = await backlogItem([
      'https://example.org/stub',
      'https://example.org/slow',
      'https://example.org/report.pdf',
      'https://example.org/seasons',
    ]);

    const summary = await run(
      fakeHttp({
        'https://example.org/stub': STUB,
        'https://example.org/slow': new SourceFetchError('timeout', 'Timed out'),
        'https://example.org/report.pdf': '%PDF-1.7',
        'https://example.org/seasons': ARTICLE,
      }),
    );

    expect(summary).toMatchObject({ collected: 1, failed: 3 });
    expect((await references(itemId)).map((r) => [r.status, r.failure_reason])).toEqual([
      ['failed', 'too_little_text'],
      ['failed', 'timeout'],
      ['failed', 'not_html'],
      ['collected', null],
    ]);
  });

  it('links a URL another item already collected without fetching it again', async () => {
    await backlogItem(['https://example.org/seasons']);
    await run(fakeHttp({ 'https://example.org/seasons': ARTICLE }));
    const second = await backlogItem(['https://example.org/seasons']);

    const http = fakeHttp({});
    const summary = await run(http);

    expect(summary).toMatchObject({ reused: 1, collected: 0 });
    expect(http.requested).toEqual([]);
    expect((await references(second))[0]?.status).toBe('collected');
  });

  it('does nothing when rerun with nothing due', async () => {
    await backlogItem(['https://example.org/seasons']);
    await run(fakeHttp({ 'https://example.org/seasons': ARTICLE }));

    const http = fakeHttp({});
    expect(await run(http)).toMatchObject({ collected: 0, reused: 0, failed: 0 });
    expect(http.requested).toEqual([]);
  });

  it('retries a failed reference after the wait, up to the limit, but never a non-HTML one', async () => {
    const itemId = await backlogItem(['https://example.org/slow', 'https://example.org/file.pdf']);
    const http = fakeHttp({
      'https://example.org/slow': new SourceFetchError('timeout', 'Timed out'),
      'https://example.org/file.pdf': '%PDF-1.7',
    });

    let at = NOW;
    for (let attempt = 0; attempt < MAX_ATTEMPTS + 1; attempt += 1) {
      await run(http, at);
      at = new Date(at.getTime() + RETRY_AFTER_MS + 1);
    }

    expect((await references(itemId)).map((r) => r.attempts)).toEqual([MAX_ATTEMPTS, 1]);
  });

  it('refuses a reference that redirects to a private address', async () => {
    const itemId = await backlogItem(['https://example.org/moved']);
    const http = createHttpClient({
      resolveHost: resolveToPublicAddress,
      sleep: () => Promise.resolve(),
      fetch: () =>
        Promise.resolve(
          new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/' } }),
        ),
    });

    await run(http);

    expect((await references(itemId))[0]).toMatchObject({
      status: 'failed',
      failure_reason: 'network',
    });
  });
});
