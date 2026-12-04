import type { Database, SourceRow } from '@learning-feed/db';
import {
  URL_MAX_CHARS,
  idSchema,
  type CreateSourceRequest,
  type ListSourcesQuery,
  type ListSourcesResponse,
  type SourceView,
  type UpdateSourceRequest,
} from '@learning-feed/shared';
import type { Kysely } from 'kysely';
import { z } from 'zod';
import { decodeCursor, encodeCursor } from '../common/cursor.js';
import { InvalidInputError, NotFoundError } from '../common/domain-errors.js';
import type { Logger } from '../observability/logger.js';
import { detectFeed, FeedDetectionError, type DetectedFeed } from './feed-detection/detect-feed.js';
import type { PageFetcher } from './feed-detection/page-fetcher.js';
import { insertSource, loadSourceViews, selectSourcePage, updateSource } from './sources-store.js';

/** Window of the per-source item count, matching `itemsLast30Days` in the shared contract. */
export const STATS_WINDOW_DAYS = 30;
const MS_PER_DAY = 86_400_000;

export interface SourcesDependencies {
  readonly db: Kysely<Database>;
  readonly pageFetcher: PageFetcher;
  readonly now: () => Date;
  /** Already carries the request id and user id. */
  readonly logger: Logger;
}

/**
 * Where a page of sources starts: before the source with this id. Sources are listed
 * newest first by id, and UUIDv7 ids sort by creation time, so the id alone is a stable
 * keyset position while sources are added.
 */
const sourcesPagePositionSchema = z.strictObject({ before: idSchema });

/** The feed's reason as an error on the `url` field, where the form shows it. */
function urlError(message: string): InvalidInputError {
  return new InvalidInputError(message, { url: [message] });
}

function itemsSince(now: Date): Date {
  return new Date(now.getTime() - STATS_WINDOW_DAYS * MS_PER_DAY);
}

async function viewOf(
  deps: SourcesDependencies,
  userId: string,
  row: SourceRow,
): Promise<SourceView> {
  const [view] = await loadSourceViews(deps.db, {
    userId,
    rows: [row],
    itemsSince: itemsSince(deps.now()),
  });
  if (view === undefined) throw new Error('A loaded source has no view');
  return view;
}

async function detectOrLog(
  deps: SourcesDependencies,
  url: string,
  signal: AbortSignal,
): Promise<DetectedFeed> {
  try {
    return await detectFeed(url, deps.pageFetcher, signal);
  } catch (error) {
    if (!(error instanceof FeedDetectionError)) throw error;
    // The host only: a pasted URL's path and query can carry tokens.
    deps.logger.log('info', 'source.detection_failed', {
      reason: error.reason,
      host: new URL(url).host,
    });
    throw urlError(error.message);
  }
}

/** One page of the user's sources, newest first, with their stats. */
export async function listSources(
  deps: SourcesDependencies,
  userId: string,
  { cursor, limit }: ListSourcesQuery,
): Promise<ListSourcesResponse> {
  const beforeId =
    cursor === undefined ? null : decodeCursor(cursor, sourcesPagePositionSchema).before;

  // One extra row says whether another page follows, without a count query.
  const rows = await selectSourcePage(deps.db, { userId, beforeId, limit: limit + 1 });
  const pageRows = rows.slice(0, limit);
  const last = pageRows.at(-1);
  const items = await loadSourceViews(deps.db, {
    userId,
    rows: pageRows,
    itemsSince: itemsSince(deps.now()),
  });
  return {
    items,
    nextCursor:
      rows.length > limit && last !== undefined ? encodeCursor({ before: last.id }) : null,
  };
}

/**
 * Adds a source from a pasted URL: finds its feed, then stores it under the feed's title
 * unless the user named it. New sources start unmuted.
 * Throws `InvalidInputError` (no usable feed, unknown topic) or `ConflictError`.
 */
export async function addSource(
  deps: SourcesDependencies,
  userId: string,
  request: CreateSourceRequest,
  signal: AbortSignal,
): Promise<SourceView> {
  const detected = await detectOrLog(deps, request.url, signal);
  if (detected.url.length > URL_MAX_CHARS) {
    throw urlError('The feed’s address is too long to store.');
  }

  const row = await insertSource(deps.db, {
    userId,
    type: detected.type,
    name: request.name ?? detected.name,
    url: detected.url,
    weight: request.weight,
    topicIds: request.topicIds,
    now: deps.now(),
  });
  deps.logger.log('info', 'source.added', { sourceId: row.id, type: row.type });
  return viewOf(deps, userId, row);
}

/**
 * Changes a source's name, weight, muted flag or topics. Weight and muted are read by
 * ranking (`libs/ranking`) when the next batch is built: a muted source contributes
 * nothing, and weight multiplies every score from the source.
 * Throws `NotFoundError` or `InvalidInputError` (unknown topic).
 */
export async function changeSource(
  deps: SourcesDependencies,
  userId: string,
  sourceId: string,
  changes: UpdateSourceRequest,
): Promise<SourceView> {
  const row = await updateSource(deps.db, { userId, sourceId, changes, now: deps.now() });
  if (row === null) throw new NotFoundError('source');
  deps.logger.log('info', 'source.updated', {
    sourceId,
    fields: Object.entries(changes)
      .filter(([, value]) => value !== undefined)
      .map(([field]) => field)
      .join(','),
  });
  return viewOf(deps, userId, row);
}
