import type { TopicView } from '@learning-feed/shared';
import type { StarterSource, SuggestedTopic } from './feed-source.js';

/**
 * Topic names suggested on first run. The user's batch is built only from topics they
 * pick, so these are a starting menu, not a default: a picked suggestion is created through
 * the Topics API, and topics the user already has are offered with their own ids.
 */
export const SUGGESTED_TOPIC_NAMES = [
  'Systems design',
  'AI research',
  'Databases',
  'Security',
  'Programming languages',
  'Web performance',
  'Product thinking',
  'Developer tools',
] as const;

/**
 * Starter sources offered on first run against the real API: well-known software
 * engineering writing with long-lived public feeds, plus the Hacker News front page. Each
 * one the user keeps is added through `POST /v1/sources`, exactly like a pasted URL, so the
 * server still detects and checks the feed. Edit this list freely; nothing else depends on it.
 */
export const STARTER_SOURCES: readonly StarterSource[] = [
  { name: 'Hacker News front page', url: 'https://news.ycombinator.com/', type: 'hn' },
  { name: 'Martin Fowler', url: 'https://martinfowler.com/feed.atom', type: 'rss' },
  {
    name: "Simon Willison's Weblog",
    url: 'https://simonwillison.net/atom/everything/',
    type: 'rss',
  },
  { name: 'Julia Evans', url: 'https://jvns.ca/atom.xml', type: 'rss' },
];

/**
 * The topics to offer: every topic the user has, then each suggestion whose name they do
 * not have yet (names compared ignoring case, as the API does).
 */
export function offeredTopics(
  existing: readonly Pick<TopicView, 'id' | 'name'>[],
  suggestions: readonly string[] = SUGGESTED_TOPIC_NAMES,
): SuggestedTopic[] {
  const taken = new Set(existing.map((topic) => topic.name.toLowerCase()));
  return [
    ...existing.map(({ id, name }) => ({ id, name })),
    ...suggestions
      .filter((name) => !taken.has(name.toLowerCase()))
      .map((name) => ({ id: null, name })),
  ];
}
