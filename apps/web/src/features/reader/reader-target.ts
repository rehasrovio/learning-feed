/**
 * What the reader opens (LF-46): a piece of library content, and the user's item it was
 * opened from, if any: a batch card (with its `batchId`) or a saved item in the Library
 * (`batchId` null, LF-20). Actions are recorded against that item (`open`, `done`, and
 * `unsave` from the Library); content reached through a related or prerequisite link has
 * no item of its own, so finishing it records nothing.
 */
export interface ReaderTarget {
  readonly contentId: string;
  readonly from: {
    readonly itemId: string;
    readonly batchId: string | null;
    /** Opened from the Library, so the reader offers "Remove from Library". */
    readonly saved?: boolean;
  } | null;
}
