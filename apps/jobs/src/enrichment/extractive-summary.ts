import { SUMMARY_MAX_CHARS, TAGS_MAX, tagSchema, type Tag } from '@learning-feed/shared';

/**
 * How long an extractive summary aims to be: about two lines on a phone card, the same
 * length the model is asked for.
 */
export const EXTRACTIVE_SUMMARY_TARGET_CHARS = 280;
/** Sentences kept at most; the card summary is two lines. */
export const EXTRACTIVE_SUMMARY_MAX_SENTENCES = 2;

const ELLIPSIS = '…';

/** Splits prose into sentences at `.`, `!` or `?` followed by whitespace. */
function sentencesOf(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/u)
    .map((sentence) => sentence.trim())
    .filter((sentence) => sentence !== '');
}

/** Cuts `text` to at most `maxChars`, at a word boundary when there is one, with "…". */
function cutAtWord(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const room = text.slice(0, maxChars - ELLIPSIS.length);
  const lastSpace = room.lastIndexOf(' ');
  return `${(lastSpace > 0 ? room.slice(0, lastSpace) : room).trimEnd()}${ELLIPSIS}`;
}

/**
 * The fallback summary when the model cannot be used: the first sentence or two of the
 * feed's own text, kept near `EXTRACTIVE_SUMMARY_TARGET_CHARS`. The first sentence is
 * always kept (cut at a word if it is very long); a second only if it fits. With no text
 * at all the title stands in, so every item still gets a summary. Pure.
 */
export function extractiveSummary(input: { title: string; text: string | null }): string {
  const sentences = sentencesOf(input.text ?? '');
  const [first, ...rest] = sentences;
  if (first === undefined) return cutAtWord(input.title.trim(), SUMMARY_MAX_CHARS);

  let summary = first;
  for (const sentence of rest.slice(0, EXTRACTIVE_SUMMARY_MAX_SENTENCES - 1)) {
    const longer = `${summary} ${sentence}`;
    if (longer.length > EXTRACTIVE_SUMMARY_TARGET_CHARS) break;
    summary = longer;
  }
  return cutAtWord(summary, Math.min(SUMMARY_MAX_CHARS, EXTRACTIVE_SUMMARY_TARGET_CHARS * 2));
}

/**
 * Fallback tags: the feed's own categories that make valid tags (see `tagSchema`),
 * normalised, without repeats, at most `TAGS_MAX`. Categories that are not valid tags
 * (too long, punctuation) are left out: they are the feed's labels, not a model answer,
 * so there is nothing to quarantine. Pure.
 */
export function extractiveTags(categories: readonly string[]): Tag[] {
  const tags: Tag[] = [];
  for (const category of categories) {
    const parsed = tagSchema.safeParse(category);
    if (parsed.success && !tags.includes(parsed.data)) tags.push(parsed.data);
    if (tags.length === TAGS_MAX) break;
  }
  return tags;
}
