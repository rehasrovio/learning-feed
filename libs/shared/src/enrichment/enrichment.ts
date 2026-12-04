import { z } from 'zod';
import { hasNoDuplicates, idSchema, utcTimestampSchema } from '../common/primitives.js';

/** Longest card summary: about three short sentences, what fits on a card without scrolling. */
export const SUMMARY_MAX_CHARS = 600;
export const TAGS_MAX = 8;
export const TAG_MAX_CHARS = 40;
export const MODEL_NAME_MAX_CHARS = 100;

/**
 * How the summary was made: by the AI model, or by the extractive fallback when the model
 * is unavailable or its answer fails validation (LF-4).
 */
export const ENRICHMENT_METHODS = ['ai', 'extractive'] as const;
export const enrichmentMethodSchema = z.enum(ENRICHMENT_METHODS);
export type EnrichmentMethod = z.infer<typeof enrichmentMethodSchema>;

/** A topic tag: trimmed and lower-cased so `Rust` and `rust ` are the same tag. */
export const tagSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(1)
  .max(TAG_MAX_CHARS)
  .regex(/^[\p{L}\p{N}][\p{L}\p{N} +#.-]*$/u, 'Tags are words, digits and + # . - only');
export type Tag = z.infer<typeof tagSchema>;

export const tagsSchema = z
  .array(tagSchema)
  .max(TAGS_MAX)
  .refine(hasNoDuplicates, { error: 'A tag can be listed only once' });

/**
 * The summary and tags derived from an item. `model` names the AI model for `ai` and is
 * `null` for `extractive`, so a bad batch of summaries can be traced to its model.
 */
export const enrichmentSchema = z
  .object({
    itemId: idSchema,
    summary: z.string().trim().min(1).max(SUMMARY_MAX_CHARS),
    tags: tagsSchema,
    method: enrichmentMethodSchema,
    model: z.string().min(1).max(MODEL_NAME_MAX_CHARS).nullable(),
    createdAt: utcTimestampSchema,
  })
  .refine((enrichment) => (enrichment.method === 'ai') === (enrichment.model !== null), {
    error: 'An AI summary names its model; an extractive one does not',
    path: ['model'],
  });
export type Enrichment = z.infer<typeof enrichmentSchema>;
