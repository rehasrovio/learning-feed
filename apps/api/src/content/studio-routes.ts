import { createBacklogItemRequestSchema, type BacklogItem } from '@learning-feed/shared';
import { Hono } from 'hono';
import type { AuditStore } from '../audit/audit-store.js';
import type { UserEnv } from '../http/app-env.js';
import { parseJsonBody } from '../http/validation.js';
import type { Logger } from '../observability/logger.js';
import { requireEditor } from '../users/require-editor.js';
import type { BacklogStore } from './backlog-store.js';

export interface StudioRoutesDependencies {
  readonly backlog: BacklogStore;
  readonly audit: AuditStore;
  readonly logger: Logger;
  readonly now: () => Date;
}

/**
 * `/v1/studio`: the Content Studio, editors only (decision 0004). The guard comes first,
 * so every route below it is refused to readers before it is matched. Every editorial
 * action is written to the audit trail.
 */
export function studioRoutes({
  backlog,
  audit,
  logger,
  now,
}: StudioRoutesDependencies): Hono<UserEnv> {
  const routes = new Hono<UserEnv>();
  routes.use(requireEditor());

  routes.post('/backlog', async (context) => {
    const request = await parseJsonBody(context, createBacklogItemRequestSchema);
    const item: BacklogItem = await backlog.add(request);
    await audit.record({
      actorUserId: context.var.user.id,
      action: 'content.created',
      subjectType: 'content_item',
      subjectId: item.itemId,
      details: { type: item.type, references: item.references.length },
      occurredAt: now(),
    });
    logger.log('info', 'content.backlog_added', {
      requestId: context.var.requestId,
      userId: context.var.user.id,
      contentItemId: item.itemId,
    });
    return context.json(item, 201);
  });

  return routes;
}
