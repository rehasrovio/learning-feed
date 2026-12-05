import type { UpdateSettingsRequest, UserSettings } from '@learning-feed/shared';
import { NotFoundError } from '../common/domain-errors.js';

/**
 * Application logic for the user's batch settings (LF-12): batch size, refresh time and
 * time zone. They live on the caller's `users` row; the daily build reads the same columns.
 */

/** Data access the settings logic needs; `createSettingsStore` implements it on Postgres. */
export interface SettingsStore {
  /** The user's settings; `undefined` when the user row is gone. */
  read(userId: string): Promise<UserSettings | undefined>;
  /** Writes the given fields and returns the settings after the change. */
  update(userId: string, change: UpdateSettingsRequest): Promise<UserSettings | undefined>;
}

export function createSettingsService(store: SettingsStore) {
  return {
    async read(userId: string): Promise<UserSettings> {
      const settings = await store.read(userId);
      if (settings === undefined) throw new NotFoundError('user');
      return settings;
    },

    async update(userId: string, change: UpdateSettingsRequest): Promise<UserSettings> {
      const settings = await store.update(userId, change);
      if (settings === undefined) throw new NotFoundError('user');
      return settings;
    },
  };
}

export type SettingsService = ReturnType<typeof createSettingsService>;
