import { describe, expect, it } from 'vitest';
import {
  API_PATH,
  API_PATHS_PATTERN,
  APP_ROUTES_PATTERN,
  BATCH_FUNCTION_PATH,
  BATCH_SCHEDULE_NAME,
  SECURITY_HEADERS,
  apiFunctionConfig,
  batchFunctionConfig,
  outputConfig,
  type Route,
} from './output-config.js';

type SourceRoute = Exclude<Route, { handle: 'filesystem' }>;

function isSourceRoute(route: Route): route is SourceRoute {
  return 'src' in route;
}

/**
 * Where a path that is not a file ends up, read off the routes after the filesystem
 * phase the way Vercel applies them: the first matching route with a destination.
 */
function destinationOf(pathname: string): string | undefined {
  const { routes } = outputConfig();
  const afterFilesystem = routes.slice(routes.findIndex((route) => 'handle' in route) + 1);
  return afterFilesystem
    .filter(isSourceRoute)
    .find((route) => route.dest !== undefined && new RegExp(route.src).test(pathname))?.dest;
}

describe('routing', () => {
  it.each(['/api/health', '/api/ready', '/api/v1/topics', '/api/auth/callback/google', '/api/'])(
    'sends %s to the API function',
    (pathname) => {
      expect(destinationOf(pathname)).toBe(API_PATH);
    },
  );

  it.each(['/', '/today', '/sources', '/settings/profile'])(
    'answers the app route %s with the app shell',
    (pathname) => {
      expect(destinationOf(pathname)).toBe('/index.html');
    },
  );

  it.each(['/apiary', '/api-docs'])('treats %s as an app route, not the API', (pathname) => {
    expect(destinationOf(pathname)).toBe('/index.html');
  });

  it.each(['/assets/index-old.js', '/icons/missing.png', '/robots.txt'])(
    'leaves a missing file such as %s a 404 instead of answering HTML',
    (pathname) => {
      expect(destinationOf(pathname)).toBeUndefined();
    },
  );

  it('never answers an API path with the app shell', () => {
    expect(new RegExp(APP_ROUTES_PATTERN).test('/api/v1/today')).toBe(false);
    expect(new RegExp(APP_ROUTES_PATTERN).test('/api')).toBe(false);
    expect(new RegExp(API_PATHS_PATTERN).test('/api')).toBe(true);
  });

  it('checks real files before routing to the API or the app shell', () => {
    const { routes } = outputConfig();
    const filesystem = routes.findIndex((route) => 'handle' in route);
    const api = routes.findIndex((route) => isSourceRoute(route) && route.dest === API_PATH);

    expect(filesystem).toBeGreaterThan(-1);
    expect(api).toBeGreaterThan(filesystem);
  });

  it('adds the protective headers to every response and lets routing go on', () => {
    const [first] = outputConfig().routes;

    expect(first).toEqual({ src: '^/(.*)$', headers: SECURITY_HEADERS, continue: true });
    expect(SECURITY_HEADERS['X-Content-Type-Options']).toBe('nosniff');
  });

  it('caches only content-hashed bundles for long', () => {
    const cached = outputConfig()
      .routes.filter(isSourceRoute)
      .filter((route) => route.headers?.['Cache-Control']?.includes('immutable') === true);

    expect(cached.map((route) => route.src)).toEqual(['^/assets/(.*)$']);
  });
});

describe('apiFunctionConfig', () => {
  it('runs the bundled API on Node.js 24 within the Hobby plan duration', () => {
    const config = apiFunctionConfig();

    expect(config).toMatchObject({
      runtime: 'nodejs24.x',
      handler: 'index.cjs',
      launcherType: 'Nodejs',
    });
    expect(config.maxDuration).toBeLessThanOrEqual(300);
  });
});

describe('the scheduled batch build', () => {
  it('runs the batch function every 30 minutes', () => {
    expect(outputConfig().schedules).toEqual({
      [BATCH_SCHEDULE_NAME]: { schedule: '*/30 * * * *', function: BATCH_FUNCTION_PATH },
    });
  });

  it('is triggered only by Vercel Schedules, never by a route', () => {
    expect(batchFunctionConfig().experimentalTriggers).toEqual([{ type: 'schedule/v1beta' }]);
    const routed = outputConfig()
      .routes.filter(isSourceRoute)
      .some((route) => route.dest?.includes(BATCH_FUNCTION_PATH) === true);
    expect(routed).toBe(false);
  });

  it('runs at least every 15 minutes apart, the Hobby plan minimum, within its duration', () => {
    const [minutes] = outputConfig().schedules[BATCH_SCHEDULE_NAME]?.schedule.split(' ') ?? [];
    const interval = Number(minutes?.replace('*/', ''));

    expect(interval).toBeGreaterThanOrEqual(15);
    expect(batchFunctionConfig().maxDuration).toBeLessThanOrEqual(300);
  });
});
