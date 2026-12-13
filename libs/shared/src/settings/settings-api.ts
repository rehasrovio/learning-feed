import { z } from 'zod';
import { batchSizeSchema } from '../batches/batch.js';
import { batchSizeForPace, PACE_MINUTES_DEFAULT, paceMinutesSchema } from '../batches/pace.js';
import { minuteOfDaySchema, timeZoneSchema } from '../common/local-time.js';

/**
 * The user's settings for the daily batch (LF-12): the daily pace (LF-59), when the new
 * batch is due, and the time zone that time of day is read in. The daily build reads them from
 * `users` and builds each batch an hour before the refresh time in that zone.
 */

/** When the new batch is due until the user says otherwise: 07:00 local time. */
export const REFRESH_MINUTE_OF_DAY_DEFAULT = 7 * 60;
/** The time zone of a user who has not chosen one. */
export const TIME_ZONE_DEFAULT = 'UTC';

/** `GET /v1/settings` and `PATCH /v1/settings` response. */
export const userSettingsSchema = z.object({
  /** Minutes a day: 5, 10 or 15, about 3, 5 or 8 new ideas (`IDEAS_PER_PACE`). */
  paceMinutes: paceMinutesSchema,
  /**
   * Deprecated (LF-59): the older cards-per-batch setting, always `batchSizeForPace` of
   * `paceMinutes`. Kept so clients from before the pace still read their settings.
   */
  batchSize: batchSizeSchema,
  /** When the new batch is due, in minutes after local midnight (0 to 1439). */
  refreshMinuteOfDay: minuteOfDaySchema,
  /** IANA time zone the refresh time and the local day are read in. */
  timeZone: timeZoneSchema,
});
export type UserSettings = z.infer<typeof userSettingsSchema>;

/** A new user's settings, as the database defaults them. */
export const USER_SETTINGS_DEFAULTS: UserSettings = {
  paceMinutes: PACE_MINUTES_DEFAULT,
  batchSize: batchSizeForPace(PACE_MINUTES_DEFAULT),
  refreshMinuteOfDay: REFRESH_MINUTE_OF_DAY_DEFAULT,
  timeZone: TIME_ZONE_DEFAULT,
};

/**
 * `PATCH /v1/settings` body: any of the settings, at least one. Fields left out keep their
 * value. A time zone the platform does not know is refused on `fieldErrors.timeZone`, so
 * the daily build never meets one it cannot read. `batchSize` (deprecated) sets the pace it
 * stands for (`paceForBatchSize`); sending it with `paceMinutes` is refused.
 */
export const updateSettingsRequestSchema = z
  .strictObject({
    paceMinutes: paceMinutesSchema.optional(),
    batchSize: batchSizeSchema.optional(),
    refreshMinuteOfDay: minuteOfDaySchema.optional(),
    timeZone: timeZoneSchema.optional(),
  })
  .refine((request) => Object.values(request).some((value) => value !== undefined), {
    error: 'Change at least one setting',
  })
  .refine((request) => request.paceMinutes === undefined || request.batchSize === undefined, {
    error: 'Send paceMinutes or the older batchSize, not both',
    path: ['batchSize'],
  });
export type UpdateSettingsRequest = z.infer<typeof updateSettingsRequestSchema>;
