import { z } from 'zod';
import { pageQuerySchema, pageSchema } from '../common/pagination.js';
import {
  FRESHNESS_HALF_LIFE_HOURS_DEFAULT,
  freshnessHalfLifeHoursSchema,
  topicNameSchema,
  topicSchema,
} from './topic.js';

/**
 * A topic as the API returns it. The owner is implied by the session, so `userId` is
 * left out.
 */
export const topicViewSchema = topicSchema.omit({ userId: true });
export type TopicView = z.infer<typeof topicViewSchema>;

/** `GET /v1/topics` query. Topics come in name order, ignoring case. */
export const listTopicsQuerySchema = pageQuerySchema;
export type ListTopicsQuery = z.output<typeof listTopicsQuerySchema>;

/** `GET /v1/topics` response. */
export const listTopicsResponseSchema = pageSchema(topicViewSchema);
export type ListTopicsResponse = z.infer<typeof listTopicsResponseSchema>;

/**
 * `POST /v1/topics` body. Names are unique per user, ignoring case; a taken name is
 * answered `409 conflict`, which also makes a retried create safe.
 */
export const createTopicRequestSchema = z.strictObject({
  name: topicNameSchema,
  freshnessHalfLifeHours: freshnessHalfLifeHoursSchema.default(FRESHNESS_HALF_LIFE_HOURS_DEFAULT),
});
export type CreateTopicRequest = z.output<typeof createTopicRequestSchema>;
export type CreateTopicRequestInput = z.input<typeof createTopicRequestSchema>;

/** `POST /v1/topics` response (201). */
export const createTopicResponseSchema = topicViewSchema;
export type CreateTopicResponse = z.infer<typeof createTopicResponseSchema>;

/**
 * `PATCH /v1/topics/:id` body: rename a topic. Other editable fields may be added later
 * as optional ones, which keeps this contract backward compatible.
 */
export const updateTopicRequestSchema = z.strictObject({
  name: topicNameSchema,
});
export type UpdateTopicRequest = z.infer<typeof updateTopicRequestSchema>;

/** `PATCH /v1/topics/:id` response. */
export const updateTopicResponseSchema = topicViewSchema;
export type UpdateTopicResponse = z.infer<typeof updateTopicResponseSchema>;
