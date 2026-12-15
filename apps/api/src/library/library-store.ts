import type { Database } from '@learning-feed/db';
import {
  libraryItemSchema,
  readerTeaser,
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
  /** One page of the user's Library under one filter, in the order asked for. */
  list(userId: string, query: LibraryQuery): Promise<LibraryPage>;
}

/**
 * Keyset position of the last item on a page: (rank, item id). The rank is what the
 * filter sorts by (see `createLibraryStore`), so one cursor shape serves every filter.
 */
const cursorSchema = z.object({ rank: z.number().int(), itemId: z.uuid() });

interface LibraryRow {
  readonly item_id: string;
  readonly title: string;
  readonly learning_objective: string;
  readonly key_idea: string | null;
  readonly explanation: string | null;
  readonly first_section_body: string | null;
  readonly content_id: string;
  readonly content_type: string;
  readonly subject: string;
  readonly difficulty: string;
  readonly read_time_minutes: number;
  readonly saved: boolean;
  readonly saved_at: Date | null;
  readonly last_opened_at: Date | null;
  readonly stage: string;
  /** Postgres bigint, which the driver returns as text. */
  readonly rank: string;
}

/**
 * `LibraryStore` on Postgres (LF-19, reshaped in LF-58 and LF-68). The Library shows where
 * every library card the user was served stands, derived from the append-only interactions
 * log so nothing is stored twice:
 *
 * - a card is **saved** when its latest `save`, `skip` or `unsave` is a `save`;
 * - its **stage** is `done` if it was ever finished, `read` if it was ever opened, else
 *   `unread`.
 *
 * The **current batch** is the latest one dated on or before the user's local today; its
 * cards are read on Today, so the Library leaves them alone until the next batch arrives.
 *
 * The filters:
 * - `unread`: cards served in an earlier batch, not in the current one, not finished and
 *   not saved, opened, skipped or not. They build up day after day, so no card the user
 *   was shown ever goes away (LF-68, LF-70: a skip means "not now"). Newest batch first,
 *   in batch order within a batch.
 * - `read`: opened, not finished, any day; last opened first. (No longer shown by the app.)
 * - `done`: finished, any day; last finished first.
 * - `saved`: saved, whatever the stage; last saved first.
 * - `all`: everything above; most recent activity first.
 *
 * Each filter sorts by one integer rank (epoch milliseconds of its time; for `unread` the
 * time the batch was built minus the card's position), so `newest` is rank descending and
 * `oldest` ascending. Only library content is listed (decision 0006). Every query filters
 * on `user_id`, and each page is bounded.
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
                 max(occurred_at) FILTER (WHERE type = 'done') AS done_at,
                 max(occurred_at) FILTER (WHERE type = 'open') AS last_opened_at
          FROM interactions
          WHERE user_id = ${userId} AND type IN ('open', 'done')
          GROUP BY item_id
        ),
        today AS (
          SELECT (now() AT TIME ZONE u.time_zone)::date AS local_date
          FROM users u
          WHERE u.id = ${userId}
        ),
        current_batch AS (
          SELECT b.id
          FROM daily_batches b, today t
          WHERE b.user_id = ${userId} AND b.batch_date <= t.local_date
          ORDER BY b.batch_date DESC
          LIMIT 1
        ),
        current_cards AS (
          SELECT bi.item_id
          FROM batch_items bi
          JOIN current_batch cb ON cb.id = bi.batch_id
          WHERE bi.user_id = ${userId}
        ),
        earlier_cards AS (
          SELECT DISTINCT ON (bi.item_id) bi.item_id, bi.position, b.generated_at
          FROM batch_items bi
          JOIN daily_batches b ON b.id = bi.batch_id
          CROSS JOIN today t
          WHERE bi.user_id = ${userId}
            AND b.user_id = ${userId}
            AND b.batch_date <= t.local_date
            AND b.id NOT IN (SELECT id FROM current_batch)
          ORDER BY bi.item_id, b.batch_date DESC
        ),
        entries AS (
          SELECT i.id AS item_id,
                 coalesce(latest.document, served.document)->>'title' AS title,
                 coalesce(latest.document, served.document)->'body'->>'learningObjective'
                   AS learning_objective,
                 coalesce(latest.document, served.document)->'body'->>'keyIdea' AS key_idea,
                 coalesce(latest.document, served.document)->'body'->>'explanation'
                   AS explanation,
                 coalesce(latest.document, served.document)->'body'->'sections'->0->>'body'
                   AS first_section_body,
                 ci.id AS content_id,
                 ci.type AS content_type,
                 c.subject,
                 ci.difficulty,
                 coalesce(latest.read_time_minutes, served.read_time_minutes) AS read_time_minutes,
                 coalesce(d.type = 'save', false) AS saved,
                 CASE WHEN d.type = 'save' THEN date_trunc('milliseconds', d.occurred_at) END
                   AS saved_at,
                 date_trunc('milliseconds', a.last_opened_at) AS last_opened_at,
                 a.done_at,
                 CASE
                   WHEN a.done_at IS NOT NULL THEN 'done'
                   WHEN a.last_opened_at IS NOT NULL THEN 'read'
                   ELSE 'unread'
                 END AS stage,
                 d.type AS decision,
                 ec.position,
                 ec.generated_at AS served_at,
                 cc.item_id IS NOT NULL AS in_current_batch
          FROM items i
          JOIN content_items ci ON ci.id = i.content_item_id
          JOIN concepts c ON c.id = ci.concept_id
          JOIN content_versions served ON served.id = i.content_version_id
          LEFT JOIN content_versions latest
            ON latest.content_item_id = ci.id AND latest.version = ci.published_version
          LEFT JOIN decisions d ON d.item_id = i.id
          LEFT JOIN activity a ON a.item_id = i.id
          LEFT JOIN current_cards cc ON cc.item_id = i.id
          LEFT JOIN earlier_cards ec ON ec.item_id = i.id
          WHERE i.user_id = ${userId} AND i.origin = 'library'
        ),
        listed AS (
          SELECT *,
                 (served_at IS NOT NULL AND NOT in_current_batch AND stage <> 'done'
                   AND NOT saved) AS in_unread
          FROM entries
        ),
        ranked AS (
          SELECT *,
                 CASE ${state}
                   WHEN 'unread' THEN (extract(epoch FROM served_at) * 1000)::bigint - position
                   WHEN 'read' THEN (extract(epoch FROM last_opened_at) * 1000)::bigint
                   WHEN 'done' THEN (extract(epoch FROM done_at) * 1000)::bigint
                   WHEN 'saved' THEN (extract(epoch FROM saved_at) * 1000)::bigint
                   ELSE (extract(epoch FROM greatest(saved_at, last_opened_at, done_at,
                     CASE WHEN in_unread THEN served_at END)) * 1000)::bigint
                 END AS rank
          FROM listed
          WHERE CASE ${state}
                  WHEN 'unread' THEN in_unread
                  WHEN 'read' THEN stage = 'read'
                  WHEN 'done' THEN stage = 'done'
                  WHEN 'saved' THEN saved
                  ELSE in_unread OR saved OR stage <> 'unread'
                END
        )
        SELECT item_id, title, learning_objective, key_idea, explanation, first_section_body,
               content_id, content_type, subject,
               difficulty, read_time_minutes, saved, saved_at, last_opened_at, stage, rank
        FROM ranked
        WHERE ${after === null}
           OR (rank, item_id) ${beyond} (${after?.rank ?? null}::bigint, ${after?.itemId ?? null}::uuid)
        ORDER BY rank ${direction}, item_id ${direction}
        LIMIT ${limit + 1}
      `.execute(db);

      const page = rows.slice(0, limit);
      const items = page.map(toLibraryItem);
      const last = page.at(-1);
      const nextCursor =
        rows.length > limit && last !== undefined
          ? encodeCursor({ rank: Number(last.rank), itemId: last.item_id })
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
    teaser: readerTeaser({
      keyIdea: row.key_idea,
      explanation: row.explanation,
      firstSectionBody: row.first_section_body,
    }),
    content: {
      id: row.content_id,
      type: row.content_type,
      subject: row.subject,
      difficulty: row.difficulty,
      readTimeMinutes: row.read_time_minutes,
    },
    saved: row.saved,
    savedAt: row.saved_at?.toISOString() ?? null,
    lastOpenedAt: row.last_opened_at?.toISOString() ?? null,
    state: row.stage,
  });
}
