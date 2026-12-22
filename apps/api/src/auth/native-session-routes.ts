import { encode } from '@auth/core/jwt';
import {
  createNativeSessionRequestSchema,
  type NativeSessionResponse,
} from '@learning-feed/shared';
import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';
import type { ApiConfig } from '../config/config.js';
import type { AppEnv } from '../http/app-env.js';
import { ApiError } from '../http/errors.js';
import { parseJsonBody } from '../http/validation.js';
import { maskEmail, type Logger } from '../observability/logger.js';
import { isAllowedEmail } from './allow-list.js';
import { SESSION_COOKIE_NAME, SESSION_MAX_AGE_SECONDS } from './auth-config.js';
import { createIdentityTokenVerifier } from './identity-token.js';

interface NativeSessionDependencies {
  readonly config: ApiConfig;
  readonly logger: Logger;
  readonly now?: () => Date;
}

interface NativeSignInDependencies extends NativeSessionDependencies {
  readonly nativeAppId: string;
  readonly identityKeysFetch?: typeof fetch;
}

/** The same encrypted token Auth.js keeps in the web app's cookie, so one guard reads both. */
async function createSession(
  claims: { email: string; sub?: string },
  secret: string,
): Promise<NativeSessionResponse> {
  const expiresAt = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000).toISOString();
  const token = await encode({
    token: claims,
    secret,
    salt: SESSION_COOKIE_NAME,
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
  return { token, expiresAt };
}

/** `POST /session` (public): exchanges a Google or Apple ID token for a session token. */
export function nativeSignInRoutes({
  config,
  logger,
  nativeAppId,
  identityKeysFetch,
  now = () => new Date(),
}: NativeSignInDependencies): Hono<AppEnv> {
  const verifier = createIdentityTokenVerifier({
    // On phones Google issues the token for the web client, given to its SDK as
    // `webClientId`; Apple issues it for the app itself.
    audiences: { google: config.auth.googleClientId, apple: nativeAppId },
    now,
    ...(identityKeysFetch === undefined ? {} : { fetch: identityKeysFetch }),
  });
  const routes = new Hono<AppEnv>();

  routes.post('/', async (context) => {
    const { provider, idToken } = await parseJsonBody(context, createNativeSessionRequestSchema);
    const { requestId } = context.var;
    const identity = await verifier.verify(provider, idToken);
    if (identity === null) {
      logger.log('warn', 'auth.native_sign_in.refused', { requestId, provider });
      throw new ApiError('unauthenticated', 'That sign-in could not be verified. Try again.');
    }
    if (!isAllowedEmail(identity.email, config.auth.allowedEmail)) {
      logger.log('warn', 'auth.native_sign_in.forbidden', {
        requestId,
        provider,
        email: maskEmail(identity.email),
      });
      throw new ApiError('forbidden', 'This account may not use the API.');
    }
    logger.log('info', 'auth.native_sign_in.allowed', { requestId, provider });
    context.header('Cache-Control', 'no-store');
    return context.json(
      await createSession({ email: identity.email, sub: identity.subject }, config.auth.secret),
    );
  });
  return routes;
}

/** `POST /session/refresh` (signed): a new token with a fresh expiry, for the phone app. */
export function nativeSessionRefreshRoutes({ config }: NativeSessionDependencies): Hono<AppEnv> {
  const routes = new Hono<AppEnv>();
  routes.post('/refresh', async (context) => {
    // Never for a browser's cookie: that session is `HttpOnly` so that page scripts cannot
    // read it, and answering here would hand it to them.
    if (getCookie(context, SESSION_COOKIE_NAME) !== undefined) {
      throw new ApiError('forbidden', 'Only the phone app may renew its session here.');
    }
    context.header('Cache-Control', 'no-store');
    return context.json(
      await createSession({ email: context.var.identity.email }, config.auth.secret),
    );
  });
  return routes;
}
