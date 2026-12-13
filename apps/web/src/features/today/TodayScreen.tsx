import type { TodayResponse } from '@learning-feed/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, type ReactNode } from 'react';
import { useServices } from '../../app/services.js';
import { refreshTodayAfterSend, useTodayQuery } from '../../data/queries.js';
import { toLocalDate } from '../../platform/clock.js';
import { StatusPanel } from '../../ui/StatusPanel.js';
import type { ReaderTarget } from '../reader/reader-target.js';
import { TodayReader } from './TodayReader.js';
import './today.css';

interface TodayScreenProps {
  onReviewSaved: () => void;
  /** Opens a library card or lesson in the reader (LF-46). */
  onOpenContent: (target: ReaderTarget) => void;
}

/**
 * The Today tab: loading, error, the two "not ready" states, an empty batch, or the
 * reader. There is no refresh gesture and no "load more"; Retry appears only on error.
 */
export function TodayScreen({ onReviewSaved, onOpenContent }: TodayScreenProps) {
  const { clock, outbox, outboxSync } = useServices();
  const queryClient = useQueryClient();
  const query = useTodayQuery(toLocalDate(clock.now()));

  // Back from the Library or the reader, ask again once their actions have been sent, so a
  // save removed there no longer shows here (LF-71).
  useEffect(() => {
    refreshTodayAfterSend(queryClient, outbox, outboxSync);
  }, [outbox, outboxSync, queryClient]);

  if (query.data === undefined) {
    return (
      <TodayFrame>
        {query.isError ? (
          <StatusPanel
            tone="error"
            title="Couldn't load today's batch"
            actions={
              <button
                type="button"
                className="button button--primary"
                onClick={() => {
                  void query.refetch();
                }}
              >
                Try again
              </button>
            }
          >
            Check your connection. Once a batch has loaded it stays readable offline.
          </StatusPanel>
        ) : (
          <StatusPanel tone="loading" title="Loading today's batch…" />
        )}
      </TodayFrame>
    );
  }

  return (
    <TodayContent today={query.data} onReviewSaved={onReviewSaved} onOpenContent={onOpenContent} />
  );
}

function TodayContent({
  today,
  onReviewSaved,
  onOpenContent,
}: {
  today: TodayResponse;
  onReviewSaved: () => void;
  onOpenContent: (target: ReaderTarget) => void;
}) {
  if (today.status === 'not_ready') {
    return (
      <TodayFrame>
        {today.reason === 'no_sources' ? (
          <StatusPanel tone="empty" title="Nothing to build from yet">
            Your daily batch is made of cards and lessons on the subjects you follow. Pick some
            under Subjects.
          </StatusPanel>
        ) : (
          <StatusPanel tone="empty" title="Today's batch isn't ready yet">
            It is put together early each morning. Check back in a little while.
          </StatusPanel>
        )}
      </TodayFrame>
    );
  }
  if (today.cards.length === 0) {
    return (
      <TodayFrame>
        <StatusPanel tone="empty" title="Nothing new today">
          You have read everything new in your subjects. The next batch arrives tomorrow.
        </StatusPanel>
      </TodayFrame>
    );
  }
  return (
    <TodayReader
      key={today.batch.id}
      batch={{ id: today.batch.id, batchDate: today.batch.batchDate, cards: today.cards }}
      onReviewSaved={onReviewSaved}
      onOpenContent={onOpenContent}
    />
  );
}

function TodayFrame({ children }: { children: ReactNode }) {
  return (
    <div className="today">
      <header className="today-header">
        <h1 className="today-header__title">Today</h1>
      </header>
      {children}
    </div>
  );
}
