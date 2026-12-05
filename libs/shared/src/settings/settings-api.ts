import { z } from 'zod';
import { BATCH_SIZE_DEFAULT, batchSizeSchema } from '../batches/batch.js';
import { minuteOfDaySchema, timeZoneSchema } from '../common/local-time.js';

/**
 * The user's settings for the daily batch (LF-12): how many cards, when the new batch is
 * due, and the time zone that time of day is read in. The daily build reads them from
 * `users` and builds each batch an hour before the refresh time in that zone.
 */

/** When the new batch is due until the user says otherwise: 07:00 local time. */
export const REFRESH_MINUTE_OF_DAY_DEFAULT = 7 * 60;
/** The time zone of a user who has not chosen one. */
export const TIME_ZONE_DEFAULT = 'UTC';

/** `GET /v1/settings` and `PATCH /v1/settings` response. */
export const userSettingsSchema = z.object({
  /** Cards in each daily batch: 10, 20 or 30. */
  batchSize: batchSizeSchema,
  /** When the new batch is due, in minutes after local midnight (0 to 1439). */
  refreshMinuteOfDay: minuteOfDaySchema,
  /** IANA time zone the refresh time and the local day are read in. */
  timeZone: timeZoneSchema,
});
export type UserSettings = z.infer<typeof userSettingsSchema>;

/** A new user's settings, as the database defaults them. */
export const USER_SETTINGS_DEFAULTS: UserSettings = {
  batchSize: BATCH_SIZE_DEFAULT,
  refreshMinuteOfDay: REFRESH_MINUTE_OF_DAY_DEFAULT,
  timeZone: TIME_ZONE_DEFAULT,
};

/**
 * `PATCH /v1/settings` body: any of the settings, at least one. Fields left out keep their
 * value. A time zone the platform does not know is refused on `fieldErrors.timeZone`, so
 * the daily build never meets one it cannot read.
 */
export const updateSettingsRequestSchema = z
  .strictObject({
    batchSize: batchSizeSchema.optional(),
    refreshMinuteOfDay: minuteOfDaySchema.optional(),
    timeZone: timeZoneSchema.optional(),
  })
  .refine((request) => Object.values(request).some((value) => value !== undefined), {
    error: 'Change at least one setting',
  });
export type UpdateSettingsRequest = z.infer<typeof updateSettingsRequestSchema>;
