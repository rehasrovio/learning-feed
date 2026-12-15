import { SUMMARY_MAX_CHARS } from '../enrichment/enrichment.js';
import { truncateText } from '../common/text.js';
import type { ContentDocument } from './content.js';

/**
 * The parts of a card or lesson a teaser can come from. Each is optional because a stored
 * document may predate the reader blocks (LF-60), and a card has no sections.
 */
export interface TeaserSource {
  readonly keyIdea?: string | null | undefined;
  /** A card's explanation. */
  readonly explanation?: string | null | undefined;
  /** The body of a lesson's first section. */
  readonly firstSectionBody?: string | null | undefined;
}

/** A sentence ends at `.`, `!` or `?` followed by white space. */
const SENTENCE_END = /(?<=[.!?])\s+/;

/**
 * The line a reader sees under a card's title on Today and in the Library (LF-79): its Key
 * idea, or else the first sentence of its explanation (a card) or of its first section (a
 * lesson). Never the learning objective, which is written for editors as an instruction
 * ("Explain why…"). Null when none of them has text. At most `SUMMARY_MAX_CHARS` long.
 */
export function readerTeaser(source: TeaserSource): string | null {
  const keyIdea = source.keyIdea?.trim();
  if (keyIdea) return truncateText(keyIdea, SUMMARY_MAX_CHARS);
  const text = (source.explanation ?? source.firstSectionBody)?.trim();
  if (!text) return null;
  const [firstSentence = text] = text.split(SENTENCE_END);
  return truncateText(firstSentence, SUMMARY_MAX_CHARS);
}

/** `readerTeaser` of a whole stored document. */
export function documentTeaser(document: ContentDocument): string | null {
  return document.type === 'card'
    ? readerTeaser({ keyIdea: document.body.keyIdea, explanation: document.body.explanation })
    : readerTeaser({
        keyIdea: document.body.keyIdea,
        firstSectionBody: document.body.sections[0]?.body,
      });
}
