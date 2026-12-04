import { describe, expect, it } from 'vitest';
import { createHttpClient } from '../../http/http-client.js';
import { SourceFetchError } from '../../http/source-fetch-error.js';
import {
  hackerNewsRoutes,
  requestUrl,
  readFixture,
  recordedFetch,
  type Route,
  resolveToPublicAddress,
} from '../../testing/recorded-fetch.js';
import type { SourceToFetch } from './fetcher.js';
import { createFetchers } from './fetchers.js';
import { HN_FRONT_PAGE_SIZE } from './hacker-news-fetcher.js';

const BLOG_FEED_URL = 'https://engineering.example.com/feed.xml';
const PAPERS_FEED_URL = 'https://papers.example.org/atom.xml';
const CHANNEL_FEED_URL =
  'https://www.youtube.com/feeds/videos.xml?channel_id=UCexampleexampleexample';

const signal = new AbortController().signal;

function fetchersServing(routes: Readonly<Record<string, Route>>) {
  const server = recordedFetch(routes);
  const http = createHttpClient({
    fetch: server.fetch,
    sleep: () => Promise.resolve(),
    resolveHost: resolveToPublicAddress,
  });
  return { fetchers: createFetchers(http), requests: server.requests };
}

function source(type: SourceToFetch['type'], url: string): SourceToFetch {
  return { id: 'source-1', userId: 'user-1', type, url };
}

describe('RSS fetcher', () => {
  it('reads every item of a recorded RSS 2.0 feed', async () => {
    const { fetchers } = fetchersServing({ [BLOG_FEED_URL]: { fixture: 'blog-rss2.xml' } });

    const entries = await fetchers.rss(source('rss', BLOG_FEED_URL), signal);

    expect(entries).toHaveLength(3);
    expect(entries[0]).toMatchObject({
      entryId: 'https://engineering.example.com/?p=1042',
      url: 'https://engineering.example.com/posts/queues-at-scale?utm_source=rss&utm_medium=feed',
      title: 'What we learned running queues at scale',
      author: 'Sam Example',
      publishedAt: '2026-12-03T15:00:00.000Z',
      kind: 'article',
      durationSeconds: null,
    });
    expect(entries[0]?.text).toContain('Backpressure beat bigger queues');
  });

  it('resolves a relative link against the feed URL', async () => {
    const { fetchers } = fetchersServing({ [BLOG_FEED_URL]: { fixture: 'blog-rss2.xml' } });

    const entries = await fetchers.rss(source('rss', BLOG_FEED_URL), signal);

    expect(entries[1]?.url).toBe('https://engineering.example.com/posts/idempotency-keys');
    expect(entries[1]?.publishedAt).toBe('2026-11-20T12:00:00.000Z');
  });

  it('reports a missing title and an unparseable date as null rather than guessing', async () => {
    const { fetchers } = fetchersServing({ [BLOG_FEED_URL]: { fixture: 'blog-rss2.xml' } });

    const entries = await fetchers.rss(source('rss', BLOG_FEED_URL), signal);

    expect(entries[2]).toMatchObject({ title: null, publishedAt: null, author: null });
  });

  it('keeps each raw payload exactly as it appears in the feed', async () => {
    const { fetchers } = fetchersServing({ [BLOG_FEED_URL]: { fixture: 'blog-rss2.xml' } });
    const feed = await readFixture('blog-rss2.xml');

    const entries = await fetchers.rss(source('rss', BLOG_FEED_URL), signal);

    for (const entry of entries) {
      expect(entry.rawPayload.format).toBe('xml');
      expect(entry.rawPayload.body).toMatch(/^<item>[\s\S]*<\/item>$/);
      expect(feed).toContain(entry.rawPayload.body);
    }
    expect(entries[0]?.rawPayload.body).toContain('<![CDATA[Sam Example]]>');
  });

  it('reads an Atom feed, preferring the alternate link and the published date', async () => {
    const { fetchers } = fetchersServing({ [PAPERS_FEED_URL]: { fixture: 'papers-atom.xml' } });

    const entries = await fetchers.rss(source('rss', PAPERS_FEED_URL), signal);

    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      entryId: 'urn:example:paper:2612.00001',
      url: 'https://papers.example.org/abs/2612.00001',
      author: 'R. Example',
      publishedAt: '2026-11-30T00:00:00.000Z',
      text: 'We measure how far small models get on long-context tasks & where they stop.',
    });
    // No <published>: falls back to <updated>, converted from +02:00 to UTC.
    expect(entries[1]).toMatchObject({ author: null, publishedAt: '2026-12-01T02:00:00.000Z' });
  });

  it('fails with invalid_feed when the URL serves a web page instead of a feed', async () => {
    const { fetchers } = fetchersServing({ [BLOG_FEED_URL]: { fixture: 'not-a-feed.html' } });

    await expect(fetchers.rss(source('rss', BLOG_FEED_URL), signal)).rejects.toMatchObject({
      reason: 'invalid_feed',
      message: 'Expected an RSS or Atom document, got <html>',
    });
  });

  it('fails with http_status when the feed is gone', async () => {
    const { fetchers } = fetchersServing({ [BLOG_FEED_URL]: { status: 410 } });

    const failure = fetchers.rss(source('rss', BLOG_FEED_URL), signal);

    await expect(failure).rejects.toBeInstanceOf(SourceFetchError);
    await expect(failure).rejects.toMatchObject({ reason: 'http_status', httpStatus: 410 });
  });
});

