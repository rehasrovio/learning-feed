import {
  SummarizerError,
  type SummaryAnswer,
  type SummaryRequest,
  type Summarizer,
} from '../summarizer.js';

/**
 * Test-only: a `Summarizer` that answers from a script instead of a model. Each reply is
 * an answer text or a failure; once the script runs out, the last reply repeats.
 * `requests` records what it was asked, in order.
 */
export type FakeReply = { readonly text: string; readonly finish?: string } | SummarizerError;

export function fakeSummarizer(
  replies: readonly FakeReply[],
  model = 'gemini-test-flash',
): Summarizer & { readonly requests: SummaryRequest[] } {
  const requests: SummaryRequest[] = [];
  return {
    model,
    requests,
    summarize(request): Promise<SummaryAnswer> {
      requests.push(request);
      const reply = replies[Math.min(requests.length, replies.length) - 1];
      if (reply === undefined) return Promise.reject(new Error('fakeSummarizer has no replies'));
      if (reply instanceof SummarizerError) return Promise.reject(reply);
      return Promise.resolve({ text: reply.text, finish: reply.finish ?? 'completed' });
    },
  };
}

/** A valid model answer for the given summary and tags. */
export function answer(summary: string, tags: readonly string[] = []): FakeReply {
  return { text: JSON.stringify({ summary, tags }) };
}
