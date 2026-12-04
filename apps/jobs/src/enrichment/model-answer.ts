import type { QuarantineReason } from '@learning-feed/db';
import { enrichmentSchema, type Enrichment } from '@learning-feed/shared';
import { z } from 'zod';

/**
 * The JSON shape the model is asked for. Kept loose here (any strings) so that the
 * shared `enrichmentSchema` is the one place that decides what a valid summary and tags
 * are; unknown extra fields are ignored.
 */
const modelAnswerShape = z.object({
  summary: z.string(),
  tags: z.array(z.string()),
});

export interface AnswerContext {
  readonly itemId: string;
  readonly model: string;
  readonly createdAt: Date;
}

export type ParsedAnswer =
  | { readonly ok: true; readonly enrichment: Enrichment }
  | { readonly ok: false; readonly reason: QuarantineReason; readonly detail: string };

function describeIssues(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.length > 0 ? issue.path.join('.') : '(root)'}: ${issue.message}`)
    .join('; ');
}

/**
 * Validates a model's answer (AGENTS.md §3: validate data where it enters the system).
 * Returns the enrichment, normalised by the shared schema (tags trimmed and lower-cased),
 * or why the answer must be quarantined. Never throws.
 */
export function parseModelAnswer(text: string, context: AnswerContext): ParsedAnswer {
  if (text.trim() === '') {
    return { ok: false, reason: 'empty_answer', detail: 'The model returned no text' };
  }

  let json: unknown;
  try {
    json = JSON.parse(text) as unknown;
  } catch (error) {
    return {
      ok: false,
      reason: 'not_json',
      detail: error instanceof Error ? error.message : 'Not JSON',
    };
  }

  const shape = modelAnswerShape.safeParse(json);
  if (!shape.success) {
    return { ok: false, reason: 'schema_mismatch', detail: describeIssues(shape.error) };
  }

  const enrichment = enrichmentSchema.safeParse({
    itemId: context.itemId,
    summary: shape.data.summary,
    tags: shape.data.tags,
    method: 'ai',
    model: context.model,
    createdAt: context.createdAt.toISOString(),
  });
  if (!enrichment.success) {
    return { ok: false, reason: 'schema_mismatch', detail: describeIssues(enrichment.error) };
  }
  return { ok: true, enrichment: enrichment.data };
}
