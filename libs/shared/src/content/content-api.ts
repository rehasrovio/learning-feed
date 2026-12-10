import { z } from 'zod';
import { pageQuerySchema, pageSchema } from '../common/pagination.js';
import { idSchema, utcTimestampSchema } from '../common/primitives.js';
import {
  CONCEPT_NAME_MAX_CHARS,
  contentDocumentSchema,
  contentSourceSchema,
  contentTypeSchema,
  difficultySchema,
  learningObjectiveSchema,
  subjectSlugSchema,
} from './content.js';

/**
 * The reader side of the content library: `/v1/content`. Only published versions are
 * ever returned; a draft, rejected or archived item answers `404` exactly like an id that
 * does not exist. Claims and the sources' extracted text stay on the server.
 */

/** One published item, as lists and links show it. */
export const contentSummarySchema = z.object({
  id: idSchema,
  type: contentTypeSchema,
  subject: subjectSlugSchema,
  concept: z.string().min(1).max(CONCEPT_NAME_MAX_CHARS),
  difficulty: difficultySchema,
  title: z.string().min(1),
  learningObjective: learningObjectiveSchema,
  readTimeMinutes: z.number().int().min(1),
  version: z.number().int().min(1),
  publishedAt: utcTimestampSchema,
});
export type ContentSummary = z.infer<typeof contentSummarySchema>;

/** `GET /v1/content/:id`: the current published version with its sources and links. */
export const contentDetailSchema = contentSummarySchema.extend({
  document: contentDocumentSchema,
  sources: z.array(contentSourceSchema),
  /** Worth reading alongside this one. */
  related: z.array(contentSummarySchema),
  /** Worth reading before this one. */
  prerequisites: z.array(contentSummarySchema),
});
export type ContentDetail = z.infer<typeof contentDetailSchema>;

/** `GET /v1/content` query: newest published first, optionally one subject or type. */
export const listContentQuerySchema = pageQuerySchema.extend({
  subject: subjectSlugSchema.optional(),
  type: contentTypeSchema.optional(),
});
export type ListContentQuery = z.output<typeof listContentQuerySchema>;

export const listContentResponseSchema = pageSchema(contentSummarySchema);
export type ListContentResponse = z.infer<typeof listContentResponseSchema>;
