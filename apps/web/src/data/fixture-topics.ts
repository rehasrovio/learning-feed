import {
  createTopicRequestSchema,
  listTopicsResponseSchema,
  topicViewSchema,
  type TopicView,
} from '@learning-feed/shared';
import { fixtureId, fixtureNow, topicFixtures } from '@learning-feed/shared/fixtures';
import type { FeedSource } from './feed-source.js';
import { RejectedRequestError } from './request-errors.js';

type TopicsPart = Pick<FeedSource, 'listTopics' | 'createTopic'>;

/** Numbered after the fixture topics, so created ids never collide with them. */
const FIRST_CREATED_TOPIC_NUMBER = 100;

function byName(a: TopicView, b: TopicView): number {
  return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
}

/**
 * The Topics part of the fixture `FeedSource`: the LF-10 example topics, kept in memory and
 * following the API's rules (name order ignoring case, an opaque cursor, a name the user
 * already has refused as `conflict`).
 */
export function createFixtureTopics(): TopicsPart {
  let topics: TopicView[] = Object.values(topicFixtures)
    .map((topic) => topicViewSchema.parse(topic))
    .sort(byName);
  let created = 0;

  return {
    listTopics: ({ cursor, limit }, signal) => {
      signal.throwIfAborted();
      const start = cursor === undefined ? 0 : Number(cursor);
      if (!Number.isInteger(start) || start < 0) {
        return Promise.reject(new RejectedRequestError('This cursor was not issued by the API.'));
      }
      const end = start + limit;
      return Promise.resolve(
        listTopicsResponseSchema.parse({
          items: topics.slice(start, end),
          nextCursor: end < topics.length ? String(end) : null,
        }),
      );
    },

    createTopic: (input) => {
      const parsed = createTopicRequestSchema.safeParse(input);
      if (!parsed.success) {
        return Promise.reject(new RejectedRequestError('The request body is not valid.'));
      }
      const { name, freshnessHalfLifeHours } = parsed.data;
      if (topics.some((topic) => topic.name.toLowerCase() === name.toLowerCase())) {
        const message = 'You already have a topic with this name.';
        return Promise.reject(new RejectedRequestError(message, { name: [message] }, 'conflict'));
      }
      created += 1;
      const topic = topicViewSchema.parse({
        id: fixtureId('topic', FIRST_CREATED_TOPIC_NUMBER + created),
        name,
        freshnessHalfLifeHours,
        createdAt: fixtureNow,
      });
      topics = [...topics, topic].sort(byName);
      return Promise.resolve(topic);
    },
  };
}
