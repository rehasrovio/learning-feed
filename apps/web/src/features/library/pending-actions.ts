import type { InteractionInput, LibraryItem } from '@learning-feed/shared';
import type { LibraryFilter } from '../../data/feed-source.js';

export type { LibraryFilter };

/**
 * The Library as the user will see it once the actions still on the device have been sent
 * (LF-20, LF-58): the server's answer, with each queued action applied in order, then
 * filtered again by the server's rules (see the API's `library-store.ts`). Actions are sent
 * in the background, so without this an opened card would stay under Unread until the
 * next refresh.
 *
 * `elsewhere` are items the device has from other filters' pages: an item a queued action
 * moves into this filter (finished from Unread, say) is taken from there, so it shows at
 * once. Only items with a queued action are taken, so an old copy never shows otherwise.
 * Items moved in come first, latest action first; the rest keep the server's order. A
 * queued action on an item the device has no copy of cannot be shown until the refresh.
 */
export function withPendingActions(
  items: readonly LibraryItem[],
  pending: readonly InteractionInput[],
  filter: LibraryFilter,
  elsewhere: readonly LibraryItem[] = [],
): LibraryItem[] {
  const fromServer = new Set(items.map((item) => item.itemId));
  const touched = new Set(pending.map((action) => action.itemId));
  const movedIn = new Map<string, LibraryItem>();
  for (const item of elsewhere) {
    if (touched.has(item.itemId) && !fromServer.has(item.itemId)) movedIn.set(item.itemId, item);
  }

  const kept = items
    .map((item) => applyPending(item, pending))
    .filter((shown) => belongs(shown, filter, true))
    .map((shown) => shown.item);
  const added = [...movedIn.values()]
    .map((item) => applyPending(item, pending))
    .filter((shown) => belongs(shown, filter, false))
    .sort((a, b) => b.lastActionAt.localeCompare(a.lastActionAt))
    .map((shown) => shown.item);
  return [...added, ...kept];
}

/** An item after the queued actions on it, and what the filters need to know. */
export interface Pending {
  readonly item: LibraryItem;
  /** Its latest decision on the device is a skip, which keeps it out of Unread. */
  readonly skipped: boolean;
  /** When the latest queued action on it happened; empty when there is none. */
  readonly lastActionAt: string;
}

/** Applies the queued actions on `item`, in order. */
export function applyPending(item: LibraryItem, pending: readonly InteractionInput[]): Pending {
  return pending
    .filter((action) => action.itemId === item.itemId)
    .reduce<Pending>(applyAction, { item, skipped: false, lastActionAt: '' });
}

function applyAction({ item, skipped }: Pending, action: InteractionInput): Pending {
  const at = action.occurredAt;
  switch (action.type) {
    case 'save':
      return { item: { ...item, saved: true, savedAt: at }, skipped: false, lastActionAt: at };
    case 'unsave':
      return { item: { ...item, saved: false, savedAt: null }, skipped, lastActionAt: at };
    case 'skip':
      return { item: { ...item, saved: false, savedAt: null }, skipped: true, lastActionAt: at };
    case 'open':
      return {
        item: { ...item, lastOpenedAt: at, state: item.state === 'done' ? 'done' : 'read' },
        skipped,
        lastActionAt: at,
      };
    case 'done':
      return { item: { ...item, state: 'done' }, skipped, lastActionAt: at };
    case 'more_like_this':
      return { item, skipped, lastActionAt: at };
  }
}

/**
 * Whether an item belongs under `filter`. Unread is not finished, not saved and not
 * skipped, opened or not (LF-68). Only an item the server listed as unread can stay
 * there: the device cannot tell which cards came in an earlier batch.
 */
function belongs({ item, skipped }: Pending, filter: LibraryFilter, listed: boolean): boolean {
  const unread = item.state !== 'done' && !item.saved && !skipped && listed;
  switch (filter) {
    case 'unread':
      return unread;
    case 'read':
      return item.state === 'read';
    case 'done':
      return item.state === 'done';
    case 'saved':
      return item.saved;
    case 'all':
      return unread || item.saved || item.state !== 'unread';
  }
}
