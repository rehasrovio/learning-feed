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
import type { LibraryItem, LibraryResponse, LibraryState } from '../library/library-api.js';
import type { ContentDetail } from '../content/content-api.js';
import { documentTeaser } from '../content/teaser.js';
import type { Source } from '../sources/source.js';
import type { Topic } from '../topics/topic.js';
import {
  batchFixtures,
  enrichmentFixtures,
  fixtureBatchDate,
  fixtureId,
  interactionFixtures,
  itemFixtures,
  libraryItemFixtureId,
  sourceFixtures,
  topicFixtures,
} from './domain.js';
import { contentDetailFixtures, seasonsCoverFixture } from './content.js';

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
    done: false,
    revisit: null,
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
  libraryTodayCard(),
];

/** The science card from the library, served at position 6 (LF-45), not acted on yet. */
function libraryTodayCard(): TodayCard {
  const card = todayBatchCard(6);
  const detail = contentDetailFixtures.science.card;
  return {
    position: card.position,
    kind: card.kind,
    done: false,
    revisit: null,
    reason: card.reason,
    item: {
      id: libraryItemFixtureId,
      url: null,
      title: detail.title,
      author: null,
      publishedAt: detail.publishedAt,
      durationSeconds: null,
    },
    source: null,
    content: {
      id: detail.id,
      type: detail.type,
      subject: detail.subject,
      difficulty: detail.difficulty,
      readTimeMinutes: detail.readTimeMinutes,
      cover: seasonsCoverFixture,
    },
    topic: null,
    summary: documentTeaser(detail.document),
    tags: [],
    ...notDecided,
  };
}

export const todayResponseFixtures = {
  /** Six cards in a batch of ten (five from sources, one from the library), two acted on. */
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
  /** First run: nothing to show until the user follows a subject. */
  noSources: { status: 'not_ready', batchDate: fixtureBatchDate, reason: 'no_sources' },
  /** Subjects are followed but the daily build has not run yet for today. */
  notBuiltYet: { status: 'not_ready', batchDate: fixtureBatchDate, reason: 'not_built_yet' },
} satisfies Record<string, TodayResponse>;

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

/** A saved copy of `detail`, as `GET /v1/library` answers it (LF-19, LF-58). */
function libraryItem(
  n: number,
  detail: ContentDetail,
  state: LibraryState,
  savedAt: string,
): LibraryItem {
  return {
    itemId: fixtureId('item', n),
    title: detail.title,
    learningObjective: detail.learningObjective,
    teaser: documentTeaser(detail.document),
    content: {
      id: detail.id,
      type: detail.type,
      subject: detail.subject,
      difficulty: detail.difficulty,
      readTimeMinutes: detail.readTimeMinutes,
    },
    saved: true,
    savedAt,
    lastOpenedAt: state === 'unread' ? null : '2026-12-03T21:00:00Z',
    state,
  };
}

/** Three saved items, one in each state, the most recently saved first. */
export const libraryItemFixtures = {
  unread: libraryItem(61, contentDetailFixtures.technology.card, 'unread', '2026-12-03T20:00:00Z'),
  read: libraryItem(62, contentDetailFixtures.psychology.lesson, 'read', '2026-12-02T20:00:00Z'),
  done: libraryItem(63, contentDetailFixtures.science.lesson, 'done', '2026-12-01T20:00:00Z'),
} satisfies Record<LibraryState, LibraryItem>;

export const libraryResponseFixtures = {
  all: {
    items: [libraryItemFixtures.unread, libraryItemFixtures.read, libraryItemFixtures.done],
    nextCursor: null,
  },
  empty: { items: [], nextCursor: null },
} satisfies Record<string, LibraryResponse>;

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
