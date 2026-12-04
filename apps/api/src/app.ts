import { Auth } from '@auth/core';
import { REQUEST_ID_MAX_CHARS, type HealthResponse } from '@learning-feed/shared';
import { Hono } from 'hono';
import { requestId } from 'hono/request-id';
import { AUTH_BASE_PATH, buildAuthConfig } from './auth/auth-config.js';
import { meHandler } from './auth/me-route.js';
import { requireSession } from './auth/require-session.js';
import { loadConfig, type ApiConfig } from './config/config.js';
import type { AppEnv } from './http/app-env.js';
import { createErrorHandler, notFoundHandler } from './http/errors.js';
import { stdoutLogger, withFields, type Logger } from './observability/logger.js';

const REQUEST_ID_HEADER = 'X-Request-Id';

export interface AppDependencies {
  readonly config: ApiConfig;
  readonly logger: Logger;
  /** Replaces the network for calls to Google; only tests set it. */
  readonly googleFetch?: typeof fetch;
}

/**
 * Builds the API. Kept as a factory so tests and each runtime adapter
 * (Vercel functions, a local Node server) get their own instance.
 *
 * Public: `/health` and the Auth.js routes under `/auth`. Every other path,
 * including unknown ones, needs the allowed user's session.
 */
export function createApp(dependencies: AppDependencies): Hono<AppEnv> {
  const app = new Hono<AppEnv>();

  // An incoming X-Request-Id is reused only if it fits the shared error schema.
  app.use(requestId({ limitLength: REQUEST_ID_MAX_CHARS }));

  // Liveness only: answers without touching the database, so it stays cheap.
  app.get('/health', (context) => {
    const body: HealthResponse = { status: 'ok' };
    return context.json(body);
  });

  // The config is built per request so Auth.js' sign-in logs carry this request's id;
  // that is cheap (an object and the Google provider description, no I/O). Auth.js
  // builds its own Response, which the request-id middleware cannot decorate, so the
  // header is added here.
  app.on(['GET', 'POST'], `${AUTH_BASE_PATH}/*`, async (context) => {
    const requestIdValue = context.var.requestId;
    const logger = withFields(dependencies.logger, { requestId: requestIdValue });
    const response = await Auth(context.req.raw, buildAuthConfig({ ...dependencies, logger }));
    const headers = new Headers(response.headers);
    headers.set(REQUEST_ID_HEADER, requestIdValue);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  });

  // Registered after the public routes: Hono runs handlers in registration
  // order and the public ones answer without calling `next`, so this guard
  // covers everything below it and every unmatched path.
  app.use(requireSession(dependencies));

  app.get('/me', meHandler);

  app.notFound(notFoundHandler);
  app.onError(createErrorHandler(dependencies.logger));

  return app;
}

/**
 * Builds the API from environment variables, refusing to start (by throwing
 * `ConfigError`) when they are missing or invalid.
 */
export function createAppFromEnvironment(
  environment: Readonly<Record<string, string | undefined>> = process.env,
): Hono<AppEnv> {
  return createApp({ config: loadConfig(environment), logger: stdoutLogger });
}
