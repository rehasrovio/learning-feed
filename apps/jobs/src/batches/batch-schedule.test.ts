import { zonedTimeToUtc } from '@learning-feed/shared';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { batchDateDue, batchDateToBuild, BUILD_LEAD_MINUTES } from './batch-schedule.js';

const SEVEN_AM = 7 * 60;
const MINUTE_MS = 60_000;

describe('batchDateDue', () => {
  it.each([
    ['2026-12-05T05:59:00Z', '2026-12-04'],
    ['2026-12-05T06:00:00Z', '2026-12-05'],
    ['2026-12-05T06:59:00Z', '2026-12-05'],
    ['2026-12-05T23:59:00Z', '2026-12-05'],
    ['2026-12-06T05:59:59Z', '2026-12-05'],
  ])('for a 07:00 UTC refresh, at %s the batch of %s is due', (now, expected) => {
    expect(batchDateDue(new Date(now), { refreshMinuteOfDay: SEVEN_AM, timeZone: 'UTC' })).toBe(
      expected,
    );
  });

  it('reads the refresh time in the user’s own time zone', () => {
    // 07:00 in Berlin (UTC+1 in winter) is 06:00 UTC, so the build starts at 05:00 UTC.
    const berlin = { refreshMinuteOfDay: SEVEN_AM, timeZone: 'Europe/Berlin' };

    expect(batchDateDue(new Date('2026-12-05T04:59:00Z'), berlin)).toBe('2026-12-04');
    expect(batchDateDue(new Date('2026-12-05T05:00:00Z'), berlin)).toBe('2026-12-05');
  });

  it('builds a 00:30 refresh on the evening before, in local time', () => {
    const lateNight = { refreshMinuteOfDay: 30, timeZone: 'America/New_York' };

    // 23:30 on 4 December in New York (UTC−5) is 04:30 UTC on 5 December.
    expect(batchDateDue(new Date('2026-12-05T04:29:00Z'), lateNight)).toBe('2026-12-04');
    expect(batchDateDue(new Date('2026-12-05T04:30:00Z'), lateNight)).toBe('2026-12-05');
  });

  it('refuses a time zone the platform does not know', () => {
    expect(() =>
      batchDateDue(new Date('2026-12-05T06:00:00Z'), {
        refreshMinuteOfDay: SEVEN_AM,
        timeZone: 'Mars/Olympus_Mons',
      }),
    ).toThrow(RangeError);
  });

  describe('batchDateToBuild', () => {
    const utcSevenAm = { refreshMinuteOfDay: SEVEN_AM, timeZone: 'UTC' };

    it.each([
      ['2026-12-05T00:30:00Z', null],
      ['2026-12-05T05:59:00Z', null],
      ['2026-12-05T06:00:00Z', '2026-12-05'],
      ['2026-12-05T23:59:00Z', '2026-12-05'],
    ])('for a 07:00 UTC refresh, at %s builds %s', (now, expected) => {
      expect(batchDateToBuild(new Date(now), utcSevenAm)).toBe(expected);
    });

    it('builds tomorrow’s batch tonight when the refresh is just after midnight', () => {
      const justAfterMidnight = { refreshMinuteOfDay: 30, timeZone: 'UTC' };

      expect(batchDateToBuild(new Date('2026-12-04T23:30:00Z'), justAfterMidnight)).toBe(
        '2026-12-05',
      );
    });
  });

  const scheduleArb = fc.record({
    refreshMinuteOfDay: fc.integer({ min: 0, max: 1439 }),
    timeZone: fc.constantFrom(
      'UTC',
      'Europe/Lisbon',
      'America/Los_Angeles',
      'Asia/Kolkata',
      'Pacific/Auckland',
    ),
  });
  const instantArb = fc
    .integer({ min: Date.UTC(2026, 0, 1), max: Date.UTC(2030, 11, 31) })
    .map((ms) => new Date(ms));

  it('never goes back in time, and moves at most one day per day', () => {
    fc.assert(
      fc.property(
        scheduleArb,
        instantArb,
        fc.integer({ min: 1, max: 24 * 60 }),
        (schedule, now, laterMinutes) => {
          const earlier = batchDateDue(now, schedule);
          const later = batchDateDue(new Date(now.getTime() + laterMinutes * MINUTE_MS), schedule);

          expect(later >= earlier).toBe(true);
          const daysApart = (Date.parse(later) - Date.parse(earlier)) / (24 * 60 * MINUTE_MS);
          expect(daysApart).toBeLessThanOrEqual(1);
        },
      ),
    );
  });

  it('makes a new day due at least once every 25 hours (a day plus a daylight-saving hour)', () => {
    fc.assert(
      fc.property(scheduleArb, instantArb, (schedule, now) => {
        const due = batchDateDue(now, schedule);
        const aDayLater = batchDateDue(new Date(now.getTime() + 25 * 60 * MINUTE_MS), schedule);

        expect(aDayLater > due).toBe(true);
      }),
    );
  });

  it('picks the day whose build time (refresh time minus the lead) passed most recently', () => {
    const DST_SLACK_MS = 60 * MINUTE_MS;
    const LEAD_MS = BUILD_LEAD_MINUTES * MINUTE_MS;
    fc.assert(
      fc.property(scheduleArb, instantArb, (schedule, now) => {
        const due = batchDateDue(now, schedule);
        const buildTime =
          zonedTimeToUtc(due, schedule.refreshMinuteOfDay, schedule.timeZone).getTime() - LEAD_MS;

        // The build time has passed, and the next day's (about a day later) has not.
        expect(buildTime).toBeLessThanOrEqual(now.getTime() + DST_SLACK_MS);
        expect(now.getTime()).toBeLessThan(buildTime + 24 * 60 * MINUTE_MS + DST_SLACK_MS);
      }),
    );
  });
});
