import {
  createBacklogItemRequestSchema,
  idSchema,
  regenerateDraftRequestSchema,
  rejectDraftRequestSchema,
  studioQueueQuerySchema,
  updateDraftRequestSchema,
  type BacklogItem,
  type StudioQueueResponse,
} from '@learning-feed/shared';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { AuditAction, AuditDetails, AuditStore } from '../audit/audit-store.js';
import { InvalidInputError } from '../common/domain-errors.js';
import type { UserEnv } from '../http/app-env.js';
import { parseJsonBody, parseRequestPart } from '../http/validation.js';
import type { Logger } from '../observability/logger.js';
import { requireEditor } from '../users/require-editor.js';
import type { BacklogStore } from './backlog-store.js';
import type { StudioStore } from './studio-store.js';

export interface StudioRoutesDependencies {
  readonly backlog: BacklogStore;
  readonly studio: StudioStore;
  readonly audit: AuditStore;
  readonly logger: Logger;
  readonly now: () => Date;
}

/**
 * `/v1/studio`: the Content Studio, editors only (decision 0004). The guard comes first,
 * so every route below it is refused to readers before it is matched. Every editorial
 * action is written to the audit trail.
 */
const itemPathSchema = z.object({ id: idSchema });

/** The draft's ETag from `If-Match`; required to change a draft so no edit is lost. */
function requiredIfMatch(context: Context<UserEnv>): string {
  const ifMatch = context.req.header('if-match');
  if (ifMatch === undefined || ifMatch.trim() === '') {
    throw new InvalidInputError('Send the draft’s ETag in If-Match.', {
      'If-Match': ['Required: the etag of the draft you edited'],
    });
  }
  return ifMatch;
}

export function studioRoutes({
  backlog,
  studio,
  audit,
  logger,
  now,
}: StudioRoutesDependencies): Hono<UserEnv> {
  const routes = new Hono<UserEnv>();
  routes.use(requireEditor());

  /** Records an editorial action on an item in the audit trail and the log. */
  async function recordAction(
    context: Context<UserEnv>,
    action: AuditAction,
    itemId: string,
    details: AuditDetails = {},
  ): Promise<void> {
    await audit.record({
      actorUserId: context.var.user.id,
      action,
      subjectType: 'content_item',
      subjectId: itemId,
      details,
      occurredAt: now(),
    });
    logger.log('info', action, {
      requestId: context.var.requestId,
      userId: context.var.user.id,
      contentItemId: itemId,
    });
  }

  routes.get('/queue', async (context) => {
    const query = parseRequestPart(studioQueueQuerySchema, context.req.query(), 'query');
    const page = await studio.queue(query);
    const body: StudioQueueResponse = { items: [...page.items], nextCursor: page.nextCursor };
    return context.json(body);
  });

  routes.get('/content/:id', async (context) => {
    const { id } = parseRequestPart(itemPathSchema, context.req.param(), 'path');
    const detail = await studio.detail(id);
    if (detail.draft !== null) context.header('ETag', detail.draft.etag);
    context.header('Cache-Control', 'no-store');
    return context.json(detail);
  });

  routes.patch('/content/:id/draft', async (context) => {
    const { id } = parseRequestPart(itemPathSchema, context.req.param(), 'path');
    const ifMatch = requiredIfMatch(context);
    const request = await parseJsonBody(context, updateDraftRequestSchema);
    await studio.updateDraft(id, ifMatch, request, now());
    const detail = await studio.detail(id);
    await recordAction(context, 'content.edited', id, {
      checkOutcome: detail.draft?.checks?.outcome ?? null,
    });
    if (detail.draft !== null) context.header('ETag', detail.draft.etag);
    return context.json(detail);
  });

  routes.post('/content/:id/approve', async (context) => {
    const { id } = parseRequestPart(itemPathSchema, context.req.param(), 'path');
    const { version } = await studio.approve({
      itemId: id,
      editorUserId: context.var.user.id,
      now: now(),
      ifMatch: context.req.header('if-match'),
    });
    await recordAction(context, 'content.approved', id);
    await recordAction(context, 'content.published', id, { version });
    return context.json(await studio.detail(id));
  });

  routes.post('/content/:id/reject', async (context) => {
    const { id } = parseRequestPart(itemPathSchema, context.req.param(), 'path');
    const { reason } = await parseJsonBody(context, rejectDraftRequestSchema);
    await studio.reject({ itemId: id, editorUserId: context.var.user.id, now: now(), reason });
    await recordAction(context, 'content.rejected', id);
    return context.json(await studio.detail(id));
  });

  routes.post('/content/:id/regenerate', async (context) => {
    const { id } = parseRequestPart(itemPathSchema, context.req.param(), 'path');
    const { note } = await parseJsonBody(context, regenerateDraftRequestSchema);
    await studio.regenerate({ itemId: id, editorUserId: context.var.user.id, now: now(), note });
    await recordAction(context, 'content.regeneration_requested', id);
    return context.json(await studio.detail(id));
  });

  routes.post('/content/:id/archive', async (context) => {
    const { id } = parseRequestPart(itemPathSchema, context.req.param(), 'path');
    await studio.archive(id, now());
    await recordAction(context, 'content.archived', id);
    return context.json(await studio.detail(id));
  });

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
