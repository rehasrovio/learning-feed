import { SOURCE_NAME_MAX_CHARS } from '@learning-feed/shared';
import { describe, expect, it } from 'vitest';
import {
  FeedDetectionError,
  HACKER_NEWS_FRONT_PAGE_URL,
  detectFeed,
  type FeedDetectionFailure,
} from './detect-feed.js';
import { PageFetchError, type PageFetcher } from './page-fetcher.js';
import { recordedPageFetcher, type RecordedRoute } from './recorded-page-fetcher.js';

const RSS = 'application/rss+xml';
const ATOM = 'application/atom+xml';
const HTML = 'text/html';

const CHANNEL_ID = 'UCexampleexampleexample1';
const CHANNEL_FEED_URL = `https://www.youtube.com/feeds/videos.xml?channel_id=${CHANNEL_ID}`;

const routes: Readonly<Record<string, RecordedRoute>> = {
  'https://engineering.example.com/': { fixture: 'blog-home.html', contentType: HTML },
  'https://engineering.example.com/feed.xml': { fixture: 'blog-rss2.xml', contentType: RSS },
  'https://papers.example.org/atom.xml': { fixture: 'papers-atom.xml', contentType: ATOM },
  // Served as text/plain: the first tag shows it is a feed anyway.
  'https://papers.example.org/feed': { fixture: 'papers-atom.xml', contentType: 'text/plain' },
  'https://plain.example.com/': { fixture: 'no-feed.html', contentType: HTML },
  'https://broken-feed.example.com/': { fixture: 'blog-home.html', contentType: HTML },
  'https://broken-feed.example.com/feed.xml': { fixture: 'no-feed.html', contentType: HTML },
  'https://xml.example.com/data.xml': { fixture: 'no-feed.html', contentType: 'application/xml' },
  [CHANNEL_FEED_URL]: { fixture: 'youtube-channel.xml', contentType: ATOM },
  'https://www.youtube.com/@exampletalks': {
    fixture: 'youtube-channel-page.html',
    contentType: HTML,
  },
  'https://www.youtube.com/c/ExampleTalks': {
    fixture: 'youtube-handle-meta-only.html',
    contentType: HTML,
  },
  'https://www.youtube.com/@nochannel': { fixture: 'no-feed.html', contentType: HTML },
  'https://slow.example.com/': {
    fail: new PageFetchError('timeout', 'slow.example.com did not answer in time.'),
  },
  // Three announced feeds, none of them a feed: every one is tried in turn.
  'https://digest.example.com/': { fixture: 'three-feed-links.html', contentType: HTML },
  'https://digest.example.com/posts.xml': { fixture: 'no-feed.html', contentType: HTML },
  'https://digest.example.com/links.xml': { fixture: 'no-feed.html', contentType: HTML },
  'https://digest.example.com/notes.xml': { fixture: 'no-feed.html', contentType: HTML },
  // A feed pasted over http that redirects to https: stored where it answered from.
  'http://engineering.example.com/feed.xml': {
    fixture: 'blog-rss2.xml',
    contentType: RSS,
    finalUrl: 'https://engineering.example.com/feed.xml',
  },
  // A site whose announced feed has moved to another host.
  'https://old-blog.example.com/': { fixture: 'blog-home.html', contentType: HTML },
  'https://old-blog.example.com/feed.xml': {
    fixture: 'blog-rss2.xml',
    contentType: RSS,
    finalUrl: 'https://engineering.example.com/feed.xml',
  },
  'https://long.example.com/feed.xml': { fixture: 'long-title-rss.xml', contentType: RSS },
  'https://internal.example.com/': {
    fail: new PageFetchError(
      'blocked_address',
      'That address is on a private network, which cannot be added.',
    ),
  },
};

function detect(url: string) {
  const web = recordedPageFetcher(routes);
  return { result: detectFeed(url, web.fetcher, { signal: new AbortController().signal }), web };
}

async function failureOf(url: string): Promise<FeedDetectionError> {
  try {
    await detect(url).result;
  } catch (error) {
    if (error instanceof FeedDetectionError) return error;
    throw error;
  }
  throw new Error(`expected detecting ${url} to fail`);
}

