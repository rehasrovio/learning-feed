import type { MiddlewareHandler } from 'hono';
import type { UserEnv } from '../http/app-env.js';
import type { UsersStore } from './users-store.js';

/**
 * Resolves the session's email (set by `requireSession`) to its `users` row, creating it
 * on the first authorised request, and exposes it as `context.var.user`. Mounted on the
 * data routes only, so `/health`, `/auth/*` and `/me` never touch the database.
 */
export function requireUser(users: UsersStore): MiddlewareHandler<UserEnv> {
  return async (context, next) => {
    const { email } = context.var.identity;
    const id = await users.findOrCreateIdByEmail(email);
    context.set('user', { id, email });
    await next();
  };
}
