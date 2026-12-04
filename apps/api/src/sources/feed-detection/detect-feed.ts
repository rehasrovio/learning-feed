import { SOURCE_NAME_MAX_CHARS, truncateText, type SourceType } from '@learning-feed/shared';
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
  /**
   * The URL the ingestion job reads (LF-3): the feed itself at the address it finally
   * answered from after redirects, the channel's canonical feed URL, or the HN front page.
   * Storing where a feed really lives means pasting `http://…` and `https://…`, or an old
   * and a moved address, finds the source already followed (`sources_user_url_unique`).
   */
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

/**
 * Deadline for one whole detection: every page, feed and redirect it reads, together.
 * The user is waiting on the form, and a site that has not answered in this long will not.
 */
export const DETECTION_DEADLINE_MS = 8_000;
const MS_PER_SECOND = 1000;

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

/** The feed's title, or the host name; cut to fit without splitting a character. */
function sourceName(feed: FeedSummary, pastedUrl: URL): string {
  return truncateText(feed.title ?? pastedUrl.hostname, SOURCE_NAME_MAX_CHARS);
}

export interface DetectFeedOptions {
  /** Aborted when the caller gives up, such as a client that went away. */
  readonly signal: AbortSignal;
  /** Overrides `DETECTION_DEADLINE_MS`; tests use a short one. */
  readonly deadlineMs?: number;
}

/** What every step of one detection shares: the fetcher and the one deadline. */
interface Detection {
  readonly fetcher: PageFetcher;
  /** The caller's signal combined with the deadline; every request gets this one. */
  readonly signal: AbortSignal;
  readonly deadline: AbortSignal;
  readonly deadlineMs: number;
}

/** Throws the "took too long" reason once the deadline has passed, whatever was in flight. */
function assertBeforeDeadline(detection: Detection, url: string): void {
  if (!detection.deadline.aborted) return;
  const seconds = String(detection.deadlineMs / MS_PER_SECOND);
  throw new FeedDetectionError(
    'unreachable',
    `Could not read that page: ${new URL(url).host} did not answer within ${seconds} seconds.`,
  );
}

function unreachable(error: PageFetchError): FeedDetectionError {
  if (error.reason === 'blocked_address') {
    return new FeedDetectionError('blocked_address', error.message);
  }
  return new FeedDetectionError('unreachable', `Could not read that page: ${error.message}`);
}

async function fetchPage(detection: Detection, url: string): Promise<FetchedPage> {
  assertBeforeDeadline(detection, url);
  try {
    return await detection.fetcher.get(url, detection.signal);
  } catch (error) {
    assertBeforeDeadline(detection, url);
    if (error instanceof PageFetchError) throw unreachable(error);
    throw error;
  }
}

/** A feed that was read, and where it answered from after redirects. */
interface ReadFeed {
  readonly feed: FeedSummary;
  readonly finalUrl: string;
}

/** Reads `url` and returns its feed summary, or throws `not_a_feed`. */
async function fetchFeed(detection: Detection, url: string): Promise<ReadFeed> {
  const page = await fetchPage(detection, url);
  const feed = readFeed(page.body);
  if (feed === null) {
    throw new FeedDetectionError(
      'not_a_feed',
      `The feed at ${new URL(url).host} is not a valid RSS or Atom feed.`,
    );
  }
  return { feed, finalUrl: page.url };
}

async function detectYouTube(pasted: URL, detection: Detection): Promise<DetectedFeed> {
  const channelId = await youtubeChannelId(pasted, detection);
  // The canonical feed URL, not where it answered from: the channel id already makes it
  // the same for every way of pasting the channel.
  const url = youtubeFeedUrl(channelId);
  const { feed } = await fetchFeed(detection, url);
  return { type: 'youtube', url, name: sourceName(feed, pasted) };
}

async function youtubeChannelId(pasted: URL, detection: Detection): Promise<string> {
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
  const page = await fetchPage(detection, pasted.href);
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

async function detectFromPage(pasted: URL, detection: Detection): Promise<DetectedFeed> {
  const page = await fetchPage(detection, pasted.href);

  if (looksLikeFeed(page)) {
    const feed = readFeed(page.body);
    if (feed === null) {
      throw new FeedDetectionError(
        'not_a_feed',
        'That address returns XML, but not an RSS or Atom feed.',
      );
    }
    return { type: 'rss', url: page.url, name: sourceName(feed, pasted) };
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
      if (YOUTUBE_HOSTS.has(linkUrl.hostname)) return await detectYouTube(linkUrl, detection);
      const { feed, finalUrl } = await fetchFeed(detection, link);
      return { type: 'rss', url: finalUrl, name: sourceName(feed, pasted) };
    } catch (error) {
      if (!(error instanceof FeedDetectionError)) throw error;
      // Out of time: the remaining links cannot be read either, and the deadline is the reason.
      if (detection.deadline.aborted) throw error;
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
 * - a feed (by content type, or by its first tag) → that feed, at its address after redirects;
 * - an HTML page → the first working feed among those it announces with
 *   `<link rel="alternate">`.
 * The feed is read once, to prove it parses and to take its title as the default name.
 * All of it, however many pages that takes, shares one deadline (`DETECTION_DEADLINE_MS`).
 * Throws `FeedDetectionError` with a reason the user can act on when there is no feed.
 */
export async function detectFeed(
  pastedUrl: string,
  fetcher: PageFetcher,
  { signal, deadlineMs = DETECTION_DEADLINE_MS }: DetectFeedOptions,
): Promise<DetectedFeed> {
  const pasted = new URL(pastedUrl);
  if (HACKER_NEWS_HOSTS.has(pasted.hostname)) {
    return { type: 'hn', url: HACKER_NEWS_FRONT_PAGE_URL, name: HACKER_NEWS_SOURCE_NAME };
  }
  // Started before the first request, so the pages read one after another share it.
  const deadline = AbortSignal.timeout(deadlineMs);
  const detection: Detection = {
    fetcher,
    signal: AbortSignal.any([signal, deadline]),
    deadline,
    deadlineMs,
  };
  if (YOUTUBE_HOSTS.has(pasted.hostname)) return detectYouTube(pasted, detection);
  return detectFromPage(pasted, detection);
}
