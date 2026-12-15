import type {
  ContentDetail,
  InteractionInput,
  LibraryItem,
  LibraryResponse,
} from '@learning-feed/shared';
import { documentTeaser, libraryResponseSchema, PAGE_LIMIT_DEFAULT } from '@learning-feed/shared';
import {
  contentDetailFixtures,
  fixtureId,
  libraryItemFixtureId,
  libraryItemFixtures,
} from '@learning-feed/shared/fixtures';
import type { InteractionSender } from '../features/actions/outbox.js';
import type { LibraryPageRequest } from './feed-source.js';

/**
 * The fixture build's Library (LF-20, LF-58, LF-68), in memory, following the server's
 * rules (the API's `library-store.ts`): the three saved fixture items, the library card of
 * the fixture day's batch (on Today, so never Unread), a card from an earlier batch nobody
 * got to (Unread until finished or saved), then whatever the actions sent from
 * this tab change. Only library items are known, as on the server: Today's source cards
 * never appear.
 */
export interface FixtureLibrary {
  readonly getLibrary: (query: LibraryPageRequest, signal: AbortSignal) => Promise<LibraryResponse>;
  readonly record: (actions: readonly InteractionInput[]) => void;
  /** Every action sent so far, in order, so the fixture Today can follow them too (LF-71). */
  readonly recorded: () => readonly InteractionInput[];
}

/** A card served in an earlier batch and never acted on: the one card Unread lists. */
export const earlierLibraryItemFixtureId = fixtureId('item', 64);

/** The library cards of earlier batches, in batch order: the only ones Unread can list. */
const EARLIER_BATCHES = [earlierLibraryItemFixtureId];

function freshCopy(itemId: string, detail: ContentDetail): LibraryItem {
  return {
    itemId,
    title: detail.title,
    learningObjective: detail.learningObjective,
    teaser: documentTeaser(detail.document),
    content: {
      id: detail.id,
      type: detail.type,
      subject: detail.subject,
      difficulty: detail.difficulty,
      readTimeMinutes: detail.readTimeMinutes,
    },
    saved: false,
    savedAt: null,
    lastOpenedAt: null,
    state: 'unread',
  };
}

/** An item and what the filters need beyond it. */
interface Entry {
  readonly item: LibraryItem;
  readonly doneAt: string | null;
}

/** What each filter sorts by, as the server's rank: a later value is newer. */
function rankOf({ item, doneAt }: Entry, state: LibraryPageRequest['state']): string {
  const unreadRank = String(EARLIER_BATCHES.length - EARLIER_BATCHES.indexOf(item.itemId));
  switch (state) {
    case 'unread':
      return unreadRank;
    case 'read':
      return item.lastOpenedAt ?? '';
    case 'done':
      return doneAt ?? '';
    case 'saved':
      return item.savedAt ?? '';
    case 'all':
      return [item.savedAt, item.lastOpenedAt, doneAt].reduce<string>(
        (latest, at) => (at !== null && at > latest ? at : latest),
        '',
      );
  }
}

function inFilter({ item }: Entry, state: LibraryPageRequest['state']): boolean {
  const unread = item.state !== 'done' && !item.saved && EARLIER_BATCHES.includes(item.itemId);
  switch (state) {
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

export function createFixtureLibrary(): FixtureLibrary {
  const entries = new Map<string, Entry>();
  const sent: InteractionInput[] = [];
  for (const item of Object.values(libraryItemFixtures)) {
    entries.set(item.itemId, {
      item,
      doneAt: item.state === 'done' ? item.lastOpenedAt : null,
    });
  }
  entries.set(libraryItemFixtureId, {
    item: freshCopy(libraryItemFixtureId, contentDetailFixtures.science.card),
    doneAt: null,
  });
  entries.set(earlierLibraryItemFixtureId, {
    item: freshCopy(earlierLibraryItemFixtureId, contentDetailFixtures.psychology.card),
    doneAt: null,
  });

  function apply(action: InteractionInput): void {
    const entry = entries.get(action.itemId);
    if (entry === undefined) return;
    const { item } = entry;
    const at = action.occurredAt;
    switch (action.type) {
      case 'save':
        entries.set(action.itemId, {
          ...entry,
          item: { ...item, saved: true, savedAt: at },
        });
        return;
      case 'unsave':
        entries.set(action.itemId, { ...entry, item: { ...item, saved: false, savedAt: null } });
        return;
      case 'skip':
        entries.set(action.itemId, {
          ...entry,
          item: { ...item, saved: false, savedAt: null },
        });
        return;
      case 'open':
        entries.set(action.itemId, {
          ...entry,
          item: { ...item, lastOpenedAt: at, state: item.state === 'done' ? 'done' : 'read' },
        });
        return;
      case 'done':
        entries.set(action.itemId, { ...entry, item: { ...item, state: 'done' }, doneAt: at });
        return;
      case 'more_like_this':
        return;
    }
  }

  return {
    getLibrary: ({ state, order = 'newest', cursor, limit = PAGE_LIMIT_DEFAULT }, signal) => {
      signal.throwIfAborted();
      const matching = [...entries.values()]
        .filter((entry) => inFilter(entry, state))
        .sort((a, b) => {
          const byRank = rankOf(b, state).localeCompare(rankOf(a, state));
          return order === 'newest' ? byRank : -byRank;
        })
        .map((entry) => entry.item);
      // The fixture cursor is the next index; the server's is opaque, and so is this to callers.
      const start = cursor === undefined ? 0 : Number(cursor);
      const end = start + limit;
      return Promise.resolve(
        libraryResponseSchema.parse({
          items: matching.slice(start, end),
          nextCursor: end < matching.length ? String(end) : null,
        }),
      );
    },
    record: (actions) => {
      for (const action of actions) {
        sent.push(action);
        apply(action);
      }
    },
    recorded: () => sent,
  };
}

/** A sender that also tells the fixture Library what was sent, as the server would know. */
export function recordingInto(
  library: FixtureLibrary,
  sender: InteractionSender,
): InteractionSender {
  return {
    send: async (request, signal) => {
      const response = await sender.send(request, signal);
      library.record(request.interactions);
      return response;
    },
  };
}
