import { customFetch, type AuthConfig } from '@auth/core';
import Google from '@auth/core/providers/google';
import type { ApiConfig } from '../config/config.js';
import { maskEmail, type Logger } from '../observability/logger.js';
import { isAllowedEmail } from './allow-list.js';

/**
 * Where Auth.js serves its routes (sign-in, callback, session, sign-out), below the API's
 * own mount path: `/auth` locally, `/api/auth` on Vercel. Google's redirect URI is
 * `<origin><mount path>/auth/callback/google`.
 */
export const AUTH_PATH = '/auth';

/**
 * Session lifetime. Long, so the app opens without a login screen; Auth.js
 * re-issues the cookie with a fresh expiry whenever `/auth/session` is read.
 */
export const SESSION_MAX_AGE_SECONDS = 90 * 24 * 60 * 60;

/**
 * Session cookie name. The `__Secure-` prefix makes browsers refuse the cookie
 * unless it is set with `Secure` over HTTPS.
 */
export const SESSION_COOKIE_NAME = '__Secure-authjs.session-token';

export interface AuthDependencies {
  readonly config: ApiConfig;
  readonly logger: Logger;
  /**
   * Fetch used for every call to Google (discovery, token exchange). Tests pass
   * a fake so no real network is touched; production leaves it unset.
   */
  readonly googleFetch?: typeof fetch;
  /** The full path Auth.js answers on, such as `/auth` or `/api/auth`. */
  readonly basePath: string;
}

/**
 * Auth.js configuration: Google as the only provider, a stateless signed and
 * encrypted JWT session (no database tables), and sign-in refused for every
 * email except the allowed one.
 */
export function buildAuthConfig({
  config,
  logger,
  googleFetch,
  basePath,
}: AuthDependencies): AuthConfig {
  const google = Google({
    clientId: config.auth.googleClientId,
    clientSecret: config.auth.googleClientSecret,
    ...(googleFetch === undefined ? {} : { [customFetch]: googleFetch }),
  });

  return {
    basePath,
    secret: config.auth.secret,
    // The API runs behind Vercel's proxy, which sets the Host header; redirects
    // still only go to the same origin (Auth.js' default redirect callback).
    trustHost: true,
    providers: [google],
    session: { strategy: 'jwt', maxAge: SESSION_MAX_AGE_SECONDS },
    useSecureCookies: true,
    cookies: {
      sessionToken: {
        name: SESSION_COOKIE_NAME,
        options: { httpOnly: true, secure: true, sameSite: 'lax', path: '/' },
      },
    },
    callbacks: {
      signIn({ profile }) {
        const email = profile?.email;
        // Google marks addresses it has not verified; such a claim proves nothing.
        const verified = profile?.email_verified === true;
        if (verified && isAllowedEmail(email, config.auth.allowedEmail)) {
          logger.log('info', 'auth.sign_in.allowed');
          return true;
        }
        logger.log('warn', 'auth.sign_in.refused', {
          email: typeof email === 'string' ? maskEmail(email) : undefined,
          emailVerified: verified,
        });
        return false;
      },
      jwt({ token }) {
        // Keep only what authorisation needs; no name or picture in the cookie.
        return {
          ...(token.email == null ? {} : { email: token.email }),
          ...(token.sub === undefined ? {} : { sub: token.sub }),
        };
      },
    },
    logger: {
      error(error) {
        logger.log('error', 'auth.error', { error: error.name, message: error.message });
      },
      warn(code) {
        logger.log('warn', 'auth.warning', { code });
      },
      debug() {
        // Auth.js debug output can contain tokens; it is never forwarded.
      },
    },
  };
}
