import { contentDetailSchema, todayResponseSchema } from '@learning-feed/shared';
import { contentDetailFixtures, todayResponseFixtures } from '@learning-feed/shared/fixtures';
import type { FeedSource } from './feed-source.js';
import { createFixtureLibrary, type FixtureLibrary } from './fixture-library.js';
import { createFixtureSettings } from './fixture-settings.js';
import { createFixtureSubjects } from './fixture-subjects.js';
import { RejectedRequestError } from './request-errors.js';

const FIXTURE_CONTENT = Object.values(contentDetailFixtures).flatMap(({ card, lesson }) => [
  card,
  lesson,
]);

/**
 * The `FeedSource` for tests, the Playwright journeys and any build without an API address
 * (`VITE_API_BASE_URL` unset): the shared LF-10 fixtures, parsed through the same schemas
 * the HTTP implementation uses. It answers the fixture day's batch whatever date is asked
 * for; subjects, settings and the Library live in memory and nothing leaves the device.
 */
export function createFixtureFeedSource(
  library: FixtureLibrary = createFixtureLibrary(),
): FeedSource {
  return {
    ...createFixtureSettings(),
    getLibrary: library.getLibrary,
    ...createFixtureSubjects(),
    getToday: (_date, signal) => {
      signal.throwIfAborted();
      return Promise.resolve(todayResponseSchema.parse(todayResponseFixtures.ready));
    },
    getContent: (id, signal) => {
      signal.throwIfAborted();
      const detail = FIXTURE_CONTENT.find((candidate) => candidate.id === id);
      if (detail === undefined) {
        return Promise.reject(
          new RejectedRequestError('That content is not in the library.', undefined, 'not_found'),
        );
      }
      return Promise.resolve(contentDetailSchema.parse(detail));
    },
  };
}
