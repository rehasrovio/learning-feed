import {
  CONTENT_SOURCES_MAX,
  CONTENT_TITLE_MAX_CHARS,
  cardDraftBodySchema,
  contentClaimSchema,
  coverSchema,
  lessonDraftBodySchema,
  type ContentType,
  type Difficulty,
  type SubjectSlug,
} from '@learning-feed/shared';
import { z } from 'zod';
import type { ModelAnswer } from '../gemini/gemini-client.js';

/**
 * Writes a draft card or lesson from collected sources (LF-39). The inner layer owns this
 * interface; the Gemini adapter implements it and tests use a fake. The answer is
 * untrusted: `parseDraftAnswer` validates it.
 */
export interface DraftWriter {
  /** Stored with every run, so a bad draft can be traced to the model that wrote it. */
  readonly model: string;
  /** Version of the prompt; a new version makes every concept eligible again. */
  readonly promptVersion: string;
  /** Throws `ModelError` when no answer can be had. */
  write(request: DraftRequest, signal: AbortSignal): Promise<ModelAnswer>;
}

/** A source as the model sees it: a short label in place of our id. */
export interface DraftSource {
  /** `S1` to `S5`, in the editor's order. */
  readonly label: string;
  readonly title: string;
  readonly url: string;
  readonly text: string;
}

export interface DraftRequest {
  readonly type: ContentType;
  readonly difficulty: Difficulty;
  readonly subject: SubjectSlug;
  readonly subtopic: string | null;
  readonly concept: string;
  /** The editor's note when the previous draft was sent back for regeneration (LF-41). */
  readonly editorNote: string | null;
  readonly sources: readonly DraftSource[];
  /**
   * The published version being redrafted (LF-81), when the item is published without the
   * reader blocks; `null` for a first draft or a regeneration.
   */
  readonly currentVersion: CurrentVersion | null;
}

/** A published version as the writer sees it: its document, and its claims by source label. */
export interface CurrentVersion {
  readonly version: number;
  readonly document: { readonly title: string; readonly body: Readonly<Record<string, unknown>> };
  readonly claims: readonly {
    readonly text: string;
    readonly source: string;
    readonly quote: string;
  }[];
}

/** Most claims a draft lists. Enough for a lesson; a card needs three to six. */
export const DRAFT_CLAIMS_MAX = 30;

/** The label of the source at `index` (0-based). */
export function sourceLabel(index: number): string {
  return `S${String(index + 1)}`;
}

const sourceLabelSchema = z
  .string()
  .regex(new RegExp(`^S[1-${String(CONTENT_SOURCES_MAX)}]$`))
  .describe('The label of the source the claim rests on, such as S1');

const claimAnswerSchema = z.object({
  text: contentClaimSchema.shape.text.describe('One factual statement the draft makes'),
  source: sourceLabelSchema,
  quote: contentClaimSchema.shape.quote.describe(
    'Words copied exactly from that source that support the claim',
  ),
});

const titleAnswerSchema = z.string().trim().min(1).max(CONTENT_TITLE_MAX_CHARS);

/** What the model must answer for each content type; refinements are checked on parse. */
export const DRAFT_ANSWER_SCHEMAS = {
  card: z.object({
    title: titleAnswerSchema,
    body: cardDraftBodySchema,
    claims: z.array(claimAnswerSchema).min(1).max(DRAFT_CLAIMS_MAX),
    /** The card's cover art (LF-64). A cover that breaks the contract is dropped, never the draft. */
    cover: coverSchema.optional(),
  }),
  lesson: z.object({
    title: titleAnswerSchema,
    body: lessonDraftBodySchema,
    claims: z.array(claimAnswerSchema).min(1).max(DRAFT_CLAIMS_MAX),
    cover: coverSchema.optional(),
  }),
} as const;
