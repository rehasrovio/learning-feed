import type { CurrentUserResponse } from '@learning-feed/shared';
import { Hono } from 'hono';
import { deleteCookie } from 'hono/cookie';
import { SESSION_COOKIE_NAME } from '../auth/auth-config.js';
import type { UserEnv } from '../http/app-env.js';
import type { Logger } from '../observability/logger.js';
import type { UsersStore } from './users-store.js';

export interface CurrentUserDependencies {
  readonly users: UsersStore;
  readonly logger: Logger;
  readonly now: () => Date;
}

/**
 * `GET /v1/me`: the caller's email and role, so the web app can show the Studio link.
 * `DELETE /v1/me` (LF-61): deletes the caller's account and all their data, then ends the
 * session by expiring its cookie, so the next request does not recreate the account.
 */
export function currentUserRoutes({ users, logger, now }: CurrentUserDependencies): Hono<UserEnv> {
  const routes = new Hono<UserEnv>();
  routes.get('/', (context) => {
    const { email, role } = context.var.user;
    const body: CurrentUserResponse = { email, role };
    return context.json(body);
  });
  routes.delete('/', async (context) => {
    const { id } = context.var.user;
    await users.deleteAccount(id, now());
    logger.log('info', 'account.deleted', { requestId: context.get('requestId'), userId: id });
    deleteCookie(context, SESSION_COOKIE_NAME, { path: '/', secure: true });
    return context.body(null, 204);
  });
  return routes;
}
