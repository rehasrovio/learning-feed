import type { Database } from '@learning-feed/db';
import {
  batchSizeForPace,
  paceForBatchSize,
  type PaceMinutes,
  type UpdateSettingsRequest,
  type UserSettings,
} from '@learning-feed/shared';
import type { Kysely } from 'kysely';
import type { SettingsStore } from './settings-service.js';

const SETTINGS_COLUMNS = ['pace_minutes', 'refresh_minute_of_day', 'time_zone'] as const;

function toSettings(row: {
  pace_minutes: PaceMinutes;
  refresh_minute_of_day: number;
  time_zone: string;
}): UserSettings {
  return {
    paceMinutes: row.pace_minutes,
    batchSize: batchSizeForPace(row.pace_minutes),
    refreshMinuteOfDay: row.refresh_minute_of_day,
    timeZone: row.time_zone,
  };
}

/** The pace a change asks for: `paceMinutes`, or the one the older `batchSize` stands for. */
function paceOf(change: UpdateSettingsRequest): PaceMinutes | undefined {
  if (change.paceMinutes !== undefined) return change.paceMinutes;
  return change.batchSize === undefined ? undefined : paceForBatchSize(change.batchSize);
}

/**
 * `SettingsStore` on Postgres. Every query filters on the user's id. The pace is the
 * setting; `batch_size` is written in step with it, so code from before LF-59 still reads
 * a matching size, and is never read here.
 */
export function createSettingsStore(db: Kysely<Database>): SettingsStore {
  return {
    async read(userId) {
      const row = await db
        .selectFrom('users')
        .select(SETTINGS_COLUMNS)
        .where('id', '=', userId)
        .executeTakeFirst();
      return row === undefined ? undefined : toSettings(row);
    },

    async update(userId, change) {
      const pace = paceOf(change);
      const row = await db
        .updateTable('users')
        .set({
          ...(pace === undefined ? {} : { pace_minutes: pace, batch_size: batchSizeForPace(pace) }),
          ...(change.refreshMinuteOfDay === undefined
            ? {}
            : { refresh_minute_of_day: change.refreshMinuteOfDay }),
          ...(change.timeZone === undefined ? {} : { time_zone: change.timeZone }),
        })
        .where('id', '=', userId)
        .returning(SETTINGS_COLUMNS)
        .executeTakeFirst();
      return row === undefined ? undefined : toSettings(row);
    },
  };
}
