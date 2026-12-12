import { libraryQuerySchema, type LibraryResponse } from '@learning-feed/shared';
import { Hono } from 'hono';
import type { UserEnv } from '../http/app-env.js';
import { parseRequestPart } from '../http/validation.js';
import type { LibraryStore } from './library-store.js';

export interface LibraryRoutesDependencies {
  readonly library: LibraryStore;
}

/**
 * `/v1/library` (LF-19): what the signed-in user saved, to revisit. Changes go through
 * `POST /v1/interactions` (`open`, `done`, `unsave`, `save`), so this route only reads.
 */
export function libraryRoutes({ library }: LibraryRoutesDependencies): Hono<UserEnv> {
  const routes = new Hono<UserEnv>();

  routes.get('/', async (context) => {
    const query = parseRequestPart(libraryQuerySchema, context.req.query(), 'query');
    const page = await library.list(context.var.user.id, query);
    const body: LibraryResponse = { items: [...page.items], nextCursor: page.nextCursor };
    return context.json(body);
  });

  return routes;
}
