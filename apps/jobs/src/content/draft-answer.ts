import {
  contentClaimSchema,
  contentDocumentSchema,
  type ContentClaim,
  type ContentDocument,
  type ContentType,
} from '@learning-feed/shared';
import { z } from 'zod';
import type { ModelAnswer } from '../gemini/gemini-client.js';
import { DRAFT_ANSWER_SCHEMAS, sourceLabel } from './draft-writer.js';

/** Longest reason kept for a quarantined answer (the column allows 500). */
const REASON_MAX_CHARS = 500;

export type DraftParseResult =
  | {
      readonly ok: true;
      readonly document: ContentDocument;
      readonly claims: readonly ContentClaim[];
      /** The sources the claims cite, in the editor's order. */
      readonly citedSourceIds: readonly string[];
    }
  | { readonly ok: false; readonly reason: string };

function reject(reason: string): DraftParseResult {
  return { ok: false, reason: reason.slice(0, REASON_MAX_CHARS) };
}

/**
 * Validates a model's draft against the content contracts and swaps source labels for
 * our ids. `sourceIds` are the item's collected sources in label order (`S1` first).
 * Never throws: an answer that is not JSON, breaks the schema (lengths, sections,
 * questions) or cites a source it was not given is refused with the reason.
 */
export function parseDraftAnswer(
  type: ContentType,
  answer: ModelAnswer,
  sourceIds: readonly string[],
): DraftParseResult {
  if (answer.finish !== 'completed') return reject(`The answer ended as ${answer.finish}`);
  let json: unknown;
  try {
    json = JSON.parse(answer.text) as unknown;
  } catch {
    return reject('The answer is not JSON');
  }
  const parsed = DRAFT_ANSWER_SCHEMAS[type].safeParse(json);
  if (!parsed.success) return reject(`Schema: ${z.prettifyError(parsed.error)}`);

  const idByLabel = new Map(sourceIds.map((id, index) => [sourceLabel(index), id]));
  const claims: ContentClaim[] = [];
  for (const claim of parsed.data.claims) {
    const sourceId = idByLabel.get(claim.source);
    if (sourceId === undefined) return reject(`A claim cites ${claim.source}, which was not given`);
    claims.push(contentClaimSchema.parse({ text: claim.text, sourceId, quote: claim.quote }));
  }
  const document = contentDocumentSchema.parse({
    type,
    title: parsed.data.title,
    body: parsed.data.body,
  });
  const cited = new Set(claims.map((claim) => claim.sourceId));
  return {
    ok: true,
    document,
    claims,
    citedSourceIds: sourceIds.filter((id) => cited.has(id)),
  };
}
