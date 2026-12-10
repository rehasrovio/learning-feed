import { z } from 'zod';
import { pageQuerySchema, pageSchema } from '../common/pagination.js';
import {
  hasNoDuplicates,
  httpUrlSchema,
  idSchema,
  utcTimestampSchema,
} from '../common/primitives.js';
import {
  CONCEPT_NAME_MAX_CHARS,
  CONTENT_SOURCES_MAX,
  CONTENT_SOURCES_MIN,
  SUBTOPIC_MAX_CHARS,
  contentClaimSchema,
  contentDocumentSchema,
  contentStatusSchema,
  contentTypeSchema,
  difficultySchema,
  subjectSlugSchema,
} from './content.js';
import { contentCheckReportSchema } from './quality.js';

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

// --- Review (LF-41) -----------------------------------------------------------------

/** Where a draft stands in review. */
export const DRAFT_REVIEW_STATES = [
  'awaiting_review',
  'rejected',
  'regeneration_requested',
] as const;
export const draftReviewStateSchema = z.enum(DRAFT_REVIEW_STATES);
export type DraftReviewState = z.infer<typeof draftReviewStateSchema>;

/**
 * The queues the Studio lists: drafts by review state, then `backlog` (items with no
 * version yet), `published` and `archived` items.
 */
export const STUDIO_QUEUES = [...DRAFT_REVIEW_STATES, 'backlog', 'published', 'archived'] as const;
export const studioQueueSchema = z.enum(STUDIO_QUEUES);
export type StudioQueue = z.infer<typeof studioQueueSchema>;

/** `GET /v1/studio/queue` query: oldest first, so the review queue is first in, first out. */
export const studioQueueQuerySchema = pageQuerySchema.extend({
  queue: studioQueueSchema.default('awaiting_review'),
  subject: subjectSlugSchema.optional(),
});
export type StudioQueueQuery = z.output<typeof studioQueueQuerySchema>;
export type StudioQueueQueryInput = z.input<typeof studioQueueQuerySchema>;

export const studioQueueItemSchema = z.object({
  itemId: idSchema,
  type: contentTypeSchema,
  subject: subjectSlugSchema,
  concept: z.string().min(1).max(CONCEPT_NAME_MAX_CHARS),
  difficulty: difficultySchema,
  status: contentStatusSchema,
  /** The draft's title, else the published version's, else `null` (backlog). */
  title: z.string().min(1).nullable(),
  checkOutcome: z.enum(['passed', 'blocked']).nullable(),
  /** A warning or flag from the checks that the editor should read. */
  needsAttention: z.boolean(),
  createdAt: utcTimestampSchema,
});
export type StudioQueueItem = z.infer<typeof studioQueueItemSchema>;

export const studioQueueResponseSchema = pageSchema(studioQueueItemSchema);
export type StudioQueueResponse = z.infer<typeof studioQueueResponseSchema>;

export const studioSourceSchema = z.object({
  id: idSchema,
  url: httpUrlSchema,
  title: z.string().min(1),
  publisher: z.string().nullable(),
  retrievedAt: utcTimestampSchema,
  extractedText: z.string(),
});
export type StudioSource = z.infer<typeof studioSourceSchema>;

export const studioDraftSchema = z.object({
  versionId: idSchema,
  reviewState: draftReviewStateSchema,
  regenerationNote: z.string().nullable(),
  document: contentDocumentSchema,
  claims: z.array(contentClaimSchema),
  sourceIds: z.array(idSchema),
  readTimeMinutes: z.number().int().min(1),
  /** Send back in `If-Match` to edit or approve this exact text. Also the `ETag` header. */
  etag: z.string().min(1),
  checks: contentCheckReportSchema.nullable(),
});
export type StudioDraft = z.infer<typeof studioDraftSchema>;

/** `GET /v1/studio/content/:id`: everything an editor needs to review one item. */
export const studioContentDetailSchema = z.object({
  item: z.object({
    id: idSchema,
    type: contentTypeSchema,
    status: contentStatusSchema,
    difficulty: difficultySchema,
    subject: subjectSlugSchema,
    subtopic: z.string().nullable(),
    concept: z.string().min(1).max(CONCEPT_NAME_MAX_CHARS),
    publishedVersion: z.number().int().min(1).nullable(),
  }),
  draft: studioDraftSchema.nullable(),
  /** The item's collected sources, with the text drafts are checked against. */
  sources: z.array(studioSourceSchema),
  references: z.array(
    z.object({
      url: httpUrlSchema,
      status: referenceStatusSchema,
      failureReason: z.string().nullable(),
    }),
  ),
  /** Published versions, newest first. */
  versions: z.array(
    z.object({
      version: z.number().int().min(1),
      title: z.string(),
      publishedAt: utcTimestampSchema,
    }),
  ),
  /** Review decisions on any version of the item, newest first. */
  reviews: z.array(
    z.object({
      decision: z.enum(['approved', 'rejected', 'regenerate']),
      note: z.string().nullable(),
      createdAt: utcTimestampSchema,
    }),
  ),
  /** The latest generation attempt, or `null` before the first one. */
  generation: z
    .object({
      status: z.enum(['running', 'succeeded', 'failed', 'quarantined']),
      failureReason: z.string().nullable(),
      attempts: z.number().int().min(1),
      startedAt: utcTimestampSchema,
    })
    .nullable(),
});
export type StudioContentDetail = z.infer<typeof studioContentDetailSchema>;

/** `PATCH /v1/studio/content/:id/draft` body; send the draft's `etag` in `If-Match`. */
export const updateDraftRequestSchema = z.strictObject({
  document: contentDocumentSchema,
  claims: z.array(contentClaimSchema).min(1),
  sourceIds: z
    .array(idSchema)
    .min(CONTENT_SOURCES_MIN)
    .max(CONTENT_SOURCES_MAX)
    .refine(hasNoDuplicates, 'A source is listed once'),
});
export type UpdateDraftRequest = z.infer<typeof updateDraftRequestSchema>;

/** Longest reject reason or regeneration note (the database allows 2,000). */
export const REVIEW_NOTE_MAX_CHARS = 2000;
const reviewNoteSchema = z.string().trim().min(1).max(REVIEW_NOTE_MAX_CHARS);

/** `POST /v1/studio/content/:id/reject` body. */
export const rejectDraftRequestSchema = z.strictObject({ reason: reviewNoteSchema });
export type RejectDraftRequest = z.infer<typeof rejectDraftRequestSchema>;

/** `POST /v1/studio/content/:id/regenerate` body: what the next draft should do better. */
export const regenerateDraftRequestSchema = z.strictObject({ note: reviewNoteSchema });
export type RegenerateDraftRequest = z.infer<typeof regenerateDraftRequestSchema>;
