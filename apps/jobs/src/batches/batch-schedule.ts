import { addDays, localDateAt, localTimeAt, type LocalDate } from '@learning-feed/shared';

/**
 * How long before the user's refresh time their day's batch is built (the LF-5
 * requirement: "the batch is built an hour before the refresh time"), so it is ready, and
 * cached on the device, when the user opens the app.
 */
export const BUILD_LEAD_MINUTES = 60;

const MS_PER_MINUTE = 60_000;

/** When a user's new batch is due: a time of day in their own time zone. */
export interface RefreshSchedule {
  /** Minutes after local midnight, 0–1439 (`users.refresh_minute_of_day`). */
  readonly refreshMinuteOfDay: number;
  /** IANA time zone the time of day is read in (`users.time_zone`). */
  readonly timeZone: string;
}

/**
 * The local day whose batch should exist at `now`: the day whose build time (its refresh
 * time minus `BUILD_LEAD_MINUTES`) is the latest one at or before `now`.
 *
 * For a user refreshing at 07:00, from 06:00 on 5 December it is 5 December; before
 * 06:00 it is still 4 December. Read at `now + lead`, so a daylight-saving change between
 * the two is handled by the time zone data. Pure. Throws `RangeError` for a time zone the
 * platform does not know.
 */
export function batchDateDue(now: Date, schedule: RefreshSchedule): LocalDate {
  const buildLookAhead = new Date(now.getTime() + BUILD_LEAD_MINUTES * MS_PER_MINUTE);
  const local = localTimeAt(buildLookAhead, schedule.timeZone);
  return local.minuteOfDay >= schedule.refreshMinuteOfDay ? local.date : addDays(local.date, -1);
}

/**
 * The local day to build a batch for at `now`, or `null` when there is none: the due day
 * (`batchDateDue`), unless that day is already over where the user lives.
 *
 * So a day's batch can be built from its build time until the day ends: a missed hourly
 * run is caught up by the next one. Between local midnight and the build time the due day
 * is yesterday, and nothing is built: the app asks for the batch of the device's own day,
 * so a batch for yesterday would never be read, yet would use up items (an item is shown
 * in one batch only). Pure; throws `RangeError` for an unknown zone.
 */
export function batchDateToBuild(now: Date, schedule: RefreshSchedule): LocalDate | null {
  const due = batchDateDue(now, schedule);
  return due >= localDateAt(now, schedule.timeZone) ? due : null;
}
