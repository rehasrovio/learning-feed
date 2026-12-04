/**
 * Keeps the sign-in alive. Auth.js only re-issues its 90-day session cookie when
 * `GET /auth/session` is called, so the app calls `refresh` when it opens and the
 * session slides as long as the app is used. Implemented with the API wiring (LF-5); the
 * fixture build has no session to keep.
 */
export interface SessionClient {
  /** Resolves once the server has answered; rejects on network or server failure. */
  refresh(signal: AbortSignal): Promise<SessionStatus>;
}

/** `signed_out` sends the user to sign-in; `signed_in` means the cookie was renewed. */
export type SessionStatus = 'signed_in' | 'signed_out';
