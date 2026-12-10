/** A run of source text, marked with the claim it quotes (0-based) or `null`. */
export interface TextSegment {
  readonly text: string;
  readonly claim: number | null;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Splits `text` so each claim's quote can be highlighted where it appears. Matching
 * ignores case and treats any run of whitespace as one space, like the server's quote
 * check, so a quote the check found is also highlighted. A quote that is not found is
 * simply not marked; where two quotes overlap, the first one found keeps the overlap.
 */
export function highlightQuotes(text: string, quotes: readonly string[]): TextSegment[] {
  const ranges: { start: number; end: number; claim: number }[] = [];
  quotes.forEach((quote, claim) => {
    const words = quote
      .trim()
      .split(/\s+/)
      .filter((word) => word !== '');
    if (words.length === 0) return;
    const match = new RegExp(words.map(escapeRegExp).join('\\s+'), 'i').exec(text);
    if (match === null) return;
    ranges.push({ start: match.index, end: match.index + match[0].length, claim });
  });
  ranges.sort((a, b) => a.start - b.start);

  const segments: TextSegment[] = [];
  let position = 0;
  for (const range of ranges) {
    if (range.start < position) continue;
    if (range.start > position)
      segments.push({ text: text.slice(position, range.start), claim: null });
    segments.push({ text: text.slice(range.start, range.end), claim: range.claim });
    position = range.end;
  }
  if (position < text.length) segments.push({ text: text.slice(position), claim: null });
  return segments;
}
