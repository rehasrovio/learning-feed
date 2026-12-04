import { z } from 'zod';
import { mapWithConcurrency } from '../../common/map-with-concurrency.js';
import type { HttpClient } from '../../http/http-client.js';
import { SourceFetchError } from '../../http/source-fetch-error.js';
import type { FeedEntry, Fetcher } from './fetcher.js';

/** Hacker News' public, unauthenticated API (https://github.com/HackerNews/API). */
export const HACKER_NEWS_API_URL = 'https://hacker-news.firebaseio.com/v0';
const HACKER_NEWS_ITEM_PAGE_URL = 'https://news.ycombinator.com/item?id=';

/** Stories shown on the front page; `topstories` lists up to 500, ranked. */
export const HN_FRONT_PAGE_SIZE = 30;
/**
 * Points a story needs to be ingested. Around 100 points marks a front-page story that
 * many readers found worth an upvote, which keeps the daily feed short.
 */
export const HN_MIN_SCORE = 100;
/** Item requests in flight at once; polite to a free API and fast enough for 30 items. */
const HN_ITEM_CONCURRENCY = 5;
const MS_PER_SECOND = 1000;

const storyIdsSchema = z.array(z.number().int().positive());

/** The fields used from an item. Unknown fields are ignored here and kept in the raw payload. */
const hackerNewsItemSchema = z.object({
  id: z.number().int().positive(),
  type: z.string(),
  by: z.string().optional(),
  title: z.string().optional(),
  url: z.string().optional(),
  text: z.string().optional(),
  score: z.number().int().optional(),
  /** Unix time in seconds. */
  time: z.number().int().optional(),
  dead: z.boolean().optional(),
  deleted: z.boolean().optional(),
});
type HackerNewsItem = z.infer<typeof hackerNewsItemSchema>;

function parseJson(body: string, what: string): unknown {
  try {
    return JSON.parse(body) as unknown;
  } catch (error) {
    throw new SourceFetchError('invalid_feed', `${what} is not JSON`, { cause: error });
  }
}

function isFrontPageStory(item: HackerNewsItem): boolean {
  return (
    item.type === 'story' &&
    item.dead !== true &&
    item.deleted !== true &&
    (item.score ?? 0) >= HN_MIN_SCORE
  );
}

function toEntry(item: HackerNewsItem, body: string): FeedEntry {
  return {
    entryId: String(item.id),
    // Link posts point at the article; Ask HN and other text posts at the discussion.
    url: item.url ?? `${HACKER_NEWS_ITEM_PAGE_URL}${String(item.id)}`,
    title: item.title ?? null,
    author: item.by ?? null,
    publishedAt: item.time === undefined ? null : new Date(item.time * MS_PER_SECOND).toISOString(),
    text: item.text ?? null,
    kind: item.url === undefined ? 'discussion' : 'article',
    durationSeconds: null,
    rawPayload: { format: 'json', body },
  };
}

/**
 * Reads the Hacker News front page: the top `HN_FRONT_PAGE_SIZE` stories, keeping those
 * with at least `HN_MIN_SCORE` points. A story under the threshold now is looked at again
 * on the next run, so it is picked up if it climbs. Any request that still fails after
 * retries fails the whole source, which is recorded and retried on the next run.
 */
export function createHackerNewsFetcher(http: HttpClient): Fetcher {
  async function fetchItem(id: number, signal: AbortSignal): Promise<FeedEntry | null> {
    const body = await http.getText(`${HACKER_NEWS_API_URL}/item/${String(id)}.json`, signal);
    const json = parseJson(body, `Item ${String(id)}`);
    if (json === null) return null; // The API answers `null` for an id that no longer exists.
    const parsed = hackerNewsItemSchema.safeParse(json);
    if (!parsed.success) {
      throw new SourceFetchError('invalid_feed', `Item ${String(id)} has an unexpected shape`);
    }
    return isFrontPageStory(parsed.data) ? toEntry(parsed.data, body) : null;
  }

  return async (_source, signal) => {
    const listing = await http.getText(`${HACKER_NEWS_API_URL}/topstories.json`, signal);
    const ids = storyIdsSchema.safeParse(parseJson(listing, 'Top stories'));
    if (!ids.success) {
      throw new SourceFetchError('invalid_feed', 'Top stories is not a list of ids');
    }
    const frontPage = ids.data.slice(0, HN_FRONT_PAGE_SIZE);
    const entries = await mapWithConcurrency(frontPage, HN_ITEM_CONCURRENCY, (id) =>
      fetchItem(id, signal),
    );
    return entries.filter((entry): entry is FeedEntry => entry !== null);
  };
}
