import { z } from 'zod';
import type { ApiClient } from './http/api-client.js';
import { UnauthenticatedError, type SignInReason } from './request-errors.js';

/**
 * Keeps the sign-in alive. Auth.js only re-issues its 90-day session cookie when
 * `GET /auth/session` is called, so the app calls `refresh` when it opens and the
 * session slides as long as the app is used.
 */
export interface SessionClient {
  /** Resolves once the server has answered; rejects on network or server failure. */
  refresh(signal: AbortSignal): Promise<SessionStatus>;
  /** Where to send the user to sign in, returning to `returnTo` afterwards. */
  signInUrl(returnTo: string): string;
  /**
   * Deletes the signed-in account and all its data on the server (`DELETE /v1/me`,
   * LF-61), which also ends the session. Rejects with the usual request errors.
   */
  deleteAccount(): Promise<void>;
}

/**
 * `signed_in` means the cookie was renewed; `signed_out` sends the user to sign-in;
 * `not_allowed` too, but says the signed-in Google account is not the allowed one.
 */
export type SessionStatus = 'signed_in' | SignInReason;

/** `deleted`: the user deleted their account on this device (LF-61). */
export type SessionChange = SessionStatus | 'deleted';

export const SESSION_PATH = '/auth/session';
/** Auth.js' own sign-in page, which offers the Google button. */
export const SIGN_IN_PATH = '/auth/signin';
/** The signed-in user's own account (`/v1/me`). */
export const ACCOUNT_PATH = '/v1/me';

/**
 * Auth.js' answer to `GET /auth/session`: JSON `null` without a session (older versions
 * send `{}`), or the session with the signed-in user's email.
 */
const authSessionSchema = z.union([
  z.null(),
  z.strictObject({}),
  z.object({ user: z.object({ email: z.email() }), expires: z.string().min(1) }),
]);

export function createHttpSessionClient(api: ApiClient): SessionClient {
  return {
    refresh: async (signal) => {
      try {
        const session = await api.request({
          method: 'GET',
          path: SESSION_PATH,
          schema: authSessionSchema,
          signal,
        });
        return session !== null && 'user' in session ? 'signed_in' : 'signed_out';
      } catch (error) {
        if (error instanceof UnauthenticatedError) return error.reason;
        throw error;
      }
    },
    signInUrl: (returnTo) => api.url(SIGN_IN_PATH, { callbackUrl: returnTo }),
    deleteAccount: async () => {
      await api.request({ method: 'DELETE', path: ACCOUNT_PATH, schema: z.undefined() });
    },
  };
}

/** The fixture build has no server and so no session to lose: always signed in. */
export const fixtureSessionClient: SessionClient = {
  refresh: (signal) => {
    signal.throwIfAborted();
    return Promise.resolve('signed_in');
  },
  signInUrl: (returnTo) => returnTo,
  deleteAccount: () => Promise.resolve(),
};

/**
 * What the app currently knows about the session: `unknown` until the first answer, so
 * the app opens on Today straight away instead of waiting for the server. Set from the
 * `refresh` on open and from any request the server answers with 401.
 */
export type SessionKnowledge = 'unknown' | SessionChange;

export interface SessionState {
  current: () => SessionKnowledge;
  set: (status: SessionChange) => void;
  /** For `useSyncExternalStore`; returns the unsubscribe function. */
  subscribe: (listener: () => void) => () => void;
}

export function createSessionState(): SessionState {
  let current: SessionKnowledge = 'unknown';
  const listeners = new Set<() => void>();
  return {
    current: () => current,
    set: (status) => {
      if (status === current) return;
      current = status;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
