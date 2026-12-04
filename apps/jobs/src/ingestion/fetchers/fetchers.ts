import type { ItemKind } from '@learning-feed/shared';
import type { HttpClient } from '../../http/http-client.js';
import { parseFeed } from './feed-parser.js';
import type { Fetcher, Fetchers } from './fetcher.js';
import { createHackerNewsFetcher } from './hacker-news-fetcher.js';

/** Reads an RSS or Atom feed from the source's URL; every entry is of the given kind. */
export function createFeedFetcher(http: HttpClient, kind: ItemKind): Fetcher {
  return async (source, signal) =>
    parseFeed(await http.getText(source.url, signal), source.url, kind);
}

/**
 * The fetcher for each source type. YouTube channels publish an Atom feed at
 * `https://www.youtube.com/feeds/videos.xml?channel_id=…`, so they share the feed parser.
 */
export function createFetchers(http: HttpClient): Fetchers {
  return {
    rss: createFeedFetcher(http, 'article'),
    youtube: createFeedFetcher(http, 'video'),
    hn: createHackerNewsFetcher(http),
  };
}
