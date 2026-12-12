import { CONTENT_TYPES } from '@learning-feed/shared';
import { z } from 'zod';
import { DRAFT_PROMPT_VERSION } from './draft-prompt.js';

/**
 * The file contract between `content-export`, a writer outside the app, and
 * `content-import` (LF-49). One request file per due item; the writer answers with one
 * answer file beside it. Both carry a format marker, so a later change to the contract is
 * a new version rather than a silent change. Answer files are untrusted input: the import
 * validates them here and the draft inside them again with the content contracts.
 */

export const REQUEST_FILE_FORMAT = 'learning-feed/draft-request@1';
export const ANSWER_FILE_FORMAT = 'learning-feed/draft-answer@1';

/**
 * The prompt version recorded on runs whose answers came from files. Separate from the
 * Gemini runs' version so the two never share a run row, while the same instruction and
 * answer schema apply to both. (The column allows 40 characters.)
 */
export const FILE_PROMPT_VERSION = `${DRAFT_PROMPT_VERSION}-file`;

/** Largest answer file read; a lesson with its claims is well under 100 KB. */
export const ANSWER_FILE_MAX_BYTES = 512 * 1024;

export const requestFileName = (itemId: string): string => `${itemId}.request.json`;
export const answerFileName = (itemId: string): string => `${itemId}.answer.json`;
export const ANSWER_FILE_SUFFIX = '.answer.json';

const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);
const itemIdSchema = z.uuid();

export const requestFileSchema = z.object({
  format: z.literal(REQUEST_FILE_FORMAT),
  itemId: itemIdSchema,
  inputSha256: sha256Schema,
  type: z.enum(CONTENT_TYPES),
  concept: z.string(),
  /** Where the writer puts its answer, beside this file. */
  answerFile: z.string(),
  instructions: z.string(),
  input: z.string(),
  answerSchema: z.record(z.string(), z.unknown()),
});
export type RequestFile = z.infer<typeof requestFileSchema>;

export const answerFileSchema = z.object({
  format: z.literal(ANSWER_FILE_FORMAT),
  itemId: itemIdSchema,
  /** Copied from the request file: an answer to an input that has since changed is refused. */
  inputSha256: sha256Schema,
  /** Who wrote it, such as `claude-code/claude-opus-5-5`; stored as the run's model. */
  writer: z.string().trim().min(1).max(100),
  /** The draft itself, checked against the answer schema on import. */
  answer: z.unknown(),
});
export type AnswerFile = z.infer<typeof answerFileSchema>;
