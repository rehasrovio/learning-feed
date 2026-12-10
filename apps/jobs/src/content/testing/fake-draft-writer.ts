import { SummarizerError } from '../../enrichment/summarizer.js';
import type { ModelAnswer } from '../../gemini/gemini-client.js';
import type { DraftRequest, DraftWriter } from '../draft-writer.js';

/**
 * Test-only: a `DraftWriter` that answers from a script instead of a model. Each reply is
 * an answer text or a failure; once the script runs out, the last reply repeats.
 * `requests` records what it was asked, in order.
 */
export type FakeDraftReply = { readonly text: string; readonly finish?: string } | SummarizerError;

export function fakeDraftWriter(
  replies: readonly FakeDraftReply[],
  promptVersion = 'draft-test',
): DraftWriter & { readonly requests: DraftRequest[] } {
  const requests: DraftRequest[] = [];
  return {
    model: 'gemini-test-flash',
    promptVersion,
    requests,
    write(request): Promise<ModelAnswer> {
      requests.push(request);
      const reply = replies[Math.min(requests.length, replies.length) - 1];
      if (reply === undefined) return Promise.reject(new Error('fakeDraftWriter has no replies'));
      if (reply instanceof SummarizerError) return Promise.reject(reply);
      return Promise.resolve({ text: reply.text, finish: reply.finish ?? 'completed' });
    },
  };
}
