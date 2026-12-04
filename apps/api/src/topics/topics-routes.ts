import {
  createTopicRequestSchema,
  idSchema,
  listTopicsQuerySchema,
  updateTopicRequestSchema,
  type CreateTopicResponse,
  type ListTopicsResponse,
  type TopicView,
  type UpdateTopicResponse,
} from '@learning-feed/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import type { UserEnv } from '../http/app-env.js';
import { parseJsonBody, parseRequestPart } from '../http/validation.js';
import type { Logger } from '../observability/logger.js';
import type { Topic, TopicsService } from './topics-service.js';

/** Path of one topic: `/v1/topics/:id`. */
const topicPathSchema = z.object({ id: idSchema });

function toView(topic: Topic): TopicView {
  return {
    id: topic.id,
    name: topic.name,
    freshnessHalfLifeHours: topic.freshnessHalfLifeHours,
    createdAt: topic.createdAt.toISOString(),
  };
}

export interface TopicsRoutesDependencies {
  readonly topics: TopicsService;
  readonly logger: Logger;
}

/**
 * `/v1/topics`: list (paginated), create and rename the signed-in user's topics.
 * Handlers only validate input against the shared schemas, call the topics service with
 * the current user's id, and shape the response.
 */
export function topicsRoutes({ topics, logger }: TopicsRoutesDependencies): Hono<UserEnv> {
  const routes = new Hono<UserEnv>();

  routes.get('/', async (context) => {
    const query = parseRequestPart(listTopicsQuerySchema, context.req.query(), 'query');
    const listing = await topics.list(context.var.user.id, query);
    const body: ListTopicsResponse = {
      items: listing.topics.map(toView),
      nextCursor: listing.nextCursor,
    };
    return context.json(body);
  });

  routes.post('/', async (context) => {
    const request = await parseJsonBody(context, createTopicRequestSchema);
    const topic = await topics.create(context.var.user.id, request);
    logger.log('info', 'topic.created', {
      requestId: context.var.requestId,
      userId: context.var.user.id,
      topicId: topic.id,
    });
    const body: CreateTopicResponse = toView(topic);
    return context.json(body, 201);
  });

  routes.patch('/:id', async (context) => {
    const { id: topicId } = parseRequestPart(topicPathSchema, context.req.param(), 'path');
    const request = await parseJsonBody(context, updateTopicRequestSchema);
    const topic = await topics.rename(context.var.user.id, topicId, request.name);
    logger.log('info', 'topic.renamed', {
      requestId: context.var.requestId,
      userId: context.var.user.id,
      topicId: topic.id,
    });
    const body: UpdateTopicResponse = toView(topic);
    return context.json(body);
  });

  return routes;
}
