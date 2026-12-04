import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  addDays,
  isKnownTimeZone,
  localDateAt,
  localTimeAt,
  minuteOfDaySchema,
  timeZoneSchema,
  zonedTimeToUtc,
} from './local-time.js';

/** Zones with and without daylight saving, both sides of UTC, and half-hour offsets. */
const TIME_ZONES = [
  'UTC',
  'Europe/Lisbon',
  'Europe/Berlin',
  'America/New_York',
  'America/Los_Angeles',
  'Asia/Kolkata',
  'Australia/Adelaide',
  'Pacific/Auckland',
  'Pacific/Kiritimati',
  'Pacific/Pago_Pago',
] as const;

const timeZoneArb = fc.constantFrom(...TIME_ZONES);
/** Instants from 2020 to 2035, whole milliseconds. */
const instantArb = fc
  .integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2035, 11, 31) })
  .map((ms) => new Date(ms));

describe('timeZoneSchema', () => {
  it.each(TIME_ZONES)('accepts the IANA zone %s', (zone) => {
    expect(timeZoneSchema.safeParse(zone).success).toBe(true);
  });

  it.each(['', 'Mars/Olympus_Mons', 'Europe/Nowhere', 'x'.repeat(65)])('rejects %j', (zone) => {
    expect(timeZoneSchema.safeParse(zone).success).toBe(false);
  });

  it('knows real zones and not made-up ones', () => {
    expect(isKnownTimeZone('Europe/Lisbon')).toBe(true);
    expect(isKnownTimeZone('Europe/Nowhere')).toBe(false);
  });
});

describe('minuteOfDaySchema', () => {
  it.each([0, 420, 1439])('accepts %i', (minute) => {
    expect(minuteOfDaySchema.safeParse(minute).success).toBe(true);
  });

  it.each([-1, 1440, 7.5])('rejects %d', (minute) => {
    expect(minuteOfDaySchema.safeParse(minute).success).toBe(false);
  });
});

describe('localTimeAt', () => {
  it('reads the date and minute a clock in the zone shows', () => {
    const instant = new Date('2026-12-04T23:30:00Z');

    expect(localTimeAt(instant, 'UTC')).toEqual({ date: '2026-12-04', minuteOfDay: 23 * 60 + 30 });
    expect(localTimeAt(instant, 'Europe/Berlin')).toEqual({ date: '2026-12-05', minuteOfDay: 30 });
    expect(localTimeAt(instant, 'America/New_York')).toEqual({
      date: '2026-12-04',
      minuteOfDay: 18 * 60 + 30,
    });
    expect(localDateAt(instant, 'Asia/Kolkata')).toBe('2026-12-05');
  });

  it('shows midnight as minute 0, never 24:00', () => {
    expect(localTimeAt(new Date('2026-12-04T00:00:00Z'), 'UTC')).toEqual({
      date: '2026-12-04',
      minuteOfDay: 0,
    });
  });
});

describe('addDays', () => {
  it.each([
    ['2026-12-04', 1, '2026-12-05'],
    ['2026-12-31', 1, '2027-01-01'],
    ['2028-02-28', 1, '2028-02-29'],
    ['2027-03-01', -1, '2027-02-28'],
    ['2026-12-04', 0, '2026-12-04'],
  ])('%s plus %i days is %s', (date, days, expected) => {
    expect(addDays(date, days)).toBe(expected);
  });

  it('undoes itself for any shift', () => {
    fc.assert(
      fc.property(instantArb, fc.integer({ min: -400, max: 400 }), (instant, days) => {
        const date = localDateAt(instant, 'UTC');
        expect(addDays(addDays(date, days), -days)).toBe(date);
      }),
    );
  });
});

describe('zonedTimeToUtc', () => {
  it('converts a local wall time to UTC with the offset of that day', () => {
    // Berlin is UTC+1 in winter and UTC+2 in summer.
    expect(zonedTimeToUtc('2026-12-04', 7 * 60, 'Europe/Berlin').toISOString()).toBe(
      '2026-12-04T06:00:00.000Z',
    );
    expect(zonedTimeToUtc('2026-07-04', 7 * 60, 'Europe/Berlin').toISOString()).toBe(
      '2026-07-04T05:00:00.000Z',
    );
    expect(zonedTimeToUtc('2026-12-04', 30, 'Asia/Kolkata').toISOString()).toBe(
      '2026-12-03T19:00:00.000Z',
    );
  });

  it('resolves a time the clock skips (spring forward) to within an hour of it', () => {
    // New York skips 02:00–03:00 on 2026-03-08.
    const instant = zonedTimeToUtc('2026-03-08', 2 * 60 + 30, 'America/New_York');
    const exact = Date.UTC(2026, 2, 8, 7, 30);

    expect(Math.abs(instant.getTime() - exact)).toBeLessThanOrEqual(3_600_000);
  });

  it('gives an instant whose wall clock shows the asked time, for any real wall time', () => {
    fc.assert(
      fc.property(instantArb, timeZoneArb, (instant, zone) => {
        // Every real instant shows a wall time that exists, so converting it back must
        // land on an instant showing the same wall time (one of two when clocks go back).
        const { date, minuteOfDay } = localTimeAt(instant, zone);

        expect(localTimeAt(zonedTimeToUtc(date, minuteOfDay, zone), zone)).toEqual({
          date,
          minuteOfDay,
        });
      }),
    );
  });
});
