import { Auth } from '@auth/core';
import { createPostgresDatabase, type Database } from '@learning-feed/db';
import { REQUEST_ID_MAX_CHARS } from '@learning-feed/shared';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { requestId } from 'hono/request-id';
import type { Kysely } from 'kysely';
import { AUTH_PATH, buildAuthConfig } from './auth/auth-config.js';
import { meHandler } from './auth/me-route.js';
import { nativeSessionRefreshRoutes, nativeSignInRoutes } from './auth/native-session-routes.js';
import { requireSession } from './auth/require-session.js';
import { loadConfig, type ApiConfig } from './config/config.js';
import type { AppEnv, UserEnv } from './http/app-env.js';
import {
  createDatabaseProbe,
  livenessRoutes,
  readinessRoutes,
  type DatabaseProbe,
} from './health/health-routes.js';
import { ApiError, createErrorHandler, notFoundHandler } from './http/errors.js';
import { stdoutLogger, withFields, type Logger } from './observability/logger.js';
import { settingsRoutes } from './settings/settings-routes.js';
import { clientErrorsRoutes } from './client-errors/client-errors-routes.js';
import { subjectsRoutes } from './subjects/subjects-routes.js';
import { createSubjectsStore } from './subjects/subjects-store.js';
import { createSettingsService } from './settings/settings-service.js';
import { createSettingsStore } from './settings/settings-store.js';
import { requireUser } from './users/require-user.js';
import { createRequestCounter, rateLimit } from './rate-limit/rate-limit.js';
import { createUsersStore } from './users/users-store.js';
import { interactionsRoutes } from './interactions/interactions-routes.js';
import { createInteractionsService } from './interactions/interactions-service.js';
import { createInteractionsStore } from './interactions/interactions-store.js';
import { todayRoutes } from './today/today-routes.js';
import { currentUserRoutes } from './users/current-user-route.js';
import { createContentReaderStore } from './content/content-reader-store.js';
import { libraryRoutes } from './library/library-routes.js';
import { createLibraryStore } from './library/library-store.js';
import { contentRoutes } from './content/content-routes.js';
import { createAuditStore } from './audit/audit-store.js';
import { createBacklogStore } from './content/backlog-store.js';
import { studioRoutes } from './content/studio-routes.js';
import { createStudioStore } from './content/studio-store.js';
import { createTodayService } from './today/today-service.js';
import { createTodayStore } from './today/today-store.js';
import { createFirstBatchBuilder } from './today/first-batch.js';

const REQUEST_ID_HEADER = 'X-Request-Id';
/** The phone app's sign-in and its renewal (LF-83). */
const NATIVE_SESSION_PATH = '/session';

/**
 * Largest request body the data routes accept. Their JSON bodies are a few hundred bytes
 * (a subject list is a few slugs); 16 KiB leaves room for later resources while
 * refusing anything that is clearly not a real request (AGENTS.md §10).
 */
export const REQUEST_BODY_MAX_BYTES = 16 * 1024;

/**
 * Largest `POST /v1/interactions` body. It carries up to 100 queued actions
 * (`INTERACTIONS_PER_REQUEST_MAX`) of about 200 bytes each, which does not fit in
 * `REQUEST_BODY_MAX_BYTES`; 64 KiB fits a full request with room for long timestamps.
 */
export const INTERACTIONS_BODY_MAX_BYTES = 64 * 1024;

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
  /** Replaces the network for Google's and Apple's signing keys; only tests set it. */
  readonly identityKeysFetch?: typeof fetch;
  /** The current time; tests pass a fixed clock. */
  readonly now?: () => Date;
  /** Readiness check on the database; defaults to `select 1` on `db`. Tests pass failing ones. */
  readonly probeDatabase?: DatabaseProbe;
  /**
   * Path the API is mounted under, such as `/api` on Vercel where it shares the web app's
   * origin. Every route, including Auth.js' callback URLs, lives below it. Default: none.
   */
  readonly basePath?: ApiBasePath;
}

/** `''` (the API at the root) or a path such as `/api`: leading slash, no trailing one. */
export type ApiBasePath = '' | `/${string}`;

/** The mount path on Vercel, where `/api/*` is routed to the API function (tools/vercel). */
export const VERCEL_BASE_PATH = '/api';

/**
 * Builds the API. Kept as a factory so tests and each runtime adapter
 * (Vercel functions, a local Node server) get their own instance.
 *
 * Public: `/health`, the Auth.js routes under `/auth` and the phone app's sign-in
 * (`POST /session`, only with `NATIVE_APP_ID` set), none of which query the database. Every other path, including `/ready` and unknown ones, needs a signed-in
 * session (any verified Google account, or the one `ALLOWED_EMAIL` when set). The data routes live under
 * `/v1` and act on the signed-in user's own rows only. All of them sit below
 * `basePath` when one is given.
 */
