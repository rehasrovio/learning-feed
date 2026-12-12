import type { InteractionInput, LibraryItem } from '@learning-feed/shared';
import type { LibraryFilter } from '../../data/feed-source.js';

export type { LibraryFilter };

/**
 * The Library as the user will see it once the actions still on the device have been sent
 * (LF-20): the server's answer, with each queued `open`, `done`, `unsave` or `skip` applied
 * in order, then filtered again. Actions are sent in the background, so without this a
 * removed item would come back until the next refresh.
 *
 * `elsewhere` are items the device has from other filters' pages: an item a queued action
 * moves into this filter (finished from Unread, say) is taken from there, so it shows at
 * once. Only items with a queued action are taken, so an old copy never shows otherwise.
 * The result is ordered as the server orders it, the most recently saved first. A queued
 * `save` of an item the device has no copy of cannot be shown until the next refresh.
 */
export function withPendingActions(
  items: readonly LibraryItem[],
  pending: readonly InteractionInput[],
  filter: LibraryFilter,
  elsewhere: readonly LibraryItem[] = [],
): LibraryItem[] {
  const listed = new Set(items.map((item) => item.itemId));
  const touched = new Set(pending.map((action) => action.itemId));
  const candidates = [...items];
  for (const item of elsewhere) {
    if (touched.has(item.itemId) && !listed.has(item.itemId)) {
      listed.add(item.itemId);
      candidates.push(item);
    }
  }

  const shown: LibraryItem[] = [];
  for (const item of candidates) {
    const updated = pending
      .filter((action) => action.itemId === item.itemId)
      .reduce<Shown>(applyAction, { item, removed: false });
    if (!updated.removed && (filter === 'all' || updated.item.state === filter)) {
      shown.push(updated.item);
    }
  }
  return shown.sort(
    (a, b) => b.savedAt.localeCompare(a.savedAt) || b.itemId.localeCompare(a.itemId),
  );
}

/** An item and whether the queued actions so far took it out of the Library. */
interface Shown {
  readonly item: LibraryItem;
  readonly removed: boolean;
}

function applyAction({ item, removed }: Shown, action: InteractionInput): Shown {
  switch (action.type) {
    case 'unsave':
    case 'skip':
      return { item, removed: true };
    case 'save':
      // Saved again after a removal: back in the Library as of the new save.
      return removed
        ? { item: { ...item, savedAt: action.occurredAt }, removed: false }
        : { item, removed };
    case 'open':
      return {
        item: {
          ...item,
          lastOpenedAt: action.occurredAt,
          state: item.state === 'done' ? 'done' : 'read',
        },
        removed,
      };
    case 'done':
      return { item: { ...item, state: 'done' }, removed };
    case 'more_like_this':
      return { item, removed };
  }
}
