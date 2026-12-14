import { API_PATH } from './output-config.js';

/** One command the Vercel build runs, with the extra environment it needs. */
export interface BuildStep {
  readonly description: string;
  readonly command: string;
  readonly args: readonly string[];
  readonly environment: Readonly<Record<string, string>>;
}

/**
 * Vercel's `VERCEL_ENV`: `production` for the build of `main`, `preview` for every other
 * branch and pull request, `development` locally
 * (https://vercel.com/docs/environment-variables/system-environment-variables).
 */
export type VercelEnvironment = 'production' | 'preview' | 'development';

export function vercelEnvironmentOf(
  environment: Readonly<Record<string, string | undefined>>,
): VercelEnvironment {
  const value = environment['VERCEL_ENV'];
  return value === 'production' || value === 'preview' ? value : 'development';
}

/**
 * Where the web app finds its data, chosen per deployment:
 * - production talks to the API on its own origin, under `/api`;
 * - previews (and local runs of this build) run on the built-in example data. A preview
 *   has a new address for every deployment, which Google sign-in cannot accept as a
 *   redirect URI, and the one database is production's, so a preview never reads or
 *   writes it (docs/runbooks/deploy.md).
 *
 * An empty value means "the fixtures" to the web app (`apps/web/src/app/web-config.ts`).
 */
export function webApiBaseUrlFor(environment: VercelEnvironment): string {
  return environment === 'production' ? API_PATH : '';
}

/**
 * The builds behind one deployment: the web app, the API and the scheduled batch build. Nx's cache is skipped: the web build depends on
 * `VITE_API_BASE_URL`, which Nx does not count among its inputs, so a cached fixtures build
 * must never be reused for production. The daemon is off, as on any CI machine.
 */
export function buildPlan(environment: VercelEnvironment): readonly BuildStep[] {
  const nxEnvironment = { NX_DAEMON: 'false' };
  return [
    {
      description: 'Build the web app',
      command: 'npx',
      args: ['nx', 'run', '@learning-feed/web:build', '--skip-nx-cache', '--outputStyle=static'],
      environment: { ...nxEnvironment, VITE_API_BASE_URL: webApiBaseUrlFor(environment) },
    },
    {
      description: 'Bundle the API as a Vercel Function',
      command: 'npx',
      args: [
        'nx',
        'run',
        '@learning-feed/api:build:vercel',
        '--skip-nx-cache',
        '--outputStyle=static',
      ],
      environment: nxEnvironment,
    },
    {
      description: 'Bundle the scheduled batch build as a Vercel Function',
      command: 'npx',
      args: [
        'nx',
        'run',
        '@learning-feed/jobs:build:vercel',
        '--skip-nx-cache',
        '--outputStyle=static',
      ],
      environment: nxEnvironment,
    },
  ];
}
