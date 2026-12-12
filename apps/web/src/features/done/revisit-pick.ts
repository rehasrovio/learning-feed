import type { InteractionInput, LibraryItem } from '@learning-feed/shared';
import { applyPending } from '../library/pending-actions.js';

/** A saved item is worth revisiting once it has waited this long unread: three days (LF-21). */
export const REVISIT_AFTER_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * The Done screen's "worth revisiting" (LF-21): among the oldest saves, the first still
 * saved and never opened once the actions queued on the device are applied, if it was
 * saved more than `REVISIT_AFTER_MS` ago. `null` shows nothing.
 */
export function revisitPick(
  oldestSaved: readonly LibraryItem[],
  pending: readonly InteractionInput[],
  now: Date,
): LibraryItem | null {
  for (const candidate of oldestSaved) {
    const { item } = applyPending(candidate, pending);
    if (!item.saved || item.savedAt === null || item.state !== 'unread') continue;
    const waitedMs = now.getTime() - new Date(item.savedAt).getTime();
    return waitedMs > REVISIT_AFTER_MS ? item : null;
  }
  return null;
}
