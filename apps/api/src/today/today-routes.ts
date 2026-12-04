import { todayQuerySchema, type TodayResponse } from '@learning-feed/shared';
import { Hono } from 'hono';
import type { UserEnv } from '../http/app-env.js';
import { parseRequestPart } from '../http/validation.js';
import type { TodayService } from './today-service.js';

export interface TodayRoutesDependencies {
  readonly today: TodayService;
}

/**
 * `/v1/today`: the signed-in user's batch for one local day. The handler only validates
 * the query against the shared schema, calls the Today service with the current user's
 * id, and returns its answer.
 */
export function todayRoutes({ today }: TodayRoutesDependencies): Hono<UserEnv> {
  const routes = new Hono<UserEnv>();

  routes.get('/', async (context) => {
    const query = parseRequestPart(todayQuerySchema, context.req.query(), 'query');
    const body: TodayResponse = await today.get(context.var.user.id, query);
    return context.json(body);
  });

  return routes;
}
