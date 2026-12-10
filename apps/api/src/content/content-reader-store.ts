import type { Database } from '@learning-feed/db';
import {
  contentDocumentSchema,
  contentSourceSchema,
  contentSummarySchema,
  utcTimestampSchema,
  type ContentDetail,
  type ContentSource,
  type ContentSummary,
  type ListContentQuery,
} from '@learning-feed/shared';
import type { Kysely } from 'kysely';
import { z } from 'zod';
import { decodeCursor, encodeCursor } from '../common/cursor.js';

/**
 * Reads of the published library for readers (decision 0004). Every query joins an item
 * to the version its `published_version` points at and requires `status = 'published'`,
 * so a draft, rejected or archived item is never returned.
 */

export interface ContentPage {
  readonly items: readonly ContentSummary[];
  readonly nextCursor: string | null;
}

export interface ContentReaderStore {
  list(query: ListContentQuery): Promise<ContentPage>;
  /** The published item with its sources and links, or `undefined`. */
  get(itemId: string): Promise<ContentDetail | undefined>;
}

/** Keyset position of the last item on a page: newest published first, then by id. */
const cursorSchema = z.object({ publishedAt: utcTimestampSchema, id: z.uuid() });

function publishedQuery(db: Kysely<Database>) {
  return db
    .selectFrom('content_items as i')
    .innerJoin('concepts as c', 'c.id', 'i.concept_id')
    .innerJoin('content_versions as v', (join) =>
      join.onRef('v.content_item_id', '=', 'i.id').onRef('v.version', '=', 'i.published_version'),
    )
    .where('i.status', '=', 'published')
    .select([
      'i.id',
      'i.type',
      'i.difficulty',
      'c.subject',
      'c.name as concept',
      'v.id as version_id',
      'v.version',
      'v.document',
      'v.read_time_minutes',
      'v.published_at',
    ]);
}

type PublishedRow = Awaited<
  ReturnType<ReturnType<typeof publishedQuery>['executeTakeFirstOrThrow']>
>;

function toSummary(row: PublishedRow): ContentSummary {
  const document = contentDocumentSchema.parse(row.document);
  return contentSummarySchema.parse({
    id: row.id,
    type: row.type,
    subject: row.subject,
    concept: row.concept,
    difficulty: row.difficulty,
    title: document.title,
    learningObjective: document.body.learningObjective,
    readTimeMinutes: row.read_time_minutes,
    version: row.version,
    publishedAt: row.published_at?.toISOString(),
  });
}

async function sourcesOf(db: Kysely<Database>, versionId: string): Promise<ContentSource[]> {
  const rows = await db
    .selectFrom('content_version_sources as vs')
    .innerJoin('content_sources as s', 's.id', 'vs.content_source_id')
    .select(['s.id', 's.url', 's.title', 's.publisher', 's.retrieved_at'])
    .where('vs.content_version_id', '=', versionId)
    .orderBy('s.title')
    .execute();
  return rows.map((row) =>
    contentSourceSchema.parse({ ...row, retrievedAt: row.retrieved_at.toISOString() }),
  );
}

/** Published items linked to `itemId`: related in either direction, or its prerequisites. */
async function linked(
  db: Kysely<Database>,
  itemId: string,
  kind: 'related' | 'prerequisite',
): Promise<ContentSummary[]> {
  const links = await db
    .selectFrom('content_relationships')
    .select(['from_id', 'to_id'])
    .where('kind', '=', kind)
    .where((where) =>
      kind === 'related'
        ? where.or([where('from_id', '=', itemId), where('to_id', '=', itemId)])
        : where('from_id', '=', itemId),
    )
    .execute();
  const ids = links.map((link) => (link.from_id === itemId ? link.to_id : link.from_id));
  if (ids.length === 0) return [];
  const rows = await publishedQuery(db).where('i.id', 'in', ids).orderBy('i.id').execute();
  return rows.map(toSummary);
}

export function createContentReaderStore(db: Kysely<Database>): ContentReaderStore {
  return {
    async list(query) {
      let select = publishedQuery(db);
      if (query.subject !== undefined) select = select.where('c.subject', '=', query.subject);
      if (query.type !== undefined) select = select.where('i.type', '=', query.type);
      if (query.cursor !== undefined) {
        const after = decodeCursor(query.cursor, cursorSchema);
        const afterAt = new Date(after.publishedAt);
        select = select.where((where) =>
          where.or([
            where('v.published_at', '<', afterAt),
            where.and([where('v.published_at', '=', afterAt), where('i.id', '<', after.id)]),
          ]),
        );
      }
      const rows = await select
        .orderBy('v.published_at', 'desc')
        .orderBy('i.id', 'desc')
        .limit(query.limit + 1)
        .execute();
      const items = rows.slice(0, query.limit).map(toSummary);
      const last = items.at(-1);
      const nextCursor =
        rows.length > query.limit && last !== undefined
          ? encodeCursor({ publishedAt: last.publishedAt, id: last.id })
          : null;
      return { items, nextCursor };
    },

    async get(itemId) {
      const row = await publishedQuery(db).where('i.id', '=', itemId).executeTakeFirst();
      if (row === undefined) return undefined;
      return {
        ...toSummary(row),
        document: contentDocumentSchema.parse(row.document),
        sources: await sourcesOf(db, row.version_id),
        related: await linked(db, itemId, 'related'),
        prerequisites: await linked(db, itemId, 'prerequisite'),
      };
    },
  };
}
