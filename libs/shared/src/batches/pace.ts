import { z } from 'zod';
import type { BatchSize } from './batch.js';

/**
 * The daily pace (LF-59): how long the user wants to spend each day, in minutes, which sets
 * how many new ideas the daily batch holds. It replaced the 10 / 20 / 30 cards setting.
 * The numbers of ideas follow the 1–3 minute card length (decision 0003): about 3, 5 and 8
 * ideas fit in 5, 10 and 15 minutes.
 */
export const PACE_MINUTES = [5, 10, 15] as const;
export const paceMinutesSchema = z.literal(PACE_MINUTES);
export type PaceMinutes = z.infer<typeof paceMinutesSchema>;

/** A new user's pace until they choose one: 10 minutes, about 5 ideas. */
export const PACE_MINUTES_DEFAULT: PaceMinutes = 10;

/** How many ideas each pace puts in the daily batch. */
export const IDEAS_PER_PACE: Readonly<Record<PaceMinutes, number>> = { 5: 3, 10: 5, 15: 8 };

/**
 * The older batch size (cards per batch) each pace stands for, and back. `batchSize` stays
 * in the settings API and the `users.batch_size` column until a later contract step, so
 * clients and code from before the pace keep working: setting either one sets both.
 */
const BATCH_SIZE_FOR_PACE: Readonly<Record<PaceMinutes, BatchSize>> = { 5: 10, 10: 20, 15: 30 };
const PACE_FOR_BATCH_SIZE: Readonly<Record<BatchSize, PaceMinutes>> = { 10: 5, 20: 10, 30: 15 };

export function batchSizeForPace(pace: PaceMinutes): BatchSize {
  return BATCH_SIZE_FOR_PACE[pace];
}

export function paceForBatchSize(size: BatchSize): PaceMinutes {
  return PACE_FOR_BATCH_SIZE[size];
}