export function createApp(dependencies: AppDependencies): Hono<AppEnv> {
  const basePath = dependencies.basePath ?? '';
  const app = new Hono<AppEnv>();

  app.route('/', livenessRoutes());

  // The config is built per request so Auth.js' sign-in logs carry this request's id;
  // that is cheap (an object and the Google provider description, no I/O). Auth.js
  // builds its own Response, which the request-id middleware cannot decorate, so the
  // header is added here.
  app.on(['GET', 'POST'], `${AUTH_PATH}/*`, async (context) => {
    const requestIdValue = context.var.requestId;
    const logger = withFields(dependencies.logger, { requestId: requestIdValue });
    const response = await Auth(
      context.req.raw,
      buildAuthConfig({ ...dependencies, logger, basePath: `${basePath}${AUTH_PATH}` }),
    );
    const headers = new Headers(response.headers);
    headers.set(REQUEST_ID_HEADER, requestIdValue);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  });

  const { nativeAppId } = dependencies.config.auth;
  if (nativeAppId !== null) {
    app.post(NATIVE_SESSION_PATH, limitBody(REQUEST_BODY_MAX_BYTES));
    app.route(NATIVE_SESSION_PATH, nativeSignInRoutes({ ...dependencies, nativeAppId }));
  }

  // Registered after the public routes: Hono runs handlers in registration
  // order and the public ones answer without calling `next`, so this guard
  // covers everything below it and every unmatched path.
  app.use(requireSession(dependencies));

  // Behind the session: readiness queries Neon, and a public route that wakes the
  // database would let anyone spend the free plan's compute hours.
  app.route(
    '/',
    readinessRoutes({
      probeDatabase: dependencies.probeDatabase ?? createDatabaseProbe(dependencies.db),
      logger: dependencies.logger,
    }),
  );

  app.get('/me', meHandler);
  if (nativeAppId !== null) {
    app.route(NATIVE_SESSION_PATH, nativeSessionRefreshRoutes(dependencies));
  }

  app.route('/v1', dataRoutes(dependencies));

  // Mounted on a root app so every route above, middleware included, sits below
  // `basePath`. Unmatched paths and errors are answered by the root, in the shared format.
  const root = new Hono<AppEnv>();
  // On the root, so every answer carries a request id, even for a path outside `basePath`.
  // An incoming X-Request-Id is reused only if it fits the shared error schema.
  root.use(requestId({ limitLength: REQUEST_ID_MAX_CHARS }));
  root.route(basePath === '' ? '/' : basePath, app);
  root.notFound(notFoundHandler);
  root.onError(createErrorHandler(dependencies.logger));
  return root;
}

/**
 * Builds the API from environment variables, refusing to start (by throwing
 * `ConfigError`) when they are missing or invalid.
 */
export function createAppFromEnvironment(
  environment: Readonly<Record<string, string | undefined>> = process.env,
  { basePath = '' }: { readonly basePath?: ApiBasePath } = {},
): Hono<AppEnv> {
  const config = loadConfig(environment);
  return createApp({
    config,
    logger: stdoutLogger,
    db: createPostgresDatabase(config.databaseUrl),
    basePath,
  });
}

/**
 * A feature's routes behind a body size limit. The limit is attached to the feature's own
 * router, not matched against the request path, so it holds wherever the API is mounted.
 */
function withBodyLimit(maxBytes: number, routes: Hono<UserEnv>): Hono<UserEnv> {
  const limited = new Hono<UserEnv>();
  limited.use(limitBody(maxBytes));
  limited.route('/', routes);
  return limited;
}

/**
 * The versioned data routes. Each request's session is resolved to the caller's `users`
 * row, whose id scopes every query below, and each feature has a body size limit.
 */
function dataRoutes({ db, logger, now }: AppDependencies): Hono<UserEnv> {
  const v1 = new Hono<UserEnv>();
  const users = createUsersStore(db);
  const clock = now ?? (() => new Date());
  v1.use(requireUser(users, logger));
  v1.use(rateLimit({ counter: createRequestCounter(db), logger, now: clock }));

  v1.route('/me', currentUserRoutes({ users, logger, now: clock }));
  v1.route(
    '/studio',
    withBodyLimit(
      REQUEST_BODY_MAX_BYTES,
      studioRoutes({
        backlog: createBacklogStore(db),
        studio: createStudioStore(db),
        audit: createAuditStore(db),
        logger,
        now: clock,
      }),
    ),
  );
  v1.route(
    '/content',
    withBodyLimit(REQUEST_BODY_MAX_BYTES, contentRoutes({ content: createContentReaderStore(db) })),
  );
  v1.route(
    '/library',
    withBodyLimit(REQUEST_BODY_MAX_BYTES, libraryRoutes({ library: createLibraryStore(db) })),
  );
  v1.route(
    '/subjects',
    withBodyLimit(
      REQUEST_BODY_MAX_BYTES,
      subjectsRoutes({ subjects: createSubjectsStore(db), logger }),
    ),
  );
  v1.route(
    '/today',
    withBodyLimit(
      REQUEST_BODY_MAX_BYTES,
      todayRoutes({
        today: createTodayService({
          store: createTodayStore(db),
          now: clock,
          firstBatch: createFirstBatchBuilder(db, logger, clock),
        }),
      }),
    ),
  );
  v1.route(
    '/settings',
    withBodyLimit(
      REQUEST_BODY_MAX_BYTES,
      settingsRoutes({ settings: createSettingsService(createSettingsStore(db)), logger }),
    ),
  );
  v1.route('/client-errors', withBodyLimit(REQUEST_BODY_MAX_BYTES, clientErrorsRoutes({ logger })));
  // Carries up to 100 queued actions, so it gets the larger limit.
  v1.route(
    '/interactions',
    withBodyLimit(
      INTERACTIONS_BODY_MAX_BYTES,
      interactionsRoutes({
        interactions: createInteractionsService({ store: createInteractionsStore(db), now: clock }),
        logger,
      }),
    ),
  );
  return v1;
}
