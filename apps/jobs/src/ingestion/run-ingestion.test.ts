import type { Database } from '@learning-feed/db';
import { createTestDatabase, insertTestSource, insertTestUser } from '@learning-feed/db/testing';
import { sql, type Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createHttpClient } from '../http/http-client.js';
import type { LogFields, Logger, LogLevel } from '../observability/logger.js';
import {
  hackerNewsRoutes,
  readFixture,
  recordedFetch,
  type Route,
} from '../testing/recorded-fetch.js';
import type { FeedEntry, Fetchers } from './fetchers/fetcher.js';
import { createFetchers } from './fetchers/fetchers.js';
import { runIngestion, type IngestionDependencies } from './run-ingestion.js';

const BLOG_FEED_URL = 'https://engineering.example.com/feed.xml';
const CHANNEL_FEED_URL =
  'https://www.youtube.com/feeds/videos.xml?channel_id=UCexampleexampleexample';
const BROKEN_FEED_URL = 'https://broken.example.com/feed.xml';
const MOVED_FEED_URL = 'https://moved.example.com/rss';
const MUTED_FEED_URL = 'https://papers.example.org/atom.xml';
const RUN_AT = new Date('2026-12-04T06:00:00Z');

const routes: Readonly<Record<string, Route>> = {
  [BLOG_FEED_URL]: { fixture: 'blog-rss2.xml' },
  [CHANNEL_FEED_URL]: { fixture: 'youtube-channel.xml' },
  [BROKEN_FEED_URL]: { status: 500 },
  [MOVED_FEED_URL]: { fixture: 'not-a-feed.html' },
  [MUTED_FEED_URL]: { fixture: 'papers-atom.xml' },
  ...hackerNewsRoutes,
};

function capturingLogger() {
  const entries: { level: LogLevel; event: string; fields: LogFields }[] = [];
  const logger: Logger = {
    log(level, event, fields = {}) {
      entries.push({ level, event, fields });
    },
  };
  return { logger, entries };
}

