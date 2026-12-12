import type { ApiErrorResponse } from '../api/api-error.js';
import type { BatchCard } from '../batches/batch.js';
import type { TodayCard, TodayResponse } from '../batches/today-api.js';
import type { Interaction } from '../interactions/interaction.js';
import type {
  InteractionInput,
  RecordInteractionsRequest,
  RecordInteractionsResponse,
} from '../interactions/interactions-api.js';
import type { Item } from '../items/item.js';
import type { Source } from '../sources/source.js';
import type {
  CreateSourceRequestInput,
  ListSourcesResponse,
  SourceStats,
  SourceView,
  UpdateSourceRequest,
} from '../sources/sources-api.js';
import type { Topic } from '../topics/topic.js';
import type {
  CreateTopicRequestInput,
  ListTopicsResponse,
  TopicView,
  UpdateTopicRequest,
} from '../topics/topics-api.js';
import {
  batchFixtures,
  enrichmentFixtures,
  fixtureBatchDate,
  interactionFixtures,
  itemFixtures,
  sourceFixtures,
  topicFixtures,
} from './domain.js';

/** Request and response bodies built from the domain fixtures, so they agree with each other. */

interface CardParts {
  item: Item;
  source: Source;
  topic: Topic | null;
  summary: string | null;
  tags: string[];
}

/** The stored card at a position of the Today batch fixture. */
function todayBatchCard(position: number): BatchCard {
  const card = batchFixtures.today.cards.find((candidate) => candidate.position === position);
  if (card === undefined) {
    throw new Error(`The Today batch fixture has no card at position ${String(position)}`);
  }
  return card;
}

function todayCard(
  position: number,
  parts: CardParts,
  state: Pick<TodayCard, 'decision' | 'opened'>,
): TodayCard {
  const card = todayBatchCard(position);
  return {
    position: card.position,
    kind: card.kind,
    reason: card.reason,
    item: {
      id: parts.item.id,
      url: parts.item.url,
      title: parts.item.title,
      author: parts.item.author,
      publishedAt: parts.item.publishedAt,
      durationSeconds: parts.item.durationSeconds,
    },
    source: { id: parts.source.id, name: parts.source.name, type: parts.source.type },
    content: null,
    topic: parts.topic === null ? null : { id: parts.topic.id, name: parts.topic.name },
    summary: parts.summary,
    tags: parts.tags,
    ...state,
  };
}

const notDecided = { decision: null, opened: false } as const;

const todayCards: TodayCard[] = [
  todayCard(
    1,
    {
      item: itemFixtures.article,
      source: sourceFixtures.engineeringBlog,
      topic: topicFixtures.systemsDesign,
      summary: enrichmentFixtures.aiSummary.summary,
      tags: enrichmentFixtures.aiSummary.tags,
    },
    { decision: 'save', opened: true },
  ),
  todayCard(
    2,
    {
      item: itemFixtures.video,
      source: sourceFixtures.talksChannel,
      topic: topicFixtures.systemsDesign,
      summary: null,
      tags: [],
    },
    { decision: 'skip', opened: false },
  ),
  todayCard(
    3,
    {
      item: itemFixtures.paper,
      source: sourceFixtures.mutedPapers,
      topic: topicFixtures.aiResearch,
      summary: null,
      tags: [],
    },
    notDecided,
  ),
  todayCard(
    4,
    {
      item: itemFixtures.discussion,
      source: sourceFixtures.hackerNews,
      topic: null,
      summary: enrichmentFixtures.extractiveFallback.summary,
      tags: enrichmentFixtures.extractiveFallback.tags,
    },
    notDecided,
  ),
  todayCard(
    5,
    {
      item: itemFixtures.savedEarlier,
      source: sourceFixtures.engineeringBlog,
      topic: topicFixtures.systemsDesign,
      summary: null,
      tags: ['idempotency'],
    },
    notDecided,
  ),
];

export const todayResponseFixtures = {
  /** Five cards in a batch of ten, two already acted on. */
  ready: {
    status: 'ready',
    batch: {
      id: batchFixtures.today.id,
      batchDate: batchFixtures.today.batchDate,
      size: batchFixtures.today.size,
      generatedAt: batchFixtures.today.generatedAt,
    },
    cards: todayCards,
  },
  /** First run: nothing to show until the user adds a source. */
  noSources: { status: 'not_ready', batchDate: fixtureBatchDate, reason: 'no_sources' },
  /** Sources exist but the daily build has not run yet for today. */
  notBuiltYet: { status: 'not_ready', batchDate: fixtureBatchDate, reason: 'not_built_yet' },
} satisfies Record<string, TodayResponse>;

