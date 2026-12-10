import {
  idSchema,
  listContentQuerySchema,
  type ContentDetail,
  type ListContentResponse,
} from '@learning-feed/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import { NotFoundError } from '../common/domain-errors.js';
import type { UserEnv } from '../http/app-env.js';
import { parseRequestPart } from '../http/validation.js';
import type { ContentReaderStore } from './content-reader-store.js';

const contentPathSchema = z.object({ id: idSchema });

/**
 * Published content is private to signed-in users and changes only when a new version
 * is published, so clients revalidate with the version's ETag rather than download again.
 */
const CACHE_CONTROL = 'private, no-cache';

export interface ContentRoutesDependencies {
  readonly content: ContentReaderStore;
}

/** `/v1/content`: the published library for readers. Drafts never appear here. */
export function contentRoutes({ content }: ContentRoutesDependencies): Hono<UserEnv> {
  const routes = new Hono<UserEnv>();

  routes.get('/', async (context) => {
    const query = parseRequestPart(listContentQuerySchema, context.req.query(), 'query');
    const page = await content.list(query);
    const body: ListContentResponse = { items: [...page.items], nextCursor: page.nextCursor };
    return context.json(body);
  });

  routes.get('/:id', async (context) => {
    const { id } = parseRequestPart(contentPathSchema, context.req.param(), 'path');
    const detail: ContentDetail | undefined = await content.get(id);
    if (detail === undefined) throw new NotFoundError('content');

    const etag = `"${detail.id}-v${String(detail.version)}"`;
    context.header('ETag', etag);
    context.header('Cache-Control', CACHE_CONTROL);
    if (context.req.header('if-none-match') === etag) return context.body(null, 304);
    return context.json(detail);
  });

  return routes;
}
