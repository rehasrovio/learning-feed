import type { InteractionInput, LibraryItem } from '@learning-feed/shared';
import { withPendingActions } from '../library/pending-actions.js';

/** A saved item is worth revisiting once it has waited this long unread: three days (LF-21). */
export const REVISIT_AFTER_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * The Done screen's "worth revisiting" (LF-21): the longest-waiting unread saved item, if it
 * was saved more than `REVISIT_AFTER_MS` ago and nothing queued on the device has opened,
 * finished or removed it since. `null` shows nothing.
 */
export function revisitPick(
  longestUnread: LibraryItem | null,
  pending: readonly InteractionInput[],
  now: Date,
): LibraryItem | null {
  if (longestUnread === null) return null;
  const [still] = withPendingActions([longestUnread], pending, 'unread');
  if (still === undefined) return null;
  const waitedMs = now.getTime() - new Date(still.savedAt).getTime();
  return waitedMs > REVISIT_AFTER_MS ? still : null;
}
