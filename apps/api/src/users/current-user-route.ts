import type { CurrentUserResponse } from '@learning-feed/shared';
import { Hono } from 'hono';
import type { UserEnv } from '../http/app-env.js';

/** `GET /v1/me`: the caller's email and role, so the web app can show the Studio link. */
export function currentUserRoutes(): Hono<UserEnv> {
  const routes = new Hono<UserEnv>();
  routes.get('/', (context) => {
    const { email, role } = context.var.user;
    const body: CurrentUserResponse = { email, role };
    return context.json(body);
  });
  return routes;
}
