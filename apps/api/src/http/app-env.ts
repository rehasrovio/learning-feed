import type { RequestIdVariables } from 'hono/request-id';

/**
 * Who an authorised request is made by. Set by the session middleware and read
 * by every protected handler; data access scopes its queries by this identity
 * (and, once LF-3 adds the users table, by the user id resolved from it).
 */
export interface Identity {
  /** The signed-in, allow-listed email, lower-cased. */
  readonly email: string;
}

/** Hono environment shared by the API's routes and middleware. */
export interface AppEnv {
  Variables: RequestIdVariables & {
    identity: Identity;
  };
}
