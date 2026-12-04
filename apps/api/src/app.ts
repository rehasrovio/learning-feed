import { Auth } from '@auth/core';
import { createPostgresDatabase, type Database } from '@learning-feed/db';
import { REQUEST_ID_MAX_CHARS, type HealthResponse } from '@learning-feed/shared';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { requestId } from 'hono/request-id';
import type { Kysely } from 'kysely';
import { AUTH_BASE_PATH, buildAuthConfig } from './auth/auth-config.js';
import { meHandler } from './auth/me-route.js';
import { requireSession } from './auth/require-session.js';
import { loadConfig, type ApiConfig } from './config/config.js';
import type { AppEnv, UserEnv } from './http/app-env.js';
import { ApiError, createErrorHandler, notFoundHandler } from './http/errors.js';
import { stdoutLogger, withFields, type Logger } from './observability/logger.js';
import { topicsRoutes } from './topics/topics-routes.js';
import { createTopicsService } from './topics/topics-service.js';
import { createTopicsStore } from './topics/topics-store.js';
import { requireUser } from './users/require-user.js';
import { createUsersStore } from './users/users-store.js';
import { createGuardedPageFetcher } from './sources/feed-detection/guarded-page-fetcher.js';
import type { PageFetcher } from './sources/feed-detection/page-fetcher.js';
import { sourcesRoutes } from './sources/sources-routes.js';
import { createSourcesService } from './sources/sources-service.js';
import { createSourcesStore } from './sources/sources-store.js';
import { interactionsRoutes } from './interactions/interactions-routes.js';
import { createInteractionsService } from './interactions/interactions-service.js';
import { createInteractionsStore } from './interactions/interactions-store.js';
import { todayRoutes } from './today/today-routes.js';
import { createTodayService } from './today/today-service.js';
import { createTodayStore } from './today/today-store.js';

const REQUEST_ID_HEADER = 'X-Request-Id';

/**
 * Largest request body the data routes accept. Their JSON bodies are a few hundred bytes
 * (a topic name is at most 60 characters); 16 KiB leaves room for later resources while
 * refusing anything that is clearly not a real request (AGENTS.md §10).
 */
export const REQUEST_BODY_MAX_BYTES = 16 * 1024;

/**
 * Largest `POST /v1/interactions` body. It carries up to 100 queued actions
 * (`INTERACTIONS_PER_REQUEST_MAX`) of about 200 bytes each, which does not fit in
 * `REQUEST_BODY_MAX_BYTES`; 64 KiB fits a full request with room for long timestamps.
 */
export const INTERACTIONS_BODY_MAX_BYTES = 64 * 1024;

/** Path of the one data route allowed the larger body. */
const INTERACTIONS_PATH = '/v1/interactions';

/** Refuses a body over `maxSize` bytes with `413 payload_too_large`. */
function limitBody(maxSize: number) {
  return bodyLimit({
    maxSize,
    onError: () => {
      throw new ApiError(
        'payload_too_large',
        `The request body is larger than ${String(maxSize)} bytes.`,
      );
    },
  });
}

export interface AppDependencies {
  readonly config: ApiConfig;
  readonly logger: Logger;
  /** The database (Neon in production, PGlite in tests). */
  readonly db: Kysely<Database>;
  /** Replaces the network for calls to Google; only tests set it. */
  readonly googleFetch?: typeof fetch;
  /** Reads pasted URLs when adding a source; tests pass recorded pages. */
  readonly pageFetcher?: PageFetcher;
  /** The current time; tests pass a fixed clock. */
  readonly now?: () => Date;
}

/**
 * Builds the API. Kept as a factory so tests and each runtime adapter
 * (Vercel functions, a local Node server) get their own instance.
 *
 * Public: `/health` and the Auth.js routes under `/auth`. Every other path,
 * including unknown ones, needs the allowed user's session. The data routes live under
 * `/v1` and act on the signed-in user's own rows only.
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

  app.route('/v1', dataRoutes(dependencies));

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
  const config = loadConfig(environment);
  return createApp({
    config,
    logger: stdoutLogger,
    db: createPostgresDatabase(config.databaseUrl),
  });
}

/**
 * The versioned data routes. Each request has a size limit, and its session is resolved
 * to the caller's `users` row, whose id scopes every query below.
 */
function dataRoutes({ db, logger, pageFetcher, now }: AppDependencies): Hono<UserEnv> {
  const v1 = new Hono<UserEnv>();
  const defaultLimit = limitBody(REQUEST_BODY_MAX_BYTES);
  const interactionsLimit = limitBody(INTERACTIONS_BODY_MAX_BYTES);
  v1.use((context, next) =>
    context.req.path === INTERACTIONS_PATH
      ? interactionsLimit(context, next)
      : defaultLimit(context, next),
  );
  v1.use(requireUser(createUsersStore(db)));
  const clock = now ?? (() => new Date());

  v1.route('/topics', topicsRoutes({ topics: createTopicsService(createTopicsStore(db)), logger }));
  v1.route(
    '/sources',
    sourcesRoutes({
      sources: createSourcesService({
        store: createSourcesStore(db),
        pageFetcher: pageFetcher ?? createGuardedPageFetcher(),
        now: clock,
      }),
      logger,
    }),
  );
  v1.route(
    '/today',
    todayRoutes({ today: createTodayService({ store: createTodayStore(db), now: clock }) }),
  );
  v1.route(
    '/interactions',
    interactionsRoutes({
      interactions: createInteractionsService({ store: createInteractionsStore(db), now: clock }),
      logger,
    }),
  );
  return v1;
}
