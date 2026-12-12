/**
 * What the reader opens (LF-46): a piece of library content, and the batch card it was
 * opened from, if any. Actions are recorded against that card (`open`, `done`); content
 * reached through a related or prerequisite link has no card of its own, so finishing it
 * records nothing.
 */
export interface ReaderTarget {
  readonly contentId: string;
  readonly from: { readonly itemId: string; readonly batchId: string } | null;
}
