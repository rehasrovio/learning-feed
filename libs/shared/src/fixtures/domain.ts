import type { Batch, BatchCard, CardKind, CardReason } from '../batches/batch.js';
import type { Enrichment } from '../enrichment/enrichment.js';
import type { Interaction } from '../interactions/interaction.js';
import type { Item } from '../items/item.js';
import type { Source } from '../sources/source.js';
import type { Topic } from '../topics/topic.js';

/**
 * Named example records for screens and tests. Every value is fixed (ids, times), so
 * snapshots and assertions stay deterministic. `fixtures.test.ts` proves each one parses.
 */

const ID_PREFIXES = {
  user: 'a',
  topic: '1',
  source: '2',
  item: '3',
  batch: '4',
  interaction: '5',
  concept: 'c',
  content: 'd',
  contentVersion: 'e',
  contentSource: 'f',
} as const;

/** A valid, readable UUID such as `30000000-0000-4000-8000-000000000007` for item 7. */
export function fixtureId(kind: keyof typeof ID_PREFIXES, n: number): string {
  return `${ID_PREFIXES[kind]}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

/** The one user every fixture belongs to. */
export const fixtureUserId = fixtureId('user', 1);

/** The local day the fixtures describe, and the instant the day's batch was built. */
export const fixtureBatchDate = '2026-12-04';
export const fixtureNow = '2026-12-04T06:00:00Z';

export const topicFixtures = {
  systemsDesign: {
    id: fixtureId('topic', 1),
    userId: fixtureUserId,
    name: 'Systems design',
    freshnessHalfLifeHours: 168,
    createdAt: '2026-11-01T09:00:00Z',
  },
  aiResearch: {
    id: fixtureId('topic', 2),
    userId: fixtureUserId,
    name: 'AI research',
    freshnessHalfLifeHours: 48,
    createdAt: '2026-11-01T09:00:00Z',
  },
} satisfies Record<string, Topic>;

export const sourceFixtures = {
  engineeringBlog: {
    id: fixtureId('source', 1),
    userId: fixtureUserId,
    type: 'rss',
    name: 'Example Engineering Blog',
    url: 'https://engineering.example.com/feed.xml',
    weight: 4,
    muted: false,
    topicIds: [topicFixtures.systemsDesign.id],
    createdAt: '2026-11-01T09:05:00Z',
    updatedAt: '2026-11-01T09:05:00Z',
  },
  talksChannel: {
    id: fixtureId('source', 2),
    userId: fixtureUserId,
    type: 'youtube',
    name: 'Example Talks',
    url: 'https://www.youtube.com/feeds/videos.xml?channel_id=UCexampleexampleexample',
    weight: 3,
    muted: false,
    topicIds: [topicFixtures.systemsDesign.id, topicFixtures.aiResearch.id],
    createdAt: '2026-11-01T09:06:00Z',
    updatedAt: '2026-11-01T09:06:00Z',
  },
  hackerNews: {
    id: fixtureId('source', 3),
    userId: fixtureUserId,
    type: 'hn',
    name: 'Hacker News front page',
    url: 'https://news.ycombinator.com/',
    weight: 2,
    muted: false,
    topicIds: [],
    createdAt: '2026-11-01T09:07:00Z',
    updatedAt: '2026-11-01T09:07:00Z',
  },
  mutedPapers: {
    id: fixtureId('source', 4),
    userId: fixtureUserId,
    type: 'rss',
    name: 'Example Papers Digest',
    url: 'https://papers.example.org/rss',
    weight: 5,
    muted: true,
    topicIds: [topicFixtures.aiResearch.id],
    createdAt: '2026-11-02T10:00:00Z',
    updatedAt: '2026-11-20T18:30:00Z',
  },
} satisfies Record<string, Source>;

/**
 * The user's copy of the science card (LF-45): a library item has no source shape, so it
 * is not in `itemFixtures`; Today serves it at position 6.
 */
export const libraryItemFixtureId = fixtureId('item', 60);

export const itemFixtures = {
  article: {
    id: fixtureId('item', 1),
    userId: fixtureUserId,
    sourceId: sourceFixtures.engineeringBlog.id,
    dedupeKey: 'rss:https://engineering.example.com/posts/queues-at-scale',
    kind: 'article',
    url: 'https://engineering.example.com/posts/queues-at-scale',
    title: 'What we learned running queues at scale',
    author: 'Sam Example',
    publishedAt: '2026-12-03T15:00:00Z',
    fetchedAt: '2026-12-04T05:00:00Z',
    durationSeconds: null,
    rawPayload: {
      format: 'xml',
      body: '<item><title>What we learned running queues at scale</title><link>https://engineering.example.com/posts/queues-at-scale</link></item>',
    },
  },
  video: {
    id: fixtureId('item', 2),
    userId: fixtureUserId,
    sourceId: sourceFixtures.talksChannel.id,
    dedupeKey: 'youtube:yt:video:exampleVid01',
    kind: 'video',
    url: 'https://www.youtube.com/watch?v=exampleVid01',
    title: 'Designing for failure, a 20-minute talk',
    author: 'Example Talks',
    publishedAt: '2026-12-02T18:00:00Z',
    fetchedAt: '2026-12-04T05:00:00Z',
    durationSeconds: 1260,
    rawPayload: {
      format: 'xml',
      body: '<entry><yt:videoId>exampleVid01</yt:videoId><title>Designing for failure, a 20-minute talk</title></entry>',
    },
  },
  paper: {
    id: fixtureId('item', 3),
    userId: fixtureUserId,
    sourceId: sourceFixtures.mutedPapers.id,
    dedupeKey: 'rss:https://papers.example.org/abs/2612.00001',
    kind: 'paper',
    url: 'https://papers.example.org/abs/2612.00001',
    title: 'Small models, long contexts: an empirical study',
    author: null,
    publishedAt: '2026-11-30T00:00:00Z',
    fetchedAt: '2026-12-01T05:00:00Z',
    durationSeconds: null,
    rawPayload: {
      format: 'xml',
      body: '<item><title>Small models, long contexts: an empirical study</title></item>',
    },
  },
  discussion: {
    id: fixtureId('item', 4),
    userId: fixtureUserId,
    sourceId: sourceFixtures.hackerNews.id,
    dedupeKey: 'hn:40000001',
    kind: 'discussion',
    url: 'https://news.ycombinator.com/item?id=40000001',
    title: 'Ask HN: How do you keep up without doomscrolling?',
    author: 'examplehn',
    publishedAt: '2026-12-04T01:20:00Z',
    fetchedAt: '2026-12-04T05:00:00Z',
    durationSeconds: null,
    rawPayload: {
      format: 'json',
      body: '{"id":40000001,"type":"story","by":"examplehn","score":312,"title":"Ask HN: How do you keep up without doomscrolling?"}',
    },
  },
  savedEarlier: {
    id: fixtureId('item', 5),
    userId: fixtureUserId,
    sourceId: sourceFixtures.engineeringBlog.id,
    dedupeKey: 'rss:https://engineering.example.com/posts/idempotency-keys',
    kind: 'article',
    url: 'https://engineering.example.com/posts/idempotency-keys',
    title: 'Idempotency keys, explained with receipts',
    author: 'Sam Example',
    publishedAt: '2026-11-20T12:00:00Z',
    fetchedAt: '2026-11-21T05:00:00Z',
    durationSeconds: null,
    rawPayload: {
      format: 'xml',
      body: '<item><title>Idempotency keys, explained with receipts</title></item>',
    },
  },
} satisfies Record<string, Item>;

export const enrichmentFixtures = {
  aiSummary: {
    itemId: itemFixtures.article.id,
    summary:
      'Backpressure beat bigger queues: bounding the queue and shedding load kept latency flat during spikes.',
    tags: ['queues', 'backpressure', 'reliability'],
    method: 'ai',
    model: 'example-model-1',
    createdAt: '2026-12-04T05:10:00Z',
  },
  extractiveFallback: {
    itemId: itemFixtures.discussion.id,
    summary: 'Readers share how they replaced endless feeds with a short, fixed reading list.',
    tags: [],
    method: 'extractive',
    model: null,
    createdAt: '2026-12-04T05:10:00Z',
  },
} satisfies Record<string, Enrichment>;

const reasons = {
  fresh: { code: 'fresh_from_source', label: 'New from Example Engineering Blog' },
  weight: { code: 'high_source_weight', label: 'From a source you rank highly' },
  topic: { code: 'topic_match', label: 'Matches Systems design' },
  moreLikeThis: { code: 'more_like_this', label: 'Like something you asked for more of' },
  resurfaced: { code: 'resurfaced_save', label: 'You saved this two weeks ago' },
  concept: { code: 'key_concept', label: 'A key idea from your saves' },
} satisfies Record<string, CardReason>;

const tenCardKinds: readonly CardKind[] = [
  'article',
  'video',
  'paper',
  'discussion',
  'article',
  'article',
  'video',
  'concept',
  'discussion',
  'resurfaced',
];

const tenCards: BatchCard[] = tenCardKinds.map((kind, index) => ({
  position: index + 1,
  kind,
  itemId: fixtureId('item', 101 + index),
  reason:
    kind === 'resurfaced'
      ? reasons.resurfaced
      : kind === 'concept'
        ? reasons.concept
        : reasons.topic,
}));

export const batchFixtures = {
  /** The batch the Today fixtures show: five cards, one of each item kind plus a resurfaced save. */
  today: {
    id: fixtureId('batch', 1),
    userId: fixtureUserId,
    batchDate: fixtureBatchDate,
    size: 10,
    cards: [
      { position: 1, kind: 'article', itemId: itemFixtures.article.id, reason: reasons.fresh },
      { position: 2, kind: 'video', itemId: itemFixtures.video.id, reason: reasons.topic },
      { position: 3, kind: 'paper', itemId: itemFixtures.paper.id, reason: reasons.weight },
      {
        position: 4,
        kind: 'discussion',
        itemId: itemFixtures.discussion.id,
        reason: reasons.moreLikeThis,
      },
      {
        position: 5,
        kind: 'resurfaced',
        itemId: itemFixtures.savedEarlier.id,
        reason: reasons.resurfaced,
      },
      {
        position: 6,
        kind: 'concept',
        itemId: libraryItemFixtureId,
        reason: { code: 'key_concept', label: 'New in Science' },
      },
    ],
    generatedAt: fixtureNow,
  },
  /** A full batch of the smallest size, with every card kind. */
  fullTen: {
    id: fixtureId('batch', 2),
    userId: fixtureUserId,
    batchDate: '2026-12-03',
    size: 10,
    cards: tenCards,
    generatedAt: '2026-12-03T06:00:00Z',
  },
  /** A day with nothing new to show: the batch exists and is already done. */
  empty: {
    id: fixtureId('batch', 3),
    userId: fixtureUserId,
    batchDate: '2026-12-02',
    size: 30,
    cards: [],
    generatedAt: '2026-12-02T06:00:00Z',
  },
} satisfies Record<string, Batch>;

export const interactionFixtures = {
  saveArticle: {
    id: fixtureId('interaction', 1),
    userId: fixtureUserId,
    itemId: itemFixtures.article.id,
    batchId: batchFixtures.today.id,
    type: 'save',
    occurredAt: '2026-12-04T07:31:00Z',
  },
  skipVideo: {
    id: fixtureId('interaction', 2),
    userId: fixtureUserId,
    itemId: itemFixtures.video.id,
    batchId: batchFixtures.today.id,
    type: 'skip',
    occurredAt: '2026-12-04T07:32:00Z',
  },
  openArticle: {
    id: fixtureId('interaction', 3),
    userId: fixtureUserId,
    itemId: itemFixtures.article.id,
    batchId: batchFixtures.today.id,
    type: 'open',
    occurredAt: '2026-12-04T07:30:30Z',
  },
  moreLikeDiscussion: {
    id: fixtureId('interaction', 4),
    userId: fixtureUserId,
    itemId: itemFixtures.discussion.id,
    batchId: batchFixtures.today.id,
    type: 'more_like_this',
    occurredAt: '2026-12-04T07:33:00Z',
  },
  openFromSavedList: {
    id: fixtureId('interaction', 5),
    userId: fixtureUserId,
    itemId: itemFixtures.savedEarlier.id,
    batchId: null,
    type: 'open',
    occurredAt: '2026-12-01T20:00:00Z',
  },
} satisfies Record<string, Interaction>;
