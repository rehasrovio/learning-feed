import type { Database } from '@learning-feed/db';
import {
  libraryItemSchema,
  utcTimestampSchema,
  type LibraryItem,
  type LibraryQuery,
} from '@learning-feed/shared';
import { sql, type Kysely } from 'kysely';
import { z } from 'zod';
import { decodeCursor, encodeCursor } from '../common/cursor.js';

export interface LibraryPage {
  readonly items: readonly LibraryItem[];
  readonly nextCursor: string | null;
}

export interface LibraryStore {
  /** One page of the user's saved library items, in the order asked for. */
  list(userId: string, query: LibraryQuery): Promise<LibraryPage>;
}

/** Keyset position of the last item on a page: (saved at, item id) in the page's order. */
const cursorSchema = z.object({ savedAt: utcTimestampSchema, itemId: z.uuid() });

interface LibraryRow {
  readonly item_id: string;
  readonly title: string;
  readonly learning_objective: string;
  readonly content_id: string;
  readonly content_type: string;
  readonly subject: string;
  readonly difficulty: string;
  readonly read_time_minutes: number;
  readonly saved_at: Date;
  readonly last_opened_at: Date | null;
  readonly state: string;
}

/**
 * `LibraryStore` on Postgres (LF-19). The Library is derived from the append-only
 * interactions log, so nothing is stored twice:
 *
 * - an item is saved when its latest `save`, `skip` or `unsave` is a `save` (a skip on the
 *   same card changes the decision, as Today shows it; `unsave` removes it from the Library);
 * - its state comes from everything the user did with it: `done` if it was ever finished,
 *   `read` if it was ever opened, otherwise `unread`.
 *
 * Only library content is listed: the reader cannot open the source items that predate
 * LF-54 (decision 0006). Every query filters on `user_id`, and each page is bounded.
 * Timestamps are cut to milliseconds, the precision of the cursor.
 */
export function createLibraryStore(db: Kysely<Database>): LibraryStore {
  return {
    async list(userId, { state, order, cursor, limit }) {
      const after = cursor === undefined ? null : decodeCursor(cursor, cursorSchema);
      // The order is one of two validated values, so these fragments are fixed SQL.
      const newestFirst = order === 'newest';
      const direction = sql.raw(newestFirst ? 'DESC' : 'ASC');
      const beyond = sql.raw(newestFirst ? '<' : '>');
      const { rows } = await sql<LibraryRow>`
        WITH decisions AS (
          SELECT DISTINCT ON (item_id) item_id, type, occurred_at
          FROM interactions
          WHERE user_id = ${userId} AND type IN ('save', 'skip', 'unsave')
          ORDER BY item_id, occurred_at DESC, received_at DESC, id DESC
        ),
        activity AS (
          SELECT item_id,
                 bool_or(type = 'done') AS done,
                 max(occurred_at) FILTER (WHERE type = 'open') AS last_opened_at
          FROM interactions
          WHERE user_id = ${userId} AND type IN ('open', 'done')
          GROUP BY item_id
        ),
        saved AS (
          SELECT i.id AS item_id,
                 coalesce(latest.document, served.document)->>'title' AS title,
                 coalesce(latest.document, served.document)->'body'->>'learningObjective'
                   AS learning_objective,
                 ci.id AS content_id,
                 ci.type AS content_type,
                 c.subject,
                 ci.difficulty,
                 coalesce(latest.read_time_minutes, served.read_time_minutes) AS read_time_minutes,
                 date_trunc('milliseconds', d.occurred_at) AS saved_at,
                 date_trunc('milliseconds', a.last_opened_at) AS last_opened_at,
                 CASE
                   WHEN coalesce(a.done, false) THEN 'done'
                   WHEN a.last_opened_at IS NOT NULL THEN 'read'
                   ELSE 'unread'
                 END AS state
          FROM decisions d
          JOIN items i ON i.id = d.item_id AND i.user_id = ${userId} AND i.origin = 'library'
          JOIN content_items ci ON ci.id = i.content_item_id
          JOIN concepts c ON c.id = ci.concept_id
          JOIN content_versions served ON served.id = i.content_version_id
          LEFT JOIN content_versions latest
            ON latest.content_item_id = ci.id AND latest.version = ci.published_version
          LEFT JOIN activity a ON a.item_id = i.id
          WHERE d.type = 'save'
        )
        SELECT * FROM saved
        WHERE (${state} = 'all' OR state = ${state})
          AND (${after === null}
               OR (saved_at, item_id) ${beyond} (${after?.savedAt ?? null}::timestamptz, ${after?.itemId ?? null}::uuid))
        ORDER BY saved_at ${direction}, item_id ${direction}
        LIMIT ${limit + 1}
      `.execute(db);

      const items = rows.slice(0, limit).map(toLibraryItem);
      const last = items.at(-1);
      const nextCursor =
        rows.length > limit && last !== undefined
          ? encodeCursor({ savedAt: last.savedAt, itemId: last.itemId })
          : null;
      return { items, nextCursor };
    },
  };
}

/** Validated on the way out, so a broken row fails loudly instead of reaching a client. */
function toLibraryItem(row: LibraryRow): LibraryItem {
  return libraryItemSchema.parse({
    itemId: row.item_id,
    title: row.title,
    learningObjective: row.learning_objective,
    content: {
      id: row.content_id,
      type: row.content_type,
      subject: row.subject,
      difficulty: row.difficulty,
      readTimeMinutes: row.read_time_minutes,
    },
    savedAt: row.saved_at.toISOString(),
    lastOpenedAt: row.last_opened_at?.toISOString() ?? null,
    state: row.state,
  });
}