describe('ingestion run', () => {
  let db: Kysely<Database>;
  let userId: string;

  beforeEach(async () => {
    db = await createTestDatabase();
    userId = (await insertTestUser(db)).id;
  });

  afterEach(async () => {
    await db.destroy();
  });

  /** Runs ingestion against the recorded feeds, one source at a time so order is fixed. */
  async function ingest(overrides: Partial<IngestionDependencies> = {}) {
    const server = recordedFetch(routes);
    const { logger, entries } = capturingLogger();
    const http = createHttpClient({ fetch: server.fetch, sleep: () => Promise.resolve() });
    const summary = await runIngestion({
      db,
      fetchers: createFetchers(http),
      logger,
      now: () => RUN_AT,
      sourceConcurrency: 1,
      ...overrides,
    });
    return { summary, requests: server.requests, logs: entries };
  }

  async function storedItems() {
    return db
      .selectFrom('items')
      .select(['source_id', 'dedupe_key', 'canonical_url', 'title', 'raw_payload_body'])
      .orderBy('dedupe_key')
      .execute();
  }

  async function fetchRecords() {
    return db
      .selectFrom('source_fetches')
      .selectAll()
      .orderBy('started_at')
      .orderBy('id')
      .execute();
  }

  it('stores new items from every active source and records each fetch', async () => {
    const blog = await insertTestSource(db, { userId, type: 'rss', url: BLOG_FEED_URL });
    const channel = await insertTestSource(db, { userId, type: 'youtube', url: CHANNEL_FEED_URL });

    const { summary } = await ingest();

    expect(summary).toEqual({
      sourcesSucceeded: 2,
      sourcesFailed: 0,
      itemsStored: 4,
      itemsRejected: 1,
      cancelled: false,
    });
    const items = await storedItems();
    expect(items.map((item) => item.dedupe_key)).toEqual([
      'rss:https://engineering.example.com/?p=1037',
      'rss:https://engineering.example.com/?p=1042',
      'youtube:yt:video:exampleVid01',
      'youtube:yt:video:exampleVid02',
    ]);
    expect(items[1]?.canonical_url).toBe('https://engineering.example.com/posts/queues-at-scale');
    const records = await fetchRecords();
    expect(
      records
        .map((record) => ({
          source: record.source_id,
          status: record.status,
          seen: record.items_seen,
          stored: record.items_stored,
          rejected: record.items_rejected,
        }))
        .sort((a, b) => (a.source < b.source ? -1 : 1)),
    ).toEqual(
      [
        { source: blog.id, status: 'succeeded', seen: 3, stored: 2, rejected: 1 },
        { source: channel.id, status: 'succeeded', seen: 2, stored: 2, rejected: 0 },
      ].sort((a, b) => (a.source < b.source ? -1 : 1)),
    );
  });

  it('stores a story once when another source already brought it in by another URL', async () => {
    await insertTestSource(db, { userId, type: 'rss', url: BLOG_FEED_URL });
    await ingest();
    const hackerNews = await insertTestSource(db, {
      userId,
      type: 'hn',
      url: 'https://news.ycombinator.com/',
    });

    await ingest();

    // Story 40000002 links to the blog post already stored (with ?utm_source=hn).
    const hackerNewsRecord = (await fetchRecords()).find(
      (record) => record.source_id === hackerNews.id,
    );
    expect(hackerNewsRecord).toMatchObject({ status: 'succeeded', items_seen: 2, items_stored: 1 });
    const queuePosts = (await storedItems()).filter(
      (item) => item.canonical_url === 'https://engineering.example.com/posts/queues-at-scale',
    );
    expect(queuePosts).toHaveLength(1);
  });

  it('stores nothing twice when run again', async () => {
    await insertTestSource(db, { userId, type: 'rss', url: BLOG_FEED_URL });
    await insertTestSource(db, { userId, type: 'hn', url: 'https://news.ycombinator.com/' });

    await ingest();
    const itemsAfterFirstRun = await storedItems();
    const { summary } = await ingest();

    expect(summary.itemsStored).toBe(0);
    expect(await storedItems()).toEqual(itemsAfterFirstRun);
    expect(await fetchRecords()).toHaveLength(4);
  });

  it('keeps the raw payload exactly as the source sent it', async () => {
    await insertTestSource(db, { userId, type: 'rss', url: BLOG_FEED_URL });
    await insertTestSource(db, { userId, type: 'hn', url: 'https://news.ycombinator.com/' });

    await ingest();

    const feed = await readFixture('blog-rss2.xml');
    const items = await storedItems();
    for (const item of items.filter((stored) => stored.dedupe_key.startsWith('rss:'))) {
      expect(feed).toContain(item.raw_payload_body);
    }
    const askHn = items.find((item) => item.dedupe_key === 'hn:40000001');
    expect(askHn?.raw_payload_body).toBe(await readFixture('hn-item-40000001.json'));
  });

  it('records a broken feed with its reason and still fetches the others', async () => {
    const broken = await insertTestSource(db, { userId, type: 'rss', url: BROKEN_FEED_URL });
    const moved = await insertTestSource(db, { userId, type: 'rss', url: MOVED_FEED_URL });
    await insertTestSource(db, { userId, type: 'youtube', url: CHANNEL_FEED_URL });

    const { summary, requests, logs } = await ingest();

    expect(summary).toMatchObject({ sourcesSucceeded: 1, sourcesFailed: 2, itemsStored: 2 });
    // The 500 was retried up to the limit before giving up.
    expect(requests.filter((url) => url === BROKEN_FEED_URL)).toHaveLength(3);
    const failures = (await fetchRecords()).filter((record) => record.status === 'failed');
    const reasonsBySource = new Map(
      failures.map((record) => [record.source_id, [record.failure_reason, record.failure_message]]),
    );
    expect(reasonsBySource).toEqual(
      new Map([
        [broken.id, ['http_status', 'HTTP 500']],
        [moved.id, ['invalid_feed', 'Expected an RSS or Atom document, got <html>']],
      ]),
    );
    expect(logs.filter((entry) => entry.event === 'ingestion.source_failed')).toHaveLength(2);
  });

  it('records a source that takes longer than its deadline as a timeout', async () => {
    await insertTestSource(db, { userId, type: 'rss', url: BLOG_FEED_URL });
    const never: Fetchers = {
      rss: (_source, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener('abort', () => {
            reject(signal.reason as Error);
          });
        }),
      youtube: () => Promise.resolve([]),
      hn: () => Promise.resolve([]),
    };

    const { summary } = await ingest({ fetchers: never, sourceDeadlineMs: 5 });

    expect(summary.sourcesFailed).toBe(1);
    const [record] = await fetchRecords();
    expect(record).toMatchObject({ status: 'failed', failure_reason: 'timeout' });
  });

  it('skips muted sources', async () => {
    await insertTestSource(db, { userId, type: 'rss', url: MUTED_FEED_URL, muted: true });

    const { summary, requests } = await ingest();

    expect(requests).toEqual([]);
    expect(summary).toMatchObject({ sourcesSucceeded: 0, sourcesFailed: 0 });
  });

  it('stores the same content once even when it arrives at two different URLs', async () => {
    await insertTestSource(db, { userId, type: 'rss', url: 'https://a.example.com/feed' });
    await insertTestSource(db, { userId, type: 'rss', url: 'https://b.example.com/feed' });
    const syndicated = (url: string): FeedEntry => ({
      entryId: null,
      url,
      title: 'The same essay',
      author: null,
      publishedAt: null,
      text: 'Cross-posted, word for word.',
      kind: 'article',
      durationSeconds: null,
      rawPayload: { format: 'xml', body: `<item><link>${url}</link></item>` },
    });
    const fetchers: Fetchers = {
      rss: (source) => Promise.resolve([syndicated(`${new URL(source.url).origin}/essay`)]),
      youtube: () => Promise.resolve([]),
      hn: () => Promise.resolve([]),
    };

    const { summary } = await ingest({ fetchers });

    expect(summary.itemsStored).toBe(1);
    expect(await storedItems()).toHaveLength(1);
  });

  it("gives each user their own copy and never mixes one user's items with another's", async () => {
    const otherUserId = (await insertTestUser(db)).id;
    await insertTestSource(db, { userId, type: 'rss', url: BLOG_FEED_URL });
    await insertTestSource(db, { userId: otherUserId, type: 'rss', url: BLOG_FEED_URL });

    await ingest();

    const counts = await db
      .selectFrom('items')
      .innerJoin('sources', (join) =>
        join
          .onRef('sources.id', '=', 'items.source_id')
          .onRef('sources.user_id', '=', 'items.user_id'),
      )
      .select(['items.user_id'])
      .select(sql<number>`count(*)::int`.as('count'))
      .groupBy('items.user_id')
      .execute();
    expect(counts.map((row) => [row.user_id, row.count]).sort()).toEqual(
      [
        [userId, 2],
        [otherUserId, 2],
      ].sort(),
    );
  });

  it('starts nothing once shutdown has begun, and says the run was cancelled', async () => {
    await insertTestSource(db, { userId, type: 'rss', url: BLOG_FEED_URL });
    const controller = new AbortController();
    controller.abort();

    const { summary, requests } = await ingest({ signal: controller.signal });

    expect(summary.cancelled).toBe(true);
    expect(requests).toEqual([]);
    expect(await fetchRecords()).toEqual([]);
  });
});
