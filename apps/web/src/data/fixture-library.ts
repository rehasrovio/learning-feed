import type {
  ContentDetail,
  InteractionInput,
  LibraryItem,
  LibraryResponse,
} from '@learning-feed/shared';
import { libraryResponseSchema, PAGE_LIMIT_DEFAULT } from '@learning-feed/shared';
import {
  contentDetailFixtures,
  libraryItemFixtureId,
  libraryItemFixtures,
} from '@learning-feed/shared/fixtures';
import type { InteractionSender } from '../features/actions/outbox.js';
import type { LibraryPageRequest } from './feed-source.js';

/**
 * The fixture build's Library (LF-20), in memory: the three saved fixture items, then
 * whatever the actions sent from this tab change, following the server's rules (LF-19).
 * Only library items are known, as on the server: Today's source cards never appear.
 */
export interface FixtureLibrary {
  readonly getLibrary: (query: LibraryPageRequest, signal: AbortSignal) => Promise<LibraryResponse>;
  readonly record: (actions: readonly InteractionInput[]) => void;
}

/** Library items the fixtures know, by item id, with the content each one is a copy of. */
const KNOWN_CONTENT = new Map<string, ContentDetail>([
  [libraryItemFixtureId, contentDetailFixtures.science.card],
  ...Object.values(libraryItemFixtures).map((item): [string, ContentDetail] => [
    item.itemId,
    detailOf(item),
  ]),
]);

function detailOf(item: LibraryItem): ContentDetail {
  const detail = Object.values(contentDetailFixtures)
    .flatMap(({ card, lesson }) => [card, lesson])
    .find((candidate) => candidate.id === item.content.id);
  if (detail === undefined) throw new Error(`No fixture content ${item.content.id}`);
  return detail;
}

function savedCopy(itemId: string, detail: ContentDetail, savedAt: string): LibraryItem {
  return {
    itemId,
    title: detail.title,
    learningObjective: detail.learningObjective,
    content: {
      id: detail.id,
      type: detail.type,
      subject: detail.subject,
      difficulty: detail.difficulty,
      readTimeMinutes: detail.readTimeMinutes,
    },
    savedAt,
    lastOpenedAt: null,
    state: 'unread',
  };
}

export function createFixtureLibrary(): FixtureLibrary {
  const saved = new Map<string, LibraryItem>(
    Object.values(libraryItemFixtures).map((item) => [item.itemId, item]),
  );
  // What happened to items that are not saved now, so a later save keeps their state.
  const history = new Map<string, Pick<LibraryItem, 'lastOpenedAt' | 'state'>>();

  function apply(action: InteractionInput): void {
    const current = saved.get(action.itemId);
    const detail = KNOWN_CONTENT.get(action.itemId);
    switch (action.type) {
      case 'save': {
        if (detail === undefined) return;
        const past = current ?? history.get(action.itemId);
        saved.set(action.itemId, {
          ...savedCopy(action.itemId, detail, action.occurredAt),
          ...(past === undefined ? {} : { lastOpenedAt: past.lastOpenedAt, state: past.state }),
        });
        return;
      }
      case 'skip':
      case 'unsave':
        if (current !== undefined) {
          history.set(action.itemId, current);
          saved.delete(action.itemId);
        }
        return;
      case 'open':
      case 'done': {
        const past = current ??
          history.get(action.itemId) ?? { lastOpenedAt: null, state: 'unread' };
        const next = {
          lastOpenedAt: action.type === 'open' ? action.occurredAt : past.lastOpenedAt,
          state: action.type === 'done' || past.state === 'done' ? 'done' : 'read',
        } as const;
        if (current === undefined) history.set(action.itemId, next);
        else saved.set(action.itemId, { ...current, ...next });
        return;
      }
      case 'more_like_this':
        return;
    }
  }

  return {
    getLibrary: ({ state, order = 'newest', cursor, limit = PAGE_LIMIT_DEFAULT }, signal) => {
      signal.throwIfAborted();
      const matching = [...saved.values()]
        .filter((item) => state === 'all' || item.state === state)
        .sort((a, b) =>
          order === 'newest'
            ? b.savedAt.localeCompare(a.savedAt)
            : a.savedAt.localeCompare(b.savedAt),
        );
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
      for (const action of actions) apply(action);
    },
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
