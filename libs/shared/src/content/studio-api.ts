import { z } from 'zod';
import { hasNoDuplicates, httpUrlSchema, idSchema } from '../common/primitives.js';
import {
  CONCEPT_NAME_MAX_CHARS,
  CONTENT_SOURCES_MAX,
  CONTENT_SOURCES_MIN,
  SUBTOPIC_MAX_CHARS,
  contentTypeSchema,
  difficultySchema,
  subjectSlugSchema,
} from './content.js';

/**
 * The editor side of the content library, `/v1/studio` (editors only, decision 0004).
 */

/** Where collecting one reference stands. */
export const REFERENCE_STATUSES = ['pending', 'collected', 'failed'] as const;
export const referenceStatusSchema = z.enum(REFERENCE_STATUSES);
export type ReferenceStatus = z.infer<typeof referenceStatusSchema>;

/**
 * `POST /v1/studio/backlog` body: a card or lesson to write about a concept, with the
 * references its draft must be grounded in. The concept is created when the subject
 * has none of that name; asking for a second card (or lesson) about the same concept is
 * answered `409 conflict`.
 */
export const createBacklogItemRequestSchema = z.strictObject({
  subject: subjectSlugSchema,
  subtopic: z.string().trim().min(1).max(SUBTOPIC_MAX_CHARS).nullable().default(null),
  concept: z.string().trim().min(1).max(CONCEPT_NAME_MAX_CHARS),
  type: contentTypeSchema,
  difficulty: difficultySchema,
  referenceUrls: z
    .array(httpUrlSchema)
    .min(CONTENT_SOURCES_MIN)
    .max(CONTENT_SOURCES_MAX)
    .refine(hasNoDuplicates, 'A reference is listed once'),
});
export type CreateBacklogItemRequest = z.output<typeof createBacklogItemRequestSchema>;
export type CreateBacklogItemRequestInput = z.input<typeof createBacklogItemRequestSchema>;

export const backlogReferenceSchema = z.object({
  url: httpUrlSchema,
  status: referenceStatusSchema,
});
export type BacklogReference = z.infer<typeof backlogReferenceSchema>;

/** `POST /v1/studio/backlog` response (201). */
export const backlogItemSchema = z.object({
  itemId: idSchema,
  conceptId: idSchema,
  subject: subjectSlugSchema,
  concept: z.string().min(1).max(CONCEPT_NAME_MAX_CHARS),
  type: contentTypeSchema,
  difficulty: difficultySchema,
  references: z.array(backlogReferenceSchema),
});
export type BacklogItem = z.infer<typeof backlogItemSchema>;
