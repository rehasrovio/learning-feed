import { SOURCE_NAME_MAX_CHARS, type SourceType } from '@learning-feed/shared';
import {
  findFeedLinks,
  findYouTubeChannelId,
  isYouTubeChannelId,
  readFeed,
  type FeedSummary,
} from './feed-document.js';
import { PageFetchError, type FetchedPage, type PageFetcher } from './page-fetcher.js';

/** A source found from a pasted URL: what to store and fetch from now on. */
export interface DetectedFeed {
  readonly type: SourceType;
  /** The URL the ingestion job reads (LF-3): the feed itself, or the HN front page. */
  readonly url: string;
  /** The feed's own title, or the site's host name when it has none. */
  readonly name: string;
}

export const FEED_DETECTION_FAILURES = [
  /** The URL points at a private network or a non-web port. */
  'blocked_address',
  /** The site could not be read: timeout, network error, an error status, too large. */
  'unreachable',
  /** The page is HTML and announces no RSS or Atom feed. */
  'no_feed_found',
  /** A feed was announced or expected but what came back is not RSS or Atom. */
  'not_a_feed',
  /** A YouTube URL that is not a channel, such as a single video. */
  'youtube_not_a_channel',
  /** A YouTube channel page without a recognisable channel id. */
  'youtube_channel_not_found',
] as const;
export type FeedDetectionFailure = (typeof FEED_DETECTION_FAILURES)[number];

/** Why no feed could be found. `message` is written for the user and shown by the URL field. */
export class FeedDetectionError extends Error {
  constructor(
    readonly reason: FeedDetectionFailure,
    message: string,
  ) {
    super(message);
    this.name = 'FeedDetectionError';
  }
}

/**
 * The Hacker News front page. The ingestion job reads it through the HN API, whatever
 * news.ycombinator.com page was pasted, so every HN link becomes this one source.
 */
export const HACKER_NEWS_FRONT_PAGE_URL = 'https://news.ycombinator.com/';
export const HACKER_NEWS_SOURCE_NAME = 'Hacker News front page';
const HACKER_NEWS_HOSTS: ReadonlySet<string> = new Set(['news.ycombinator.com']);

const YOUTUBE_HOSTS: ReadonlySet<string> = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
]);
/** Where YouTube publishes a channel's Atom feed of its latest videos. */
const YOUTUBE_FEED_URL = 'https://www.youtube.com/feeds/videos.xml';
/** Channel page paths whose id has to be read from the page. */
const YOUTUBE_CHANNEL_PAGE_PATTERN = /^\/(?:@[^/]+|c\/[^/]+|user\/[^/]+)/;

/** Feed links tried from one HTML page before giving up; sites list one or two. */
const MAX_FEED_LINKS_TRIED = 3;

/** Content types that say the body is a feed, or at least XML worth parsing as one. */
const FEED_CONTENT_TYPES: ReadonlySet<string> = new Set([
  'application/rss+xml',
  'application/atom+xml',
  'application/rdf+xml',
  'application/xml',
  'text/xml',
]);

function youtubeFeedUrl(channelId: string): string {
  const url = new URL(YOUTUBE_FEED_URL);
  url.searchParams.set('channel_id', channelId);
  return url.href;
}

function sourceName(feed: FeedSummary, pastedUrl: URL): string {
  const title = feed.title ?? pastedUrl.hostname;
  return title.length > SOURCE_NAME_MAX_CHARS ? title.slice(0, SOURCE_NAME_MAX_CHARS) : title;
}

function unreachable(error: PageFetchError): FeedDetectionError {
  if (error.reason === 'blocked_address') {
    return new FeedDetectionError('blocked_address', error.message);
  }
  return new FeedDetectionError('unreachable', `Could not read that page: ${error.message}`);
}

async function fetchPage(
  fetcher: PageFetcher,
  url: string,
  signal: AbortSignal,
): Promise<FetchedPage> {
  try {
    return await fetcher.get(url, signal);
  } catch (error) {
    if (error instanceof PageFetchError) throw unreachable(error);
    throw error;
  }
}

/** Reads `url` and returns its feed summary, or throws `not_a_feed`. */
async function fetchFeed(
  fetcher: PageFetcher,
  url: string,
  signal: AbortSignal,
): Promise<FeedSummary> {
  const page = await fetchPage(fetcher, url, signal);
  const feed = readFeed(page.body);
  if (feed === null) {
    throw new FeedDetectionError(
      'not_a_feed',
      `The feed at ${new URL(url).host} is not a valid RSS or Atom feed.`,
    );
  }
  return feed;
}

