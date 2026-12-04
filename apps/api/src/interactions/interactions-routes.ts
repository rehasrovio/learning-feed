import {
  recordInteractionsRequestSchema,
  type RecordInteractionsResponse,
} from '@learning-feed/shared';
import { Hono } from 'hono';
import type { UserEnv } from '../http/app-env.js';
import { parseJsonBody } from '../http/validation.js';
import type { Logger } from '../observability/logger.js';
import type { InteractionsService } from './interactions-service.js';

export interface InteractionsRoutesDependencies {
  readonly interactions: InteractionsService;
  readonly logger: Logger;
}

/**
 * `/v1/interactions`: records the signed-in user's actions on cards. The handler only
 * validates the body against the shared schema, calls the service with the current
 * user's id, and returns one result per action.
 */
export function interactionsRoutes({
  interactions,
  logger,
}: InteractionsRoutesDependencies): Hono<UserEnv> {
  const routes = new Hono<UserEnv>();

  routes.post('/', async (context) => {
    const request = await parseJsonBody(context, recordInteractionsRequestSchema);
    const body: RecordInteractionsResponse = await interactions.record(
      context.var.user.id,
      request,
    );
    const recorded = body.results.filter((result) => result.status === 'recorded').length;
    logger.log('info', 'interactions.recorded', {
      requestId: context.var.requestId,
      userId: context.var.user.id,
      recorded,
      duplicates: body.results.length - recorded,
    });
    return context.json(body);
  });

  return routes;
}
