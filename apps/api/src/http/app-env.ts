import type { UserRole } from '@learning-feed/shared';
import type { RequestIdVariables } from 'hono/request-id';

/**
 * Who an authorised request is made by. Set by the session middleware and read by
 * every protected handler.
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

/** The signed-in person's row in `users`, resolved from the session's email. */
export interface CurrentUser {
  readonly id: string;
  readonly email: string;
  /** Read on every request, so a change of role applies from the next request on. */
  readonly role: UserRole;
}

/**
 * Hono environment of the data routes under `/v1`. `user` is set by `requireUser`, and
 * every query a handler makes is scoped by `user.id`.
 */
export interface UserEnv {
  Variables: AppEnv['Variables'] & {
    user: CurrentUser;
  };
}
