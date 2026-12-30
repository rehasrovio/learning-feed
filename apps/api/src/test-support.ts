import { encode } from '@auth/core/jwt';
import { SESSION_COOKIE_NAME } from './auth/auth-config.js';
import type { ApiConfig } from './config/config.js';
import type { LogFields, Logger, LogLevel } from './observability/logger.js';

/** Test-only helpers: configuration, a capturing logger and session cookies. */

export const ALLOWED_EMAIL = 'owner@example.com';
export const OTHER_EMAIL = 'intruder@example.com';
export const API_ORIGIN = 'https://api.learning-feed.test';

export const testConfig: ApiConfig = {
  auth: {
    // Built at runtime and low-entropy on purpose: a literal secret-looking
    // string trips the repository's secret scanner, and this is no secret.
    secret: 't'.repeat(48),
    googleClientId: 'test-google-client-id',
    googleClientSecret: 'test-google-client-secret',
    allowedEmail: ALLOWED_EMAIL,
    nativeAppId: null,
  },
  // Never connected to: tests pass a PGlite database to `createApp` instead.
  databaseUrl: 'postgresql://localhost/learning_feed_test',
};

export interface LogEntry {
  readonly level: LogLevel;
  readonly event: string;
  readonly fields: LogFields;
}

/** A logger that keeps entries in memory so tests can assert on them. */
export function createCapturingLogger(): Logger & { readonly entries: LogEntry[] } {
  const entries: LogEntry[] = [];
  return {
    entries,
    log(level, event, fields = {}) {
      entries.push({ level, event, fields });
    },
  };
}

export interface SessionCookieOptions {
  readonly email: string;
  readonly secret?: string;
  /** Negative values produce an already expired session. */
  readonly maxAgeSeconds?: number;
}

/** A `Cookie` header carrying a session minted the same way Auth.js mints it. */
export async function sessionCookieFor({
  email,
  secret = testConfig.auth.secret,
  maxAgeSeconds = 60 * 60,
}: SessionCookieOptions): Promise<string> {
  const token = await encode({
    token: { email, sub: 'google-subject-1' },
    secret,
    salt: SESSION_COOKIE_NAME,
    maxAge: maxAgeSeconds,
  });
  return `${SESSION_COOKIE_NAME}=${token}`;
}

/** Minimal cookie jar: remembers `Set-Cookie` values and replays them. */
export class CookieJar {
  private readonly cookies = new Map<string, string>();

  store(response: Response): void {
    for (const header of response.headers.getSetCookie()) {
      const [pair = ''] = header.split(';');
      const separator = pair.indexOf('=');
      const name = pair.slice(0, separator);
      const value = pair.slice(separator + 1);
      if (value === '') this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  header(): string {
    return [...this.cookies].map(([name, value]) => `${name}=${value}`).join('; ');
  }
}
