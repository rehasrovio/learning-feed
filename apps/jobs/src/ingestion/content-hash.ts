import { createHash } from 'node:crypto';

/**
 * Text normalised for comparison: Unicode compatibility forms folded (NFKC), lower-cased,
 * runs of whitespace collapsed to one space, and trimmed.
 */
function normalise(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

/**
 * Fingerprint of what an item says, used to store the same content once even when it
 * arrives under different URLs (a post syndicated to two feeds). SHA-256, hex, of the
 * normalised title and the normalised text (description or summary) when there is one.
 *
 * Two different items with the same title and no text share a hash; the second is then
 * treated as a duplicate. Accepted: the title alone rarely repeats within one person's
 * sources, and storing the same story twice is the more common failure.
 */
export function contentHash(title: string, text: string | null): string {
  return createHash('sha256')
    .update(`${normalise(title)}\n${normalise(text ?? '')}`)
    .digest('hex');
}
