import { newId } from '@learning-feed/db';
import type { CreateTopicRequest, ListTopicsQuery } from '@learning-feed/shared';
import { z } from 'zod';
import { decodeCursor, encodeCursor } from '../common/cursor.js';
import { NotFoundError } from '../common/domain-errors.js';

/**
 * Application logic for topics: list a user's topics a page at a time, create one and
 * rename one. Every operation takes the owner's id and touches only their topics.
 */

/** A stored topic, as the application sees it. */
export interface Topic {
  readonly id: string;
  readonly name: string;
  readonly freshnessHalfLifeHours: number;
  readonly createdAt: Date;
}

/**
 * Where a page of topics starts: after the topic whose case-folded name is `after`.
 * Names are unique per user ignoring case, so the folded name alone is a stable key.
 */
export interface TopicsPagePosition {
  readonly after: string;
}

/** A listed topic with its keyset position, so a page can end on it. */
export interface PositionedTopic {
  readonly topic: Topic;
  readonly position: TopicsPagePosition;
}

/** Data access the topics logic needs; `createTopicsStore` implements it on Postgres. */
export interface TopicsStore {
  /** Up to `limit` of the user's topics in case-folded name order, after `from`. */
  listPage(
    userId: string,
    page: { readonly from: TopicsPagePosition | undefined; readonly limit: number },
  ): Promise<readonly PositionedTopic[]>;
  /** Throws `ConflictError` when the user already has a topic with that name. */
  insert(userId: string, topic: Omit<Topic, 'createdAt'>): Promise<Topic>;
  /**
   * Renames the user's topic; `undefined` when they have no topic with that id.
   * Throws `ConflictError` when another of their topics has that name.
   */
  rename(userId: string, topicId: string, name: string): Promise<Topic | undefined>;
}

export interface TopicsListing {
  readonly topics: readonly Topic[];
  /** Opaque cursor of the next page; `null` on the last page. */
  readonly nextCursor: string | null;
}

const positionSchema = z.strictObject({ after: z.string() });

export function createTopicsService(store: TopicsStore) {
  return {
    async list(userId: string, { cursor, limit }: ListTopicsQuery): Promise<TopicsListing> {
      const from = cursor === undefined ? undefined : decodeCursor(cursor, positionSchema);
      // One extra row tells whether another page follows, without a count query.
      const rows = await store.listPage(userId, { from, limit: limit + 1 });
      const shown = rows.slice(0, limit);
      const lastShown = shown.at(-1);
      const hasMore = rows.length > limit;
      return {
        topics: shown.map((row) => row.topic),
        nextCursor: hasMore && lastShown ? encodeCursor(lastShown.position) : null,
      };
    },

    create(userId: string, request: CreateTopicRequest): Promise<Topic> {
      return store.insert(userId, {
        id: newId(),
        name: request.name,
        freshnessHalfLifeHours: request.freshnessHalfLifeHours,
      });
    },

    async rename(userId: string, topicId: string, name: string): Promise<Topic> {
      const renamed = await store.rename(userId, topicId, name);
      if (renamed === undefined) throw new NotFoundError('topic');
      return renamed;
    },
  };
}

export type TopicsService = ReturnType<typeof createTopicsService>;
