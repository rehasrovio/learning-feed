import {
  createSourceRequestSchema,
  idSchema,
  listSourcesQuerySchema,
  updateSourceRequestSchema,
  type CreateSourceResponse,
  type ListSourcesResponse,
  type UpdateSourceResponse,
} from '@learning-feed/shared';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { UserEnv } from '../http/app-env.js';
import { parseJsonBody, parseRequestPart } from '../http/validation.js';
import { withFields } from '../observability/logger.js';
import {
  addSource,
  changeSource,
  listSources,
  type SourcesDependencies,
} from './sources-service.js';

/** Path of one source: `/v1/sources/:id`. */
const sourcePathSchema = z.object({ id: idSchema });

/**
 * `/v1/sources`: list (paginated), add from a pasted URL, and change weight, muted, name
 * or topics. Mounted under `/v1`, behind the session, the user resolution and the body
 * limit; every call is scoped to `context.var.user.id`. Handlers only validate, call the
 * service and shape the response; failures become responses in the central error handler.
 */
export function sourcesRoutes(deps: SourcesDependencies): Hono<UserEnv> {
  const routes = new Hono<UserEnv>();

  const serviceFor = (context: Context<UserEnv>): SourcesDependencies => ({
    ...deps,
    logger: withFields(deps.logger, {
      requestId: context.var.requestId,
      userId: context.var.user.id,
    }),
  });

  routes.get('/', async (context) => {
    const query = parseRequestPart(listSourcesQuerySchema, context.req.query(), 'query');
    const body: ListSourcesResponse = await listSources(
      serviceFor(context),
      context.var.user.id,
      query,
    );
    return context.json(body);
  });

  routes.post('/', async (context) => {
    const request = await parseJsonBody(context, createSourceRequestSchema);
    const body: CreateSourceResponse = await addSource(
      serviceFor(context),
      context.var.user.id,
      request,
      context.req.raw.signal,
    );
    return context.json(body, 201);
  });

  routes.patch('/:id', async (context) => {
    const { id } = parseRequestPart(sourcePathSchema, context.req.param(), 'path');
    const changes = await parseJsonBody(context, updateSourceRequestSchema);
    const body: UpdateSourceResponse = await changeSource(
      serviceFor(context),
      context.var.user.id,
      id,
      changes,
    );
    return context.json(body);
  });

  return routes;
}