describe('YouTube fetcher', () => {
  it('reads a channel feed as videos with the YouTube video id as the entry id', async () => {
    const { fetchers } = fetchersServing({
      [CHANNEL_FEED_URL]: { fixture: 'youtube-channel.xml' },
    });

    const entries = await fetchers.youtube(source('youtube', CHANNEL_FEED_URL), signal);

    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({
      entryId: 'yt:video:exampleVid01',
      url: 'https://www.youtube.com/watch?v=exampleVid01',
      title: 'Designing for failure, a 20-minute talk',
      author: 'Example Talks',
      publishedAt: '2026-12-02T18:00:00.000Z',
      text: 'Timeouts, retries and why every outbound call needs both.',
      kind: 'video',
    });
    expect(entries[0]?.rawPayload.body).toMatch(/^<entry>[\s\S]*<\/entry>$/);
    expect(entries[0]?.rawPayload.body).toContain('<media:statistics views="15234"/>');
  });
});

describe('Hacker News fetcher', () => {
  it('keeps front-page stories at or over the score threshold and nothing else', async () => {
    const { fetchers } = fetchersServing(hackerNewsRoutes);

    const entries = await fetchers.hn(source('hn', 'https://news.ycombinator.com/'), signal);

    // 40000003 is under the threshold, 40000004 is a job ad, 40000005 is dead.
    expect(entries.map((entry) => entry.entryId)).toEqual(['40000002', '40000001']);
  });

  it('links a link post to its article and an Ask HN post to its discussion', async () => {
    const { fetchers } = fetchersServing(hackerNewsRoutes);

    const [linkPost, askPost] = await fetchers.hn(
      source('hn', 'https://news.ycombinator.com/'),
      signal,
    );

    expect(linkPost).toMatchObject({
      url: 'https://engineering.example.com/posts/queues-at-scale?utm_source=hn',
      kind: 'article',
      author: 'author2',
      publishedAt: '2026-12-03T23:20:00.000Z',
    });
    expect(askPost).toMatchObject({
      url: 'https://news.ycombinator.com/item?id=40000001',
      kind: 'discussion',
      title: 'Ask HN: How do you keep up without doomscrolling?',
    });
    expect(askPost?.rawPayload).toEqual({
      format: 'json',
      body: await readFixture('hn-item-40000001.json'),
    });
  });

  it(`asks for no more than the ${String(HN_FRONT_PAGE_SIZE)} front-page stories`, async () => {
    const manyIds = Array.from({ length: 100 }, (_unused, index) => 50_000_000 + index);
    const server = recordedFetch({});
    const http = createHttpClient({
      fetch: (input, init) => {
        const url = requestUrl(input);
        if (url.endsWith('/topstories.json')) {
          server.requests.push(url);
          return Promise.resolve(new Response(JSON.stringify(manyIds)));
        }
        return server.fetch(url, init);
      },
      sleep: () => Promise.resolve(),
      resolveHost: resolveToPublicAddress,
      maxAttempts: 1,
    });
    const fetchers = createFetchers(http);

    // Every item answers 404 here, which fails the source; only the request count matters.
    await expect(
      fetchers.hn(source('hn', 'https://news.ycombinator.com/'), signal),
    ).rejects.toThrow();
    expect(server.requests.filter((url) => url.includes('/item/')).length).toBeLessThanOrEqual(
      HN_FRONT_PAGE_SIZE,
    );
  });

  it('fails with invalid_feed when the listing is not a list of ids', async () => {
    const { fetchers } = fetchersServing({
      'https://hacker-news.firebaseio.com/v0/topstories.json': { fixture: 'not-a-feed.html' },
    });

    await expect(
      fetchers.hn(source('hn', 'https://news.ycombinator.com/'), signal),
    ).rejects.toMatchObject({ reason: 'invalid_feed' });
  });
});
