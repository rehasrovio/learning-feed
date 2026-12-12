import type { LibraryItem, LibraryResponse } from '@learning-feed/shared';
import { useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { useEffect, useId, useState } from 'react';
import { useServices } from '../../app/services.js';
import { queryKeys, useLibraryQuery } from '../../data/queries.js';
import { formatReadTime, formatSubject } from '../../platform/format.js';
import { StatusPanel } from '../../ui/StatusPanel.js';
import type { ReaderTarget } from '../reader/reader-target.js';
import { loadLibraryFilter, saveLibraryFilter, type LibraryTab } from './library-filter-store.js';
import { withPendingActions } from './pending-actions.js';
import './library.css';

const FILTERS: readonly { readonly value: LibraryTab; readonly label: string }[] = [
  { value: 'unread', label: 'Unread' },
  { value: 'read', label: 'Read' },
  { value: 'saved', label: 'Saved' },
  { value: 'done', label: 'Done' },
];

const EMPTY_MESSAGE: Record<LibraryTab, string> = {
  unread: "Nothing unread. Today's cards you haven't opened show here until the next batch.",
  read: "Nothing here yet. Cards you open and don't finish show here.",
  saved: 'Nothing saved yet. Save a card from Today to keep it here.',
  done: 'Nothing done yet. Finish a card or lesson to see it here.',
};

const shortDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long' });

/** The line under an item: when it was saved, else opened, else that it is today's. */
function whenLine(item: LibraryItem): string {
  if (item.savedAt !== null) return `Saved ${shortDate.format(new Date(item.savedAt))}`;
  if (item.lastOpenedAt !== null) return `Opened ${shortDate.format(new Date(item.lastOpenedAt))}`;
  return "In today's set";
}

interface LibraryScreenProps {
  /** Opens a saved card or lesson in the reader. */
  readonly onOpenContent: (target: ReaderTarget) => void;
}

/**
 * The Library (LF-20, LF-58): where every card stands. Unread is today's batch not opened
 * yet (it follows the batch), Read is opened but not finished, Saved is what the user
 * kept, whatever its stage, and Done is finished. The list is finite: older items load
 * only on "Show older". Opening an item records an `open` outside any batch and reads it
 * in the reader, where it can be finished or, if saved, removed. Actions wait on the
 * device until sent, and the list shows them at once.
 */
export function LibraryScreen({ onOpenContent }: LibraryScreenProps) {
  const { store, outbox, outboxSync } = useServices();
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState(() => loadLibraryFilter(store));
  const query = useLibraryQuery(filter);
  const ids = useId();

  // Back from the reader, refresh once the actions taken there have been sent.
  useEffect(() => {
    void outboxSync
      .idle()
      .then(() => queryClient.invalidateQueries({ queryKey: queryKeys.library }));
  }, [outboxSync, queryClient]);

  function choose(next: LibraryTab) {
    saveLibraryFilter(store, next);
    setFilter(next);
  }

  function open(item: LibraryItem) {
    outbox.enqueue({ itemId: item.itemId, batchId: null, type: 'open' });
    onOpenContent({
      contentId: item.content.id,
      from: { itemId: item.itemId, batchId: null, saved: item.saved },
    });
  }

  // Every Library page on the device, from any filter, for items a queued action moves.
  const elsewhere = queryClient
    .getQueriesData<InfiniteData<LibraryResponse>>({ queryKey: queryKeys.library })
    .flatMap(([, data]) => data?.pages.flatMap((page) => page.items) ?? []);
  const items =
    query.data === undefined
      ? []
      : withPendingActions(
          query.data.pages.flatMap((page) => page.items),
          outbox.pending(),
          filter,
          elsewhere,
        );

  return (
    <section className="library" aria-labelledby={`${ids}-title`}>
      <header className="library__header">
        <h1 className="screen-title" id={`${ids}-title`}>
          Library
        </h1>
        <fieldset className="segmented">
          <legend className="visually-hidden">Show</legend>
          {FILTERS.map(({ value, label }) => (
            <label key={value} className="segmented__option">
              <input
                type="radio"
                name={`${ids}-filter`}
                value={value}
                checked={filter === value}
                onChange={() => {
                  choose(value);
                }}
              />
              {label}
            </label>
          ))}
        </fieldset>
      </header>

      {query.isPending ? <StatusPanel tone="loading" title="Loading your Library…" /> : null}
      {query.isError && query.data === undefined ? (
        <StatusPanel
          tone="error"
          title="Couldn't load your Library"
          actions={
            <button
              type="button"
              className="button"
              onClick={() => {
                void query.refetch();
              }}
            >
              Try again
            </button>
          }
        >
          Check your connection and try again.
        </StatusPanel>
      ) : null}
      {query.isSuccess && items.length === 0 ? (
        <StatusPanel tone="empty" title="Nothing here">
          {EMPTY_MESSAGE[filter]}
        </StatusPanel>
      ) : null}

      {items.length === 0 ? null : (
        <ul className="library__list" aria-label="Library items">
          {items.map((item) => (
            <li key={item.itemId}>
              <button
                type="button"
                className="library__item"
                onClick={() => {
                  open(item);
                }}
              >
                <span className="library__item-meta">
                  {formatSubject(item.content.subject)} ·{' '}
                  {item.content.type === 'lesson' ? 'Lesson' : 'Card'} ·{' '}
                  {formatReadTime(item.content.readTimeMinutes)}
                </span>
                <span className="library__item-title">{item.title}</span>
                <span className="library__item-objective">{item.learningObjective}</span>
                <span className="library__item-meta">{whenLine(item)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {query.hasNextPage ? (
        <button
          type="button"
          className="button"
          disabled={query.isFetchingNextPage}
          onClick={() => {
            void query.fetchNextPage();
          }}
        >
          {query.isFetchingNextPage ? 'Loading…' : 'Show older'}
        </button>
      ) : null}
    </section>
  );
}
