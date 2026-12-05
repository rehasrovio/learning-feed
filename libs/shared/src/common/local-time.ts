import { z } from 'zod';
import type { LocalDate } from './primitives.js';

/**
 * Local calendar time for a user's own time zone: "today" and "the refresh time" are local
 * concepts, while everything stored is a UTC instant (AGENTS.md §9). Built on the
 * platform's `Intl` time zone data, so there is no dependency and no hand-kept offset table.
 */

export const MINUTES_PER_DAY = 24 * 60;
const MS_PER_MINUTE = 60_000;
const MS_PER_DAY = MINUTES_PER_DAY * MS_PER_MINUTE;

/** Longest time zone name accepted; the longest IANA name is 30 characters. */
export const TIME_ZONE_MAX_CHARS = 64;

/** True when the platform knows the time zone, for example `Europe/Lisbon` or `UTC`. */
export function isKnownTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** An IANA time zone name, such as `Europe/Lisbon`. */
export const timeZoneSchema = z
  .string()
  .min(1)
  .max(TIME_ZONE_MAX_CHARS)
  .refine(isKnownTimeZone, { error: 'Must be an IANA time zone, such as Europe/Lisbon' });
export type TimeZone = z.infer<typeof timeZoneSchema>;

/** Minutes after local midnight, 0 (00:00) to 1439 (23:59). */
export const minuteOfDaySchema = z
  .number()
  .int()
  .min(0)
  .max(MINUTES_PER_DAY - 1);
export type MinuteOfDay = z.infer<typeof minuteOfDaySchema>;

/** What a wall clock in some time zone shows at one instant. */
export interface LocalTime {
  readonly date: LocalDate;
  readonly minuteOfDay: MinuteOfDay;
}

interface WallClock {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly hour: number;
  readonly minute: number;
  readonly second: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

/** One formatter per time zone, created on first use (creating them is slow). */
function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let formatter = formatters.get(timeZone);
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      calendar: 'iso8601',
      numberingSystem: 'latn',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      hourCycle: 'h23',
    });
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

function wallClockAt(instant: Date, timeZone: string): WallClock {
  const values: Partial<Record<Intl.DateTimeFormatPartTypes, number>> = {};
  for (const part of formatterFor(timeZone).formatToParts(instant)) {
    if (part.type !== 'literal') values[part.type] = Number(part.value);
  }
  const { year, month, day, hour, minute, second } = values;
  if (
    year === undefined ||
    month === undefined ||
    day === undefined ||
    hour === undefined ||
    minute === undefined ||
    second === undefined
  ) {
    throw new RangeError(`Cannot read the wall clock of ${timeZone}`);
  }
  return { year, month, day, hour, minute, second };
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

function formatDate(year: number, month: number, day: number): LocalDate {
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

function parseDate(date: LocalDate): { year: number; month: number; day: number } {
  const [year = Number.NaN, month = Number.NaN, day = Number.NaN] = date.split('-').map(Number);
  if (![year, month, day].every(Number.isInteger)) {
    throw new RangeError(`Not a YYYY-MM-DD date: ${date}`);
  }
  return { year, month, day };
}

const MINUTES_PER_HOUR = 60;
const CLOCK_TIME_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** A minute of the day as a 24-hour clock time, `HH:MM` (420 is `07:00`). */
export function formatClockTime(minuteOfDay: MinuteOfDay): string {
  const hours = Math.floor(minuteOfDay / MINUTES_PER_HOUR);
  return `${pad(hours, 2)}:${pad(minuteOfDay % MINUTES_PER_HOUR, 2)}`;
}

/**
 * A 24-hour clock time, `HH:MM` (what an `<input type="time">` holds), as minutes after
 * midnight; `null` for anything else, including an empty value.
 */
export function parseClockTime(clockTime: string): MinuteOfDay | null {
  const match = CLOCK_TIME_PATTERN.exec(clockTime);
  if (match === null) return null;
  return Number(match[1]) * MINUTES_PER_HOUR + Number(match[2]);
}

/** The local date and minute of the day that a clock in `timeZone` shows at `instant`. */
export function localTimeAt(instant: Date, timeZone: string): LocalTime {
  const clock = wallClockAt(instant, timeZone);
  return {
    date: formatDate(clock.year, clock.month, clock.day),
    minuteOfDay: clock.hour * MINUTES_PER_HOUR + clock.minute,
  };
}

/** The local date in `timeZone` at `instant`. */
export function localDateAt(instant: Date, timeZone: string): LocalDate {
  return localTimeAt(instant, timeZone).date;
}

/** The date `days` days after `date` (before it when negative). */
export function addDays(date: LocalDate, days: number): LocalDate {
  const { year, month, day } = parseDate(date);
  const shifted = new Date(Date.UTC(year, month - 1, day) + days * MS_PER_DAY);
  return formatDate(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate());
}

/** How far `timeZone` is ahead of UTC at `instant`, in milliseconds (whole seconds). */
function offsetMsAt(instant: Date, timeZone: string): number {
  const clock = wallClockAt(instant, timeZone);
  const wallAsUtc = Date.UTC(
    clock.year,
    clock.month - 1,
    clock.day,
    clock.hour,
    clock.minute,
    clock.second,
  );
  const wholeSecondMs = Math.floor(instant.getTime() / 1000) * 1000;
  return wallAsUtc - wholeSecondMs;
}

/**
 * The UTC instant at which a clock in `timeZone` shows `minuteOfDay` on `date`.
 *
 * Around a daylight-saving change the answer is still well defined: a time shown twice
 * (clocks go back) gives one of the two instants, and a time the clock skips (clocks go
 * forward) gives an instant within an hour of it. Either is close enough for "build the
 * batch before the refresh time".
 */
export function zonedTimeToUtc(date: LocalDate, minuteOfDay: number, timeZone: string): Date {
  const { year, month, day } = parseDate(date);
  const wallAsUtc = Date.UTC(year, month - 1, day, 0, minuteOfDay);
  const firstGuess = wallAsUtc - offsetMsAt(new Date(wallAsUtc), timeZone);
  // The offset at the guess can differ from the offset at the wall time read as UTC when a
  // daylight-saving change lies between them; one correction settles it.
  const correctedOffset = offsetMsAt(new Date(firstGuess), timeZone);
  return new Date(wallAsUtc - correctedOffset);
}
