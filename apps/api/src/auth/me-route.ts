import type { MeResponse } from '@learning-feed/shared';
import type { Handler } from 'hono';
import type { AppEnv } from '../http/app-env.js';

/** `GET /me`: the identity of the current session. */
export const meHandler: Handler<AppEnv> = (context) => {
  const body: MeResponse = { email: context.var.identity.email };
  return context.json(body);
};
