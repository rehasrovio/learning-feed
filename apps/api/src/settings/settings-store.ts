import type { Database } from '@learning-feed/db';
import type { UserSettings } from '@learning-feed/shared';
import type { Kysely } from 'kysely';
import type { SettingsStore } from './settings-service.js';

const SETTINGS_COLUMNS = ['batch_size', 'refresh_minute_of_day', 'time_zone'] as const;

function toSettings(row: {
  batch_size: UserSettings['batchSize'];
  refresh_minute_of_day: number;
  time_zone: string;
}): UserSettings {
  return {
    batchSize: row.batch_size,
    refreshMinuteOfDay: row.refresh_minute_of_day,
    timeZone: row.time_zone,
  };
}

/** `SettingsStore` on Postgres. Every query filters on the user's id. */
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
      const row = await db
        .updateTable('users')
        .set({
          ...(change.batchSize === undefined ? {} : { batch_size: change.batchSize }),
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
