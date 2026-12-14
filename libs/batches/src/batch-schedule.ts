import { addDays, localDateAt, localTimeAt, type LocalDate } from '@learning-feed/shared';

/** LF-5: the batch must be ready at least this long before the user's refresh time. */
export const READY_BEFORE_REFRESH_MINUTES = 60;
/** The slowest trigger, `batch.yml`, runs once an hour; the Vercel Schedule every 30 minutes (LF-76). */
const SCHEDULE_INTERVAL_MINUTES = 60;
/**
 * How late GitHub may start a scheduled run; its docs warn that runs can be delayed at
 * busy times, and 10 to 30 minutes is what this repo's runs show.
 */
const SCHEDULE_DELAY_ALLOWANCE_MINUTES = 30;

/**
 * How long before the refresh time a day's batch may first be built. The first hourly run
 * inside this window can start up to an interval late, and GitHub can delay it further, so
 * the window is that much longer than the one-hour promise: the batch is still ready, and
 * cached on the device, at least an hour before the refresh time.
 */
export const BUILD_LEAD_MINUTES =
  READY_BEFORE_REFRESH_MINUTES + SCHEDULE_INTERVAL_MINUTES + SCHEDULE_DELAY_ALLOWANCE_MINUTES;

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
 * For a user refreshing at 07:00, from 04:30 on 5 December (150 minutes before) it is
 * 5 December; before then it is still 4 December. Read at `now + lead`, so a daylight-saving change between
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
