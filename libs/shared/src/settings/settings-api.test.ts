import { describe, expect, it } from 'vitest';
import { formatClockTime, parseClockTime } from '../common/local-time.js';
import {
  USER_SETTINGS_DEFAULTS,
  updateSettingsRequestSchema,
  userSettingsSchema,
} from './settings-api.js';
import {
  batchSizeForPace,
  IDEAS_PER_PACE,
  PACE_MINUTES,
  paceForBatchSize,
} from '../batches/pace.js';

describe('settings contract', () => {
  it('accepts the defaults', () => {
    expect(userSettingsSchema.parse(USER_SETTINGS_DEFAULTS)).toEqual(USER_SETTINGS_DEFAULTS);
  });

  it('accepts a change of any one field', () => {
    expect(updateSettingsRequestSchema.safeParse({ paceMinutes: 15 }).success).toBe(true);
    expect(updateSettingsRequestSchema.safeParse({ batchSize: 30 }).success).toBe(true);
    expect(updateSettingsRequestSchema.safeParse({ refreshMinuteOfDay: 0 }).success).toBe(true);
    expect(updateSettingsRequestSchema.safeParse({ timeZone: 'Asia/Kolkata' }).success).toBe(true);
  });

  it('refuses an empty change, an unknown field and an unknown time zone', () => {
    expect(updateSettingsRequestSchema.safeParse({}).success).toBe(false);
    expect(updateSettingsRequestSchema.safeParse({ batchSize: 10, x: 1 }).success).toBe(false);
    expect(updateSettingsRequestSchema.safeParse({ timeZone: 'Nowhere/City' }).success).toBe(false);
  });

  it('refuses a pace that is not offered, and a pace sent with the older batch size', () => {
    expect(updateSettingsRequestSchema.safeParse({ paceMinutes: 7 }).success).toBe(false);
    const both = updateSettingsRequestSchema.safeParse({ paceMinutes: 5, batchSize: 10 });
    expect(both.success).toBe(false);
    expect(both.error?.issues[0]?.path).toEqual(['batchSize']);
  });

  it('keeps the older batch size in step with the default pace', () => {
    expect(USER_SETTINGS_DEFAULTS.batchSize).toBe(
      batchSizeForPace(USER_SETTINGS_DEFAULTS.paceMinutes),
    );
  });
});

describe('pace', () => {
  it('maps each pace to its ideas and older batch size, and back', () => {
    expect(PACE_MINUTES.map((pace) => IDEAS_PER_PACE[pace])).toEqual([3, 5, 8]);
    expect(PACE_MINUTES.map(batchSizeForPace)).toEqual([10, 20, 30]);
    for (const pace of PACE_MINUTES) expect(paceForBatchSize(batchSizeForPace(pace))).toBe(pace);
  });
});

describe('clock times', () => {
  it('formats and parses HH:MM both ways', () => {
    expect(formatClockTime(420)).toBe('07:00');
    expect(formatClockTime(1439)).toBe('23:59');
    expect(parseClockTime('07:00')).toBe(420);
    expect(parseClockTime('00:00')).toBe(0);
  });

  it('round-trips every minute of the day', () => {
    for (let minute = 0; minute < 1440; minute += 1) {
      expect(parseClockTime(formatClockTime(minute))).toBe(minute);
    }
  });

  it('returns null for anything that is not a 24-hour HH:MM', () => {
    for (const value of ['', '7:00', '24:00', '07:60', '07:00:00', 'noon']) {
      expect(parseClockTime(value)).toBeNull();
    }
  });
});
