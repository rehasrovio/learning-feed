import { newId, type FetchFailureReason } from '@learning-feed/db';
import {
  SOURCE_STATS_WINDOW_DAYS,
  URL_MAX_CHARS,
  idSchema,
  type CreateSourceRequest,
  type ListSourcesQuery,
  type SourceType,
  type UpdateSourceRequest,
} from '@learning-feed/shared';
import { z } from 'zod';
import { decodeCursor, encodeCursor } from '../common/cursor.js';
import { InvalidInputError, NotFoundError } from '../common/domain-errors.js';
import type { Logger } from '../observability/logger.js';
import { detectFeed, FeedDetectionError, type DetectedFeed } from './feed-detection/detect-feed.js';
import type { PageFetcher } from './feed-detection/page-fetcher.js';

/**
 * Application logic for sources: list a user's sources a page at a time with their
 * activity, add one from a pasted URL (finding its feed first), and change one. Every
 * operation takes the owner's id and touches only their sources.
 */

const MS_PER_DAY = 86_400_000;

/** A stored source, as the application sees it. */
export interface Source {
  readonly id: string;
  readonly type: SourceType;
  readonly name: string;
  readonly url: string;
  readonly weight: number;
  readonly muted: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** The latest fetch of a source by the ingestion job. */
export interface LatestFetch {
  readonly finishedAt: Date;
  /** `null` when the fetch succeeded. */
  readonly failure: {
    readonly reason: FetchFailureReason;
    /** The job's own detail, when it recorded one. */
    readonly message: string | null;
  } | null;
}

/**
 * What happened around a source: its topics, its latest fetch, and what came of it since
 * the `since` the activity was loaded with.
 */
export interface SourceActivity {
  readonly topicIds: readonly string[];
  /** Items fetched since `since`. */
  readonly recentItemCount: number;
  /** Cards from the source in the user's batches built since `since`. */
  readonly shownCount: number;
  /** The source's items the user saved since `since`, each item once. */
  readonly savedCount: number;
  /** The source's items the user skipped since `since`, each item once. */
  readonly skippedCount: number;
  /** `null` when the source has never been fetched. */
  readonly latestFetch: LatestFetch | null;
}

/** A source with its activity: one row of the Sources screen. */
export interface SourceWithActivity {
  readonly source: Source;
  readonly activity: SourceActivity;
}

export interface NewSource {
  readonly id: string;
  readonly type: SourceType;
  readonly name: string;
  readonly url: string;
  readonly weight: number;
  readonly topicIds: readonly string[];
  readonly createdAt: Date;
}

export interface SourceChanges {
  readonly name?: string | undefined;
  readonly weight?: number | undefined;
  readonly muted?: boolean | undefined;
  readonly topicIds?: readonly string[] | undefined;
}

/** Data access the sources logic needs; `createSourcesStore` implements it on Postgres. */
export interface SourcesStore {
  /**
   * Up to `limit` of the user's sources, newest first, older than the source `before`
   * (all of them when `before` is `undefined`).
   */
  listPage(
    userId: string,
    page: { readonly before: string | undefined; readonly limit: number },
  ): Promise<readonly Source[]>;
  /**
   * Stores a new, unmuted source and its topics. Throws `ConflictError` when the user
   * already follows that URL, `InvalidInputError` for a topic that is not theirs.
   */
  insert(userId: string, source: NewSource): Promise<Source>;
  /**
   * Applies `changes` to the user's source; `undefined` when they have no source with that
   * id. Throws `InvalidInputError` for a topic that is not theirs.
   */
  update(
    userId: string,
    sourceId: string,
    change: { readonly changes: SourceChanges; readonly updatedAt: Date },
  ): Promise<Source | undefined>;
  /**
   * The activity of each of the user's sources in `sourceIds`, keyed by source id, with
   * items, cards and actions counted from `since`. A bounded number of queries, never one
   * per source.
   */
  loadActivity(
    userId: string,
    query: { readonly sourceIds: readonly string[]; readonly since: Date },
  ): Promise<ReadonlyMap<string, SourceActivity>>;
}

export interface SourcesServiceDependencies {
  readonly store: SourcesStore;
  readonly pageFetcher: PageFetcher;
  readonly now: () => Date;
}

/** What one request passes in: where it can be cancelled, and its request-scoped logger. */
export interface AddSourceContext {
  /** Aborted when the client goes away. */
  readonly signal: AbortSignal;
  /** Already carries the request id and user id. */
  readonly logger: Logger;
}

export interface SourcesListing {
  readonly sources: readonly SourceWithActivity[];
  /** Opaque cursor of the next page; `null` on the last page. */
  readonly nextCursor: string | null;
}

const NO_ACTIVITY: SourceActivity = {
  topicIds: [],
  recentItemCount: 0,
  shownCount: 0,
  savedCount: 0,
  skippedCount: 0,
  latestFetch: null,
};

/**
 * Where a page of sources starts: before the source with this id. Sources are listed
 * newest first by id, and UUIDv7 ids sort by creation time, so the id alone is a stable
 * keyset position while sources are added.
 */
const positionSchema = z.strictObject({ before: idSchema });

/** The feed's reason as an error on the `url` field, where the form shows it. */
function urlError(message: string): InvalidInputError {
  return new InvalidInputError(message, { url: [message] });
}

export function createSourcesService({ store, pageFetcher, now }: SourcesServiceDependencies) {
  /** Start of the stats window (`SOURCE_STATS_WINDOW_DAYS`, the `…Last30Days` counts). */
  const statsSince = (): Date => new Date(now().getTime() - SOURCE_STATS_WINDOW_DAYS * MS_PER_DAY);

  async function withActivity(
    userId: string,
    sources: readonly Source[],
  ): Promise<SourceWithActivity[]> {
    if (sources.length === 0) return [];
    const activity = await store.loadActivity(userId, {
      sourceIds: sources.map((source) => source.id),
      since: statsSince(),
    });
    return sources.map((source) => ({
      source,
      activity: activity.get(source.id) ?? NO_ACTIVITY,
    }));
  }

  async function oneWithActivity(userId: string, source: Source): Promise<SourceWithActivity> {
    const [row] = await withActivity(userId, [source]);
    if (row === undefined) throw new Error('A loaded source has no activity row');
    return row;
  }

  async function detectOrExplain(url: string, context: AddSourceContext): Promise<DetectedFeed> {
    try {
      return await detectFeed(url, pageFetcher, { signal: context.signal });
    } catch (error) {
      if (!(error instanceof FeedDetectionError)) throw error;
      // The host only: a pasted URL's path and query can carry tokens.
      context.logger.log('info', 'source.detection_failed', {
        reason: error.reason,
        host: new URL(url).host,
      });
      throw urlError(error.message);
    }
  }

  return {
    /** One page of the user's sources, newest first, with their activity. */
    async list(userId: string, { cursor, limit }: ListSourcesQuery): Promise<SourcesListing> {
      const before = cursor === undefined ? undefined : decodeCursor(cursor, positionSchema).before;
      // One extra row tells whether another page follows, without a count query.
      const rows = await store.listPage(userId, { before, limit: limit + 1 });
      const shown = rows.slice(0, limit);
      const lastShown = shown.at(-1);
      const hasMore = rows.length > limit;
      return {
        sources: await withActivity(userId, shown),
        nextCursor: hasMore && lastShown ? encodeCursor({ before: lastShown.id }) : null,
      };
    },

    /**
     * Adds a source from a pasted URL: finds its feed, then stores it under the feed's
     * title unless the user named it. New sources start unmuted.
     * Throws `InvalidInputError` (no usable feed, unknown topic) or `ConflictError`.
     */
    async add(
      userId: string,
      request: CreateSourceRequest,
      context: AddSourceContext,
    ): Promise<SourceWithActivity> {
      const detected = await detectOrExplain(request.url, context);
      if (detected.url.length > URL_MAX_CHARS) {
        throw urlError('The feed’s address is too long to store.');
      }
      const source = await store.insert(userId, {
        id: newId(),
        type: detected.type,
        name: request.name ?? detected.name,
        url: detected.url,
        weight: request.weight,
        topicIds: request.topicIds,
        createdAt: now(),
      });
      return oneWithActivity(userId, source);
    },

    /**
     * Changes a source's name, weight, muted flag or topics. Weight and muted are read by
     * ranking (`libs/ranking`) when the next batch is built: a muted source contributes
     * nothing, and weight multiplies every score from the source.
     * Throws `NotFoundError` or `InvalidInputError` (unknown topic).
     */
    async change(
      userId: string,
      sourceId: string,
      changes: UpdateSourceRequest,
    ): Promise<SourceWithActivity> {
      const source = await store.update(userId, sourceId, { changes, updatedAt: now() });
      if (source === undefined) throw new NotFoundError('source');
      return oneWithActivity(userId, source);
    },
  };
}

export type SourcesService = ReturnType<typeof createSourcesService>;
