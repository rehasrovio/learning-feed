import {
  batchSizeForPace,
  paceForBatchSize,
  updateSettingsRequestSchema,
  USER_SETTINGS_DEFAULTS,
  type UserSettings,
} from '@learning-feed/shared';
import type { FeedSource } from './feed-source.js';
import { RejectedRequestError } from './request-errors.js';

type SettingsPart = Pick<FeedSource, 'getSettings' | 'updateSettings'>;

/**
 * Settings kept in memory for the fixture build, validated with the same shared schema as
 * `PATCH /v1/settings`, so field errors look the same as the API's.
 */
export function createFixtureSettings(): SettingsPart {
  let settings: UserSettings = USER_SETTINGS_DEFAULTS;
  return {
    getSettings: (signal) => {
      signal.throwIfAborted();
      return Promise.resolve(settings);
    },
    updateSettings: (change) => {
      const parsed = updateSettingsRequestSchema.safeParse(change);
      if (!parsed.success) {
        const fieldErrors: Record<string, string[]> = {};
        for (const issue of parsed.error.issues) {
          const field = String(issue.path[0] ?? 'body');
          fieldErrors[field] = [...(fieldErrors[field] ?? []), issue.message];
        }
        return Promise.reject(
          new RejectedRequestError('Some settings are not valid.', fieldErrors),
        );
      }
      const { paceMinutes, batchSize } = parsed.data;
      const pace =
        paceMinutes ??
        (batchSize === undefined ? settings.paceMinutes : paceForBatchSize(batchSize));
      settings = {
        paceMinutes: pace,
        batchSize: batchSizeForPace(pace),
        refreshMinuteOfDay: parsed.data.refreshMinuteOfDay ?? settings.refreshMinuteOfDay,
        timeZone: parsed.data.timeZone ?? settings.timeZone,
      };
      return Promise.resolve(settings);
    },
  };
}
