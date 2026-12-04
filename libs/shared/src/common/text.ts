/**
 * Cuts `text` to at most `maxLength` UTF-16 code units (what `string.length` and zod's
 * `.max()` count) without splitting a character: when the cut would leave half of a
 * surrogate pair (an emoji, many CJK extension characters), that half goes too, so the
 * result may be one unit shorter. Text already short enough comes back unchanged.
 */
export function truncateText(text: string, maxLength: number): string {
  if (text.length <= maxLength) return text;
  const cut = text.slice(0, maxLength);
  const last = cut.charCodeAt(cut.length - 1);
  return isHighSurrogate(last) ? cut.slice(0, -1) : cut;
}

const HIGH_SURROGATE_MIN = 0xd800;
const HIGH_SURROGATE_MAX = 0xdbff;

function isHighSurrogate(codeUnit: number): boolean {
  return codeUnit >= HIGH_SURROGATE_MIN && codeUnit <= HIGH_SURROGATE_MAX;
}
