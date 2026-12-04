/**
 * What Vercel is told about the deployment, in the Build Output API v3 format
 * (https://vercel.com/docs/build-output-api/configuration and
 * https://vercel.com/docs/build-output-api/primitives).
 *
 * One project, one origin: the web app's static files at `/`, and the API as one Node.js
 * function that answers everything under `/api`. The API sends no CORS headers and its
 * session cookie is `SameSite=Lax`, so it has to share the app's origin.
 */

/** URL prefix of the API. The API is built with the same mount path (`VERCEL_BASE_PATH`). */
export const API_PATH = '/api';

/** The function directory, relative to `.vercel/output/functions`; it answers at `/api`. */
export const API_FUNCTION_DIRECTORY = 'api.func';

/** The bundled API inside the function directory (`apps/api`, `vite build --mode vercel`). */
export const API_FUNCTION_HANDLER = 'index.cjs';

/**
 * The function's Node.js major version, matching `.nvmrc`. Supported values:
 * https://vercel.com/docs/functions/runtimes/node-js/node-js-versions
 */
export const API_FUNCTION_RUNTIME = 'nodejs24.x';

/**
 * Longest the API may run for one request. The slowest route, `POST /v1/sources`, waits at
 * most 8 seconds for other sites; 30 seconds leaves room for a cold start and the database
 * while staying far inside the Hobby plan's 300-second ceiling.
 */
export const API_FUNCTION_MAX_DURATION_SECONDS = 30;

/** Vite's content-hashed bundles: a changed file gets a new name, so they never go stale. */
const IMMUTABLE_CACHE = 'public, max-age=31536000, immutable';

/** Two years, the length browsers' HSTS preload lists expect. */
const HSTS_MAX_AGE_SECONDS = 63_072_000;

/** Protective headers on every response, static or API (AGENTS.md §13). */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'Strict-Transport-Security': `max-age=${String(HSTS_MAX_AGE_SECONDS)}; includeSubDomains`,
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
};

/** Every path under the API prefix, and the prefix itself. */
export const API_PATHS_PATTERN = '^/api(?:/.*)?$';

/**
 * App routes for the single-page app: anything outside `/api` whose last segment has no
 * file extension. A missing file such as `/assets/old.js` stays a 404 instead of
 * answering HTML.
 */
export const APP_ROUTES_PATTERN = '^/(?!api(?:/|$))(?:[^/]+/)*[^/.]*$';

/** `.vercel/output/functions/<dir>/.vc-config.json` for a Node.js function. */
export interface NodeFunctionConfig {
  readonly runtime: string;
  readonly handler: string;
  readonly launcherType: 'Nodejs';
  readonly shouldAddHelpers: boolean;
  readonly maxDuration: number;
}

export type Route =
  | {
      readonly src: string;
      readonly dest?: string;
      readonly headers?: Readonly<Record<string, string>>;
      readonly continue?: boolean;
    }
  | { readonly handle: 'filesystem' };

/** `.vercel/output/config.json`. */
export interface OutputConfig {
  readonly version: 3;
  readonly routes: readonly Route[];
}

/**
 * The API function. No helpers (the API reads the raw Node request through Hono's
 * adapter), and no region: the function runs in the region chosen in the project's
 * settings, which should be the one nearest the Neon database (docs/runbooks/deploy.md).
 */
export function apiFunctionConfig(): NodeFunctionConfig {
  return {
    runtime: API_FUNCTION_RUNTIME,
    handler: API_FUNCTION_HANDLER,
    launcherType: 'Nodejs',
    shouldAddHelpers: false,
    maxDuration: API_FUNCTION_MAX_DURATION_SECONDS,
  };
}

/**
 * Routing, in order:
 * 1. protective headers on everything, and long caching for hashed bundles;
 * 2. files that exist (the app shell, its assets, the service worker, and `/api` itself);
 * 3. any other `/api/...` path goes to the API function, which still sees the original
 *    path (it is mounted under `/api` to match);
 * 4. any other app route answers `index.html`, so a reload on a screen opens the app.
 */
export function outputConfig(): OutputConfig {
  return {
    version: 3,
    routes: [
      { src: '^/(.*)$', headers: SECURITY_HEADERS, continue: true },
      { src: '^/assets/(.*)$', headers: { 'Cache-Control': IMMUTABLE_CACHE }, continue: true },
      { handle: 'filesystem' },
      { src: API_PATHS_PATTERN, dest: API_PATH },
      { src: APP_ROUTES_PATTERN, dest: '/index.html' },
    ],
  };
}
