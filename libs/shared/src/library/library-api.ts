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
 * Where a saved item stands (LF-19), from everything the user did with it:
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

/** `GET /v1/library` query: a state filter (`unread` by default), the order and the page. */
export const libraryQuerySchema = pageQuerySchema.extend({
  state: z.enum([...LIBRARY_STATES, 'all']).default('unread'),
  order: z.enum(LIBRARY_ORDERS).default('newest'),
});
export type LibraryQuery = z.output<typeof libraryQuerySchema>;
export type LibraryQueryInput = z.input<typeof libraryQuerySchema>;

/**
 * One saved card or lesson. `itemId` is the user's copy, which actions are recorded on;
 * `content` is what the reader opens.
 */
export const libraryItemSchema = z.object({
  itemId: idSchema,
  title: z.string().min(1),
  learningObjective: learningObjectiveSchema,
  content: z.object({
    id: idSchema,
    type: contentTypeSchema,
    subject: subjectSlugSchema,
    difficulty: difficultySchema,
    readTimeMinutes: z.number().int().min(1),
  }),
  savedAt: utcTimestampSchema,
  lastOpenedAt: utcTimestampSchema.nullable(),
  state: libraryStateSchema,
});
export type LibraryItem = z.infer<typeof libraryItemSchema>;

/** `GET /v1/library`: saved items in the order asked for. */
export const libraryResponseSchema = pageSchema(libraryItemSchema);
export type LibraryResponse = z.infer<typeof libraryResponseSchema>;
