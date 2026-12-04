import { httpUrlSchema } from '@learning-feed/shared';
import { z } from 'zod';

/**
 * Where the app gets its data, chosen at build time from `VITE_API_BASE_URL`:
 * - unset or empty: the LF-10 fixtures, with nothing sent anywhere (tests, the Playwright
 *   journeys in CI, and local work on the screens);
 * - an `https://` (or `http://` for local work) address, or a root-relative path such as
 *   `/api` when the API is served from the app's own origin: the real API.
 */
export type WebConfig =
  { readonly dataSource: 'fixtures' } | { readonly dataSource: 'api'; readonly apiBaseUrl: string };

export class WebConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WebConfigError';
  }
}

const ROOT_RELATIVE_PATH = /^\/[A-Za-z0-9._~\-/]*$/;

const apiBaseUrlSchema = z
  .string()
  .trim()
  .refine(
    (value) => ROOT_RELATIVE_PATH.test(value) || httpUrlSchema.safeParse(value).success,
    'must be an http(s) address or a path starting with "/"',
  )
  .refine(
    (value) => !value.includes('?') && !value.includes('#'),
    'must not have a query or fragment',
  )
  // Paths are appended to it, so a trailing slash would double up.
  .transform((value) => value.replace(/\/+$/, ''));

/**
 * Reads the build-time environment (`import.meta.env`). An address that is set but not
 * usable throws `WebConfigError`, so a misconfigured build fails at start instead of
 * quietly showing fixtures.
 */
export function readWebConfig(env: Readonly<Record<string, unknown>>): WebConfig {
  const raw = env['VITE_API_BASE_URL'];
  if (raw === undefined || (typeof raw === 'string' && raw.trim() === '')) {
    return { dataSource: 'fixtures' };
  }
  const parsed = apiBaseUrlSchema.safeParse(raw);
  if (!parsed.success) {
    const reason = parsed.error.issues[0]?.message ?? 'is not valid';
    throw new WebConfigError(`VITE_API_BASE_URL ${reason}.`);
  }
  return { dataSource: 'api', apiBaseUrl: parsed.data };
}
