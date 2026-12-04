import type { FetchFailureReason } from '@learning-feed/db';
import {
  FETCH_ERROR_MAX_CHARS,
  createSourceRequestSchema,
  idSchema,
  listSourcesQuerySchema,
  updateSourceRequestSchema,
  type CreateSourceResponse,
  type ListSourcesResponse,
  type SourceView,
  type UpdateSourceResponse,
} from '@learning-feed/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { UserEnv } from '../http/app-env.js';
import { parseJsonBody, parseRequestPart } from '../http/validation.js';
import { withFields, type Logger } from '../observability/logger.js';
import type { LatestFetch, SourceWithActivity, SourcesService } from './sources-service.js';

/** Path of one source: `/v1/sources/:id`. */
const sourcePathSchema = z.object({ id: idSchema });

/** Text shown for a failed fetch that recorded no message of its own. */
const FAILURE_REASON_TEXT: Readonly<Record<FetchFailureReason, string>> = {
  timeout: 'Timed out',
  network: 'Could not connect',
  http_status: 'The site answered with an error',
  too_large: 'The feed was too large',
  invalid_feed: 'The feed could not be read',
  cancelled: 'The fetch was cancelled',
  unexpected: 'Something went wrong',
};

function fetchErrorText(failure: NonNullable<LatestFetch['failure']>): string {
  const text = failure.message ?? FAILURE_REASON_TEXT[failure.reason];
  return text.length > FETCH_ERROR_MAX_CHARS ? text.slice(0, FETCH_ERROR_MAX_CHARS) : text;
}

function toView({ source, activity }: SourceWithActivity): SourceView {
  const { latestFetch } = activity;
  return {
    id: source.id,
    type: source.type,
    name: source.name,
    url: source.url,
    weight: source.weight,
    muted: source.muted,
    topicIds: [...activity.topicIds],
    createdAt: source.createdAt.toISOString(),
    updatedAt: source.updatedAt.toISOString(),
    stats: {
      itemsLast30Days: activity.recentItemCount,
      // Interactions are not stored yet (LF-5), so saves cannot be counted.
      savedLast30Days: null,
      lastFetchedAt: latestFetch?.finishedAt.toISOString() ?? null,
      lastFetchError: latestFetch?.failure ? fetchErrorText(latestFetch.failure) : null,
    },
  };
}

/** The changed fields' names, for the log: never their values. */
function changedFields(changes: Readonly<Record<string, unknown>>): string {
  return Object.entries(changes)
    .filter(([, value]) => value !== undefined)
    .map(([field]) => field)
    .join(',');
}

export interface SourcesRoutesDependencies {
  readonly sources: SourcesService;
  readonly logger: Logger;
}

/**
 * `/v1/sources`: list (paginated), add from a pasted URL, and change weight, muted, name
 * or topics. Handlers only validate input against the shared schemas, call the sources
 * service with the current user's id, and shape the response; failures become responses
 * in the central error handler.
 */
export function sourcesRoutes({ sources, logger }: SourcesRoutesDependencies): Hono<UserEnv> {
  const routes = new Hono<UserEnv>();

  routes.get('/', async (context) => {
    const query = parseRequestPart(listSourcesQuerySchema, context.req.query(), 'query');
    const listing = await sources.list(context.var.user.id, query);
    const body: ListSourcesResponse = {
      items: listing.sources.map(toView),
      nextCursor: listing.nextCursor,
    };
    return context.json(body);
  });

  routes.post('/', async (context) => {
    const request = await parseJsonBody(context, createSourceRequestSchema);
    const requestLogger = withFields(logger, {
      requestId: context.var.requestId,
      userId: context.var.user.id,
    });
    const added = await sources.add(context.var.user.id, request, {
      signal: context.req.raw.signal,
      logger: requestLogger,
    });
    requestLogger.log('info', 'source.added', {
      sourceId: added.source.id,
      type: added.source.type,
    });
    const body: CreateSourceResponse = toView(added);
    return context.json(body, 201);
  });

  routes.patch('/:id', async (context) => {
    const { id: sourceId } = parseRequestPart(sourcePathSchema, context.req.param(), 'path');
    const changes = await parseJsonBody(context, updateSourceRequestSchema);
    const changed = await sources.change(context.var.user.id, sourceId, changes);
    logger.log('info', 'source.updated', {
      requestId: context.var.requestId,
      userId: context.var.user.id,
      sourceId,
      fields: changedFields(changes),
    });
    const body: UpdateSourceResponse = toView(changed);
    return context.json(body);
  });

  return routes;
}
