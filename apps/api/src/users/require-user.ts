import type { MiddlewareHandler } from 'hono';
import type { UserEnv } from '../http/app-env.js';
import { ApiError } from '../http/errors.js';
import type { Logger } from '../observability/logger.js';
import type { UsersStore } from './users-store.js';

/**
 * Resolves the session's email (set by `requireSession`) to its `users` row, creating it
 * on the first authorised request, and exposes it as `context.var.user`. A blocked
 * account is refused with `403 forbidden` (LF-61). Mounted on the data routes only, so
 * `/health`, `/auth/*` and `/me` never touch the database.
 */
export function requireUser(users: UsersStore, logger: Logger): MiddlewareHandler<UserEnv> {
  return async (context, next) => {
    const { email } = context.var.identity;
    const { id, role, blocked } = await users.findOrCreateByEmail(email);
    if (blocked) {
      logger.log('warn', 'auth.request.blocked', {
        requestId: context.get('requestId'),
        userId: id,
      });
      throw new ApiError('forbidden', 'This account is blocked.');
    }
    context.set('user', { id, email, role });
    await next();
  };
}