async function detectYouTube(
  pasted: URL,
  fetcher: PageFetcher,
  signal: AbortSignal,
): Promise<DetectedFeed> {
  const channelId = await youtubeChannelId(pasted, fetcher, signal);
  const url = youtubeFeedUrl(channelId);
  const feed = await fetchFeed(fetcher, url, signal);
  return { type: 'youtube', url, name: sourceName(feed, pasted) };
}

async function youtubeChannelId(
  pasted: URL,
  fetcher: PageFetcher,
  signal: AbortSignal,
): Promise<string> {
  const fromFeedUrl = pasted.searchParams.get('channel_id');
  if (pasted.pathname === '/feeds/videos.xml' && fromFeedUrl !== null) {
    if (isYouTubeChannelId(fromFeedUrl)) return fromFeedUrl;
  }
  const fromChannelPath = /^\/channel\/([^/]+)/.exec(pasted.pathname)?.[1];
  if (fromChannelPath !== undefined && isYouTubeChannelId(fromChannelPath)) {
    return fromChannelPath;
  }
  if (!YOUTUBE_CHANNEL_PAGE_PATTERN.test(pasted.pathname)) {
    throw new FeedDetectionError(
      'youtube_not_a_channel',
      'This YouTube link is not a channel. Paste the channel’s address, like youtube.com/@name.',
    );
  }
  const page = await fetchPage(fetcher, pasted.href, signal);
  const channelId = findYouTubeChannelId(page.body);
  if (channelId === null) {
    throw new FeedDetectionError(
      'youtube_channel_not_found',
      'Could not find the channel on that YouTube page. Try the address of the channel’s home page.',
    );
  }
  return channelId;
}

function looksLikeFeed(page: FetchedPage): boolean {
  if (page.contentType !== null && FEED_CONTENT_TYPES.has(page.contentType)) return true;
  return /^\s*(?:<\?xml|<rss|<feed|<rdf:RDF)/.test(page.body);
}

async function detectFromPage(
  pasted: URL,
  fetcher: PageFetcher,
  signal: AbortSignal,
): Promise<DetectedFeed> {
  const page = await fetchPage(fetcher, pasted.href, signal);

  if (looksLikeFeed(page)) {
    const feed = readFeed(page.body);
    if (feed === null) {
      throw new FeedDetectionError(
        'not_a_feed',
        'That address returns XML, but not an RSS or Atom feed.',
      );
    }
    return { type: 'rss', url: pasted.href, name: sourceName(feed, pasted) };
  }

  const links = findFeedLinks(page.body, page.url).slice(0, MAX_FEED_LINKS_TRIED);
  if (links.length === 0) {
    throw new FeedDetectionError(
      'no_feed_found',
      'This page does not link to an RSS or Atom feed. If the site has one, paste the feed’s own address.',
    );
  }

  // The first link is usually the site's main feed, so its failure is the one reported.
  let firstFailure: FeedDetectionError | null = null;
  for (const link of links) {
    try {
      const linkUrl = new URL(link);
      if (YOUTUBE_HOSTS.has(linkUrl.hostname)) return await detectYouTube(linkUrl, fetcher, signal);
      const feed = await fetchFeed(fetcher, link, signal);
      return { type: 'rss', url: link, name: sourceName(feed, pasted) };
    } catch (error) {
      if (!(error instanceof FeedDetectionError)) throw error;
      firstFailure ??= error;
    }
  }
  throw firstFailure ?? new FeedDetectionError('no_feed_found', 'No usable feed was found.');
}

/**
 * Finds the source behind a pasted URL (LF-8):
 * - any news.ycombinator.com page → the Hacker News front page, without a request;
 * - a YouTube channel (`/channel/UC…`, `/@handle`, `/c/…`, `/user/…`, or its feed URL) →
 *   the channel's feed at `/feeds/videos.xml?channel_id=…`;
 * - a feed (by content type, or by its first tag) → that feed;
 * - an HTML page → the first working feed among those it announces with
 *   `<link rel="alternate">`.
 * The feed is read once, to prove it parses and to take its title as the default name.
 * Throws `FeedDetectionError` with a reason the user can act on when there is no feed.
 */
export async function detectFeed(
  pastedUrl: string,
  fetcher: PageFetcher,
  signal: AbortSignal,
): Promise<DetectedFeed> {
  const pasted = new URL(pastedUrl);
  if (HACKER_NEWS_HOSTS.has(pasted.hostname)) {
    return { type: 'hn', url: HACKER_NEWS_FRONT_PAGE_URL, name: HACKER_NEWS_SOURCE_NAME };
  }
  if (YOUTUBE_HOSTS.has(pasted.hostname)) return detectYouTube(pasted, fetcher, signal);
  return detectFromPage(pasted, fetcher, signal);
}
