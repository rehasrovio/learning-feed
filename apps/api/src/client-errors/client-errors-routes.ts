import { reportClientErrorsRequestSchema } from '@learning-feed/shared';
import { Hono } from 'hono';
import type { UserEnv } from '../http/app-env.js';
import { parseJsonBody } from '../http/validation.js';
import type { Logger } from '../observability/logger.js';

export interface ClientErrorsRoutesDependencies {
  readonly logger: Logger;
}

/**
 * `/v1/client-errors` (LF-65): the app reports requests it could not complete, and each
 * report becomes one `client.request_failed` log line with the caller's id, so a failure
 * on a phone is visible in the platform's logs. Nothing is stored. Signed-in and
 * rate-limited like every data route; answers 204.
 */
export function clientErrorsRoutes({ logger }: ClientErrorsRoutesDependencies): Hono<UserEnv> {
  const routes = new Hono<UserEnv>();

  routes.post('/', async (context) => {
    const { reports } = await parseJsonBody(context, reportClientErrorsRequestSchema);
    for (const report of reports) {
      logger.log('warn', 'client.request_failed', {
        requestId: context.var.requestId,
        userId: context.var.user.id,
        occurredAt: report.occurredAt,
        method: report.method,
        path: report.path,
        kind: report.kind,
        status: report.status ?? undefined,
        attempts: report.attempts,
        failedRequestId: report.requestId ?? undefined,
        online: report.online ?? undefined,
        visibility: report.visibility ?? undefined,
      });
    }
    return context.body(null, 204);
  });

  return routes;
}