const healthyStats: SourceStats = {
  itemsLast30Days: 42,
  shownLast30Days: 14,
  savedLast30Days: 6,
  skippedLast30Days: 3,
  lastFetchedAt: '2026-12-04T05:00:00Z',
  lastFetchError: null,
};

function sourceView(source: Source, stats: SourceStats): SourceView {
  return {
    id: source.id,
    type: source.type,
    name: source.name,
    url: source.url,
    weight: source.weight,
    muted: source.muted,
    topicIds: source.topicIds,
    createdAt: source.createdAt,
    updatedAt: source.updatedAt,
    stats,
  };
}

export const sourcesApiFixtures = {
  /** A last page of every source, including one whose last fetch failed. */
  listResponse: {
    items: [
      sourceView(sourceFixtures.engineeringBlog, healthyStats),
      sourceView(sourceFixtures.talksChannel, { ...healthyStats, itemsLast30Days: 8 }),
      sourceView(sourceFixtures.hackerNews, {
        itemsLast30Days: 0,
        shownLast30Days: 0,
        savedLast30Days: 0,
        skippedLast30Days: 0,
        lastFetchedAt: '2026-12-04T05:00:00Z',
        lastFetchError: 'Timed out after 10 seconds',
      }),
      sourceView(sourceFixtures.mutedPapers, { ...healthyStats, savedLast30Days: 0 }),
    ],
    nextCursor: null,
  },
  /** Only the URL: weight and topics take their defaults. */
  createMinimal: { url: 'https://blog.example.net/' },
  createFull: {
    url: 'https://www.youtube.com/@exampletalks',
    name: 'Example Talks',
    weight: 4,
    topicIds: [topicFixtures.systemsDesign.id],
  },
  muteRequest: { muted: true },
  reweightRequest: { weight: 5 },
} satisfies {
  listResponse: ListSourcesResponse;
  createMinimal: CreateSourceRequestInput;
  createFull: CreateSourceRequestInput;
  muteRequest: UpdateSourceRequest;
  reweightRequest: UpdateSourceRequest;
};

/** An interaction as the client sends it: the server takes the owner from the session. */
function withoutOwner(interaction: Interaction): InteractionInput {
  return {
    id: interaction.id,
    itemId: interaction.itemId,
    batchId: interaction.batchId,
    type: interaction.type,
    occurredAt: interaction.occurredAt,
  };
}

function topicView(topic: Topic): TopicView {
  return {
    id: topic.id,
    name: topic.name,
    freshnessHalfLifeHours: topic.freshnessHalfLifeHours,
    createdAt: topic.createdAt,
  };
}

export const topicsApiFixtures = {
  /** A last page of every topic, in name order ignoring case. */
  listResponse: {
    items: [topicView(topicFixtures.aiResearch), topicView(topicFixtures.systemsDesign)],
    nextCursor: null,
  },
  /** Only the name: the half-life takes its default. */
  createMinimal: { name: 'Rust' },
  createFull: { name: 'Security', freshnessHalfLifeHours: 24 },
  renameRequest: { name: 'Distributed systems' },
} satisfies {
  listResponse: ListTopicsResponse;
  createMinimal: CreateTopicRequestInput;
  createFull: CreateTopicRequestInput;
  renameRequest: UpdateTopicRequest;
};

export const interactionsApiFixtures = {
  /** An offline queue flushed in one request. */
  syncRequest: {
    interactions: [
      withoutOwner(interactionFixtures.openArticle),
      withoutOwner(interactionFixtures.saveArticle),
      withoutOwner(interactionFixtures.skipVideo),
    ],
  },
  /** The same queue sent again after a dropped connection: the first action was already stored. */
  syncResponse: {
    results: [
      { id: interactionFixtures.openArticle.id, status: 'duplicate' },
      { id: interactionFixtures.saveArticle.id, status: 'recorded' },
      { id: interactionFixtures.skipVideo.id, status: 'recorded' },
    ],
  },
} satisfies {
  syncRequest: RecordInteractionsRequest;
  syncResponse: RecordInteractionsResponse;
};

export const apiErrorFixtures = {
  validationFailed: {
    error: {
      type: 'validation_failed',
      message: 'The request body is not valid',
      requestId: 'req_example_0001',
      fieldErrors: { weight: ['Too big: expected number to be <=5'] },
    },
  },
  unauthenticated: {
    error: {
      type: 'unauthenticated',
      message: 'Sign in to continue',
      requestId: 'req_example_0002',
    },
  },
} satisfies Record<string, ApiErrorResponse>;
