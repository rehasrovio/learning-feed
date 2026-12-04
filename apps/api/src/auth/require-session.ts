import { getToken } from '@auth/core/jwt';
import type { MiddlewareHandler } from 'hono';
import type { ApiConfig } from '../config/config.js';
import type { AppEnv } from '../http/app-env.js';
import { ApiError } from '../http/errors.js';
import { maskEmail, type Logger } from '../observability/logger.js';
import { isAllowedEmail } from './allow-list.js';
import { SESSION_COOKIE_NAME } from './auth-config.js';

export interface RequireSessionDependencies {
  readonly config: ApiConfig;
  readonly logger: Logger;
}

/**
 * Authorises a request on the server. Without a session cookie that decrypts
 * with AUTH_SECRET and has not expired, the request is refused with 401. A
 * valid session for any email but the allowed one (for example after the
 * allow-list changed) is refused with 403. Otherwise the identity is exposed
 * to handlers as `context.var.identity`.
 */
export function requireSession({
  config,
  logger,
}: RequireSessionDependencies): MiddlewareHandler<AppEnv> {
  return async (context, next) => {
    const token = await getToken({
      req: context.req.raw,
      secret: config.auth.secret,
      secureCookie: true,
      cookieName: SESSION_COOKIE_NAME,
      salt: SESSION_COOKIE_NAME,
    });

    const email = token?.email;
    if (typeof email !== 'string') {
      throw new ApiError('unauthenticated', 'Sign in to use the API.');
    }

    if (!isAllowedEmail(email, config.auth.allowedEmail)) {
      logger.log('warn', 'auth.request.forbidden', {
        requestId: context.get('requestId'),
        email: maskEmail(email),
      });
      throw new ApiError('forbidden', 'This account may not use the API.');
    }

    context.set('identity', { email: email.trim().toLowerCase() });
    await next();
  };
}
