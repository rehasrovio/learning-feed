import {
  timeZoneSchema,
  type LocalDate,
  type TimeZone,
  type UtcTimestamp,
} from '@learning-feed/shared';

/** The current time, injected so screens and tests agree on "now". */
export interface Clock {
  now(): Date;
}

export const systemClock: Clock = { now: () => new Date() };

/** A clock stopped at one instant, for tests and fixtures. */
export function fixedClock(instant: UtcTimestamp): Clock {
  const date = new Date(instant);
  return { now: () => new Date(date) };
}

/** The calendar day of `date` on this device, as `YYYY-MM-DD`. "Today" is a local idea. */
export function toLocalDate(date: Date): LocalDate {
  const year = String(date.getFullYear());
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/** `date` as an ISO 8601 UTC timestamp, the format every stored time uses. */
export function toUtcTimestamp(date: Date): UtcTimestamp {
  return date.toISOString();
}

/**
 * The device's IANA time zone as a settings change, or nothing when the browser does not
 * report one the shared schema accepts (the server then keeps its current zone).
 */
export function deviceTimeZoneSetting(): { timeZone?: TimeZone } {
  const reported = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const parsed = timeZoneSchema.safeParse(reported);
  return parsed.success ? { timeZone: parsed.data } : {};
}
