import { todayResponseSchema } from '@learning-feed/shared';
import {
  fixtureId,
  sourceFixtures,
  todayResponseFixtures,
  topicFixtures,
} from '@learning-feed/shared/fixtures';
import { onboardingOptionsSchema, type FeedSource } from './feed-source.js';
import { createFixtureSources } from './fixture-sources.js';

/**
 * Topic names offered on first run beyond the two the fixtures define. Numbered after the
 * fixture topics so their ids never collide.
 */
const EXTRA_TOPIC_NAMES = [
  'Databases',
  'Security',
  'Programming languages',
  'Web performance',
  'Product thinking',
  'Developer tools',
] as const;
const FIRST_EXTRA_TOPIC_NUMBER = 3;

/**
 * The only `FeedSource` until the app is wired to the API (LF-5, LF-11, and LF-8's
 * `/v1/sources`): the shared LF-10 fixtures, parsed through the same schemas the API
 * implementation will use. It answers the fixture day's batch whatever date is asked for;
 * sources live in memory (see `createFixtureSources`).
 */
export function createFixtureFeedSource(): FeedSource {
  return {
    ...createFixtureSources(),
    getToday: (_date, signal) => {
      signal.throwIfAborted();
      return Promise.resolve(todayResponseSchema.parse(todayResponseFixtures.ready));
    },
    getOnboardingOptions: (signal) => {
      signal.throwIfAborted();
      const fixtureTopics = Object.values(topicFixtures).map(({ id, name }) => ({ id, name }));
      const extraTopics = EXTRA_TOPIC_NAMES.map((name, index) => ({
        id: fixtureId('topic', FIRST_EXTRA_TOPIC_NUMBER + index),
        name,
      }));
      const starterSources = Object.values(sourceFixtures).map(({ id, name, type }) => ({
        id,
        name,
        type,
      }));
      return Promise.resolve(
        onboardingOptionsSchema.parse({
          topics: [...fixtureTopics, ...extraTopics],
          starterSources,
        }),
      );
    },
  };
}
