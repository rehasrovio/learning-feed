import { todayResponseSchema } from '@learning-feed/shared';
import { sourceFixtures, todayResponseFixtures } from '@learning-feed/shared/fixtures';
import { listAllTopics, onboardingOptionsSchema, type FeedSource } from './feed-source.js';
import { createFixtureSettings } from './fixture-settings.js';
import { createFixtureSources } from './fixture-sources.js';
import { createFixtureSubjects } from './fixture-subjects.js';
import { createFixtureTopics } from './fixture-topics.js';
import { offeredTopics } from './onboarding-catalogue.js';

/**
 * The `FeedSource` for tests, the Playwright journeys and any build without an API address
 * (`VITE_API_BASE_URL` unset): the shared LF-10 fixtures, parsed through the same schemas
 * the HTTP implementation uses. It answers the fixture day's batch whatever date is asked
 * for; topics and sources live in memory (see `createFixtureTopics`, `createFixtureSources`)
 * and nothing leaves the device. The starter sources are the fixture sources, which are
 * already followed, so finishing onboarding adds none.
 */
export function createFixtureFeedSource(): FeedSource {
  const topics = createFixtureTopics();
  return {
    ...topics,
    ...createFixtureSources(),
    ...createFixtureSettings(),
    ...createFixtureSubjects(),
    getToday: (_date, signal) => {
      signal.throwIfAborted();
      return Promise.resolve(todayResponseSchema.parse(todayResponseFixtures.ready));
    },
    getOnboardingOptions: async (signal) => {
      const existing = await listAllTopics(topics, signal);
      const starterSources = Object.values(sourceFixtures).map(({ url, name, type }) => ({
        url,
        name,
        type,
      }));
      return onboardingOptionsSchema.parse({
        topics: offeredTopics(existing),
        starterSources,
      });
    },
  };
}
