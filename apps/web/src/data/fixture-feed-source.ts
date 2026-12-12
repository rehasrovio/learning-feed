import { todayResponseSchema } from '@learning-feed/shared';
import { todayResponseFixtures } from '@learning-feed/shared/fixtures';
import type { FeedSource } from './feed-source.js';
import { createFixtureSettings } from './fixture-settings.js';
import { createFixtureSubjects } from './fixture-subjects.js';

/**
 * The `FeedSource` for tests, the Playwright journeys and any build without an API address
 * (`VITE_API_BASE_URL` unset): the shared LF-10 fixtures, parsed through the same schemas
 * the HTTP implementation uses. It answers the fixture day's batch whatever date is asked
 * for; subjects and settings live in memory and nothing leaves the device.
 */
export function createFixtureFeedSource(): FeedSource {
  return {
    ...createFixtureSettings(),
    ...createFixtureSubjects(),
    getToday: (_date, signal) => {
      signal.throwIfAborted();
      return Promise.resolve(todayResponseSchema.parse(todayResponseFixtures.ready));
    },
  };
}
