import type { MiddlewareHandler } from 'hono';
import type { UserEnv } from '../http/app-env.js';
import { ApiError } from '../http/errors.js';

/**
 * Lets only editors through; everyone else gets `403 forbidden`. Mounted after
 * `requireUser`, on the Content Studio routes under `/v1/studio` (decision 0004).
 */
export function requireEditor(): MiddlewareHandler<UserEnv> {
  return async (context, next) => {
    if (context.var.user.role !== 'editor') {
      throw new ApiError('forbidden', 'Only editors can use the Content Studio.');
    }
    await next();
  };
}