describe('detectFeed', () => {
  it('finds the RSS feed a site announces with <link rel="alternate">, resolving a relative href', async () => {
    await expect(detect('https://engineering.example.com/').result).resolves.toEqual({
      type: 'rss',
      url: 'https://engineering.example.com/feed.xml',
      name: 'Example Engineering Blog',
    });
  });

  it('takes a pasted RSS or Atom feed URL as it is, named after the feed', async () => {
    await expect(detect('https://engineering.example.com/feed.xml').result).resolves.toEqual({
      type: 'rss',
      url: 'https://engineering.example.com/feed.xml',
      name: 'Example Engineering Blog',
    });
    await expect(detect('https://papers.example.org/atom.xml').result).resolves.toEqual({
      type: 'rss',
      url: 'https://papers.example.org/atom.xml',
      name: 'Example Papers Digest',
    });
  });

  it('stores a pasted feed at the address it answered from after redirects', async () => {
    await expect(detect('http://engineering.example.com/feed.xml').result).resolves.toEqual({
      type: 'rss',
      url: 'https://engineering.example.com/feed.xml',
      name: 'Example Engineering Blog',
    });
  });

  it('stores an announced feed that moved at its new address', async () => {
    await expect(detect('https://old-blog.example.com/').result).resolves.toMatchObject({
      url: 'https://engineering.example.com/feed.xml',
    });
  });

  it('cuts a long feed title to the name limit without splitting a character', async () => {
    const { name } = await detect('https://long.example.com/feed.xml').result;

    // The 200th code unit is the first half of 🚀, so the cut leaves the emoji out whole.
    expect(name).toBe(`Notes ${'x'.repeat(193)}`);
    expect(name.length).toBe(SOURCE_NAME_MAX_CHARS - 1);
  });

  it('recognises a feed by its first tag when the server sends a vague content type', async () => {
    await expect(detect('https://papers.example.org/feed').result).resolves.toMatchObject({
      type: 'rss',
      url: 'https://papers.example.org/feed',
    });
  });

  it('turns a YouTube /@handle page into the channel feed, read from the page', async () => {
    await expect(detect('https://www.youtube.com/@exampletalks').result).resolves.toEqual({
      type: 'youtube',
      url: CHANNEL_FEED_URL,
      name: 'Example Talks',
    });
  });

  it('reads the channel id from the identifier meta tag when there is no canonical link', async () => {
    await expect(detect('https://www.youtube.com/c/ExampleTalks').result).resolves.toMatchObject({
      type: 'youtube',
      url: CHANNEL_FEED_URL,
    });
  });

  it('builds the feed of a /channel/UC… URL without loading the channel page', async () => {
    const { result, web } = detect(`https://youtube.com/channel/${CHANNEL_ID}/videos`);

    await expect(result).resolves.toMatchObject({ type: 'youtube', url: CHANNEL_FEED_URL });
    expect(web.requests).toEqual([CHANNEL_FEED_URL]);
  });

  it('accepts a pasted YouTube feed URL', async () => {
    await expect(detect(CHANNEL_FEED_URL).result).resolves.toMatchObject({
      type: 'youtube',
      url: CHANNEL_FEED_URL,
    });
  });

  it('turns any Hacker News link into the front page source without a request', async () => {
    const { result, web } = detect('https://news.ycombinator.com/item?id=40000001');

    await expect(result).resolves.toEqual({
      type: 'hn',
      url: HACKER_NEWS_FRONT_PAGE_URL,
      name: 'Hacker News front page',
    });
    expect(web.requests).toEqual([]);
  });

  it.each<[string, FeedDetectionFailure]>([
    ['https://plain.example.com/', 'no_feed_found'],
    ['https://broken-feed.example.com/', 'not_a_feed'],
    ['https://xml.example.com/data.xml', 'not_a_feed'],
    ['https://www.youtube.com/watch?v=exampleVid01', 'youtube_not_a_channel'],
    ['https://youtu.be/exampleVid01', 'youtube_not_a_channel'],
    ['https://www.youtube.com/@nochannel', 'youtube_channel_not_found'],
    ['https://slow.example.com/', 'unreachable'],
    ['https://gone.example.com/', 'unreachable'],
    ['https://internal.example.com/', 'blocked_address'],
  ])('explains why %s has no feed (%s)', async (url, reason) => {
    const failure = await failureOf(url);

    expect(failure.reason).toBe(reason);
    expect(failure.message.length).toBeGreaterThan(0);
  });

  it('reports a site that times out as unreachable', async () => {
    expect((await failureOf('https://slow.example.com/')).message).toContain('did not answer');
  });

  it('suggests pasting the feed address when a page links to none', async () => {
    expect((await failureOf('https://plain.example.com/')).message).toContain('feed’s own address');
  });

  it('stops when the request is cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    const web = recordedPageFetcher(routes);

    await expect(
      detectFeed('https://engineering.example.com/', web.fetcher, { signal: controller.signal }),
    ).rejects.toThrow();
    expect(web.requests).toEqual([]);
  });

  describe('one deadline for the whole detection', () => {
    /** Each request below takes this long; the deadline is shorter than three of them. */
    const RESPONSE_DELAY_MS = 200;
    const DEADLINE_MS = 500;

    /**
     * The recorded web, but every answer takes `RESPONSE_DELAY_MS` unless the request's
     * signal ends the wait first, the way a slow site behind the guarded fetcher behaves.
     */
    function slowWeb() {
      const recorded = recordedPageFetcher(routes);
      const fetcher: PageFetcher = {
        get(url, signal) {
          return new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
              recorded.fetcher.get(url, signal).then(resolve, reject);
            }, RESPONSE_DELAY_MS);
            signal.addEventListener(
              'abort',
              () => {
                clearTimeout(timer);
                reject(
                  new PageFetchError('timeout', `${new URL(url).host} did not answer in time.`),
                );
              },
              { once: true },
            );
          });
        },
      };
      return { fetcher, requests: recorded.requests };
    }

    it('gives up at the deadline when the page and its feed links are each slow', async () => {
      const web = slowWeb();

      // Page (200 ms) + first link (200 ms) fit in 500 ms; the second link does not, and
      // the third is never asked for. Each request alone is well inside the deadline.
      const failure = await detectFeed('https://digest.example.com/', web.fetcher, {
        signal: new AbortController().signal,
        deadlineMs: DEADLINE_MS,
      }).catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(FeedDetectionError);
      expect(failure).toMatchObject({
        reason: 'unreachable',
        message: expect.stringContaining('did not answer within 0.5 seconds') as unknown,
      });
      expect(web.requests).toEqual([
        'https://digest.example.com/',
        'https://digest.example.com/posts.xml',
      ]);
    });

    it('still tries every announced link when they fit in the deadline', async () => {
      const web = recordedPageFetcher(routes);

      const failure = await detectFeed('https://digest.example.com/', web.fetcher, {
        signal: new AbortController().signal,
        deadlineMs: DEADLINE_MS,
      }).catch((error: unknown) => error);

      expect(failure).toMatchObject({ reason: 'not_a_feed' });
      expect(web.requests).toHaveLength(4);
    });
  });
});
