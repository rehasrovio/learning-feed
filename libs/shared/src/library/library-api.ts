import { z } from 'zod';
import { pageQuerySchema, pageSchema } from '../common/pagination.js';
import { idSchema, utcTimestampSchema } from '../common/primitives.js';
import {
  contentTypeSchema,
  difficultySchema,
  learningObjectiveSchema,
  subjectSlugSchema,
} from '../content/content.js';

/**
 * Where a card stands (its stage), from everything the user did with it:
 * - `done`: finished in the reader or marked done, at any time;
 * - `read`: opened at least once, not done;
 * - `unread`: never opened.
 */
export const LIBRARY_STATES = ['unread', 'read', 'done'] as const;
export const libraryStateSchema = z.enum(LIBRARY_STATES);
export type LibraryState = z.infer<typeof libraryStateSchema>;

/** Most recently saved first (the default), or the longest-waiting first (LF-21). */
export const LIBRARY_ORDERS = ['newest', 'oldest'] as const;
export type LibraryOrder = (typeof LIBRARY_ORDERS)[number];

/**
 * The Library's filters (LF-58, LF-68):
 * - `unread`: cards served in an earlier batch (not today's, which is read on Today) that are
 *   not finished, saved or skipped, opened or not; they build up day after day;
 * - `read`: opened, not finished, any day (kept for older clients; the app no longer shows it);
 * - `saved`: saved and not removed, whatever the stage (saved is a mark, not a stage);
 * - `done`: finished, any day;
 * - `all`: everything above.
 */
export const LIBRARY_FILTERS = ['unread', 'read', 'saved', 'done', 'all'] as const;
export type LibraryFilter = (typeof LIBRARY_FILTERS)[number];

/** `GET /v1/library` query: a filter (`unread` by default), the order and the page. */
export const libraryQuerySchema = pageQuerySchema.extend({
  state: z.enum(LIBRARY_FILTERS).default('unread'),
  order: z.enum(LIBRARY_ORDERS).default('newest'),
});
export type LibraryQuery = z.output<typeof libraryQuerySchema>;
export type LibraryQueryInput = z.input<typeof libraryQuerySchema>;

/**
 * One card or lesson in the Library. `itemId` is the user's copy, which actions are
 * recorded on; `content` is what the reader opens. `savedAt` is null when it is not saved.
 */
export const libraryItemSchema = z.object({
  itemId: idSchema,
  title: z.string().min(1),
  /** For editors; kept for older clients. Readers see `teaser` (LF-79). */
  learningObjective: learningObjectiveSchema,
  /** The line shown under the title: see `readerTeaser`. */
  teaser: z.string().min(1).nullable(),
  content: z.object({
    id: idSchema,
    type: contentTypeSchema,
    subject: subjectSlugSchema,
    difficulty: difficultySchema,
    readTimeMinutes: z.number().int().min(1),
  }),
  saved: z.boolean(),
  savedAt: utcTimestampSchema.nullable(),
  lastOpenedAt: utcTimestampSchema.nullable(),
  state: libraryStateSchema,
});
export type LibraryItem = z.infer<typeof libraryItemSchema>;

/** `GET /v1/library`: one filter's items in the order asked for. */
export const libraryResponseSchema = pageSchema(libraryItemSchema);
export type LibraryResponse = z.infer<typeof libraryResponseSchema>;
