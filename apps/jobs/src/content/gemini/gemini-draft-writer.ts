import { createGeminiClient, type GeminiClientOptions } from '../../gemini/gemini-client.js';
import {
  answerJsonSchema,
  buildDraftInput,
  DRAFT_PROMPT_VERSION,
  systemInstruction,
} from '../draft-prompt.js';
import type { DraftWriter } from '../draft-writer.js';

/** A lesson is long: a minute or two of writing, plus thinking. */
export const DRAFT_TIMEOUT_MS = 180_000;

/** Room for a 2,400-word lesson with its claims as JSON, plus brief thinking. */
const MAX_OUTPUT_TOKENS = 16_384;

/** A `DraftWriter` backed by Gemini (timeouts, retries and pacing in the client). */
export function createGeminiDraftWriter(options: GeminiClientOptions): DraftWriter {
  const client = createGeminiClient({ timeoutMs: DRAFT_TIMEOUT_MS, ...options });
  return {
    model: client.model,
    promptVersion: DRAFT_PROMPT_VERSION,
    write: (request, signal) =>
      client.generate(
        {
          systemInstruction: systemInstruction(request),
          input: buildDraftInput(request),
          schema: answerJsonSchema(request.type),
          maxOutputTokens: MAX_OUTPUT_TOKENS,
        },
        signal,
      ),
  };
}
