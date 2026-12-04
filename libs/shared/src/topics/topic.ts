import { z } from 'zod';
import { idSchema, utcTimestampSchema } from '../common/primitives.js';

export const TOPIC_NAME_MAX_CHARS = 60;

/**
 * Bounds of a topic's freshness half-life: the number of hours after which an item's
 * freshness counts half as much in ranking (LF-5). One hour suits breaking news; a year
 * suits evergreen concepts, beyond which freshness stops mattering at all.
 */
export const FRESHNESS_HALF_LIFE_HOURS_MIN = 1;
export const FRESHNESS_HALF_LIFE_HOURS_MAX = 24 * 365;

/** Two days: a topic with a mix of news and essays, until the user says otherwise. */
export const FRESHNESS_HALF_LIFE_HOURS_DEFAULT = 48;

export const topicNameSchema = z.string().trim().min(1).max(TOPIC_NAME_MAX_CHARS);

export const freshnessHalfLifeHoursSchema = z
  .number()
  .int()
  .min(FRESHNESS_HALF_LIFE_HOURS_MIN)
  .max(FRESHNESS_HALF_LIFE_HOURS_MAX);

/** Something the user wants to learn about. Sources are filed under topics. */
export const topicSchema = z.object({
  id: idSchema,
  userId: idSchema,
  name: topicNameSchema,
  freshnessHalfLifeHours: freshnessHalfLifeHoursSchema,
  createdAt: utcTimestampSchema,
});
export type Topic = z.infer<typeof topicSchema>;
