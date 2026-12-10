import { STUDIO_QUEUES, SUBJECTS, type StudioQueue, type SubjectSlug } from '@learning-feed/shared';
import { useState } from 'react';
import { StatusPanel } from '../../ui/StatusPanel.js';
import { useStudioQueue } from './studio-queries.js';

const QUEUE_LABELS: Record<StudioQueue, string> = {
  awaiting_review: 'Awaiting review',
  rejected: 'Rejected',
  regeneration_requested: 'Being rewritten',
  backlog: 'Backlog (no draft yet)',
  published: 'Published',
  archived: 'Archived',
};

interface QueueViewProps {
  onOpen: (itemId: string) => void;
}

/** The review queue, filtered by state and subject, oldest first. */
export function QueueView({ onOpen }: QueueViewProps) {
  const [queue, setQueue] = useState<StudioQueue>('awaiting_review');
  const [subject, setSubject] = useState<SubjectSlug | undefined>(undefined);
  const items = useStudioQueue(queue, subject);

  return (
    <section className="studio-card" aria-labelledby="studio-queue-title">
      <h2 className="studio-card__title" id="studio-queue-title">
        Queue
      </h2>
      <div className="studio-add__row">
        <label className="studio-field">
          <span className="studio-field__label">Show</span>
          <select
            className="studio-field__input"
            value={queue}
            onChange={(event) => {
              const chosen = STUDIO_QUEUES.find((option) => option === event.target.value);
              if (chosen !== undefined) setQueue(chosen);
            }}
          >
            {STUDIO_QUEUES.map((option) => (
              <option key={option} value={option}>
                {QUEUE_LABELS[option]}
              </option>
            ))}
          </select>
        </label>
        <label className="studio-field">
          <span className="studio-field__label">Subject</span>
          <select
            className="studio-field__input"
            value={subject ?? ''}
            onChange={(event) => {
              setSubject(SUBJECTS.find((option) => option.slug === event.target.value)?.slug);
            }}
          >
            <option value="">All subjects</option>
            {SUBJECTS.map((option) => (
              <option key={option.slug} value={option.slug}>
                {option.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <QueueItems items={items} onOpen={onOpen} queueLabel={QUEUE_LABELS[queue]} />
    </section>
  );
}

function QueueItems({
  items,
  onOpen,
  queueLabel,
}: {
  items: ReturnType<typeof useStudioQueue>;
  onOpen: (itemId: string) => void;
  queueLabel: string;
}) {
  const { data } = items;
  if (data === undefined) {
    if (!items.isError) return <StatusPanel tone="loading" title="Loading the queue…" />;
    return (
      <StatusPanel
        tone="error"
        title="Couldn't load the queue"
        actions={
          <button
            className="button"
            type="button"
            onClick={() => {
              void items.refetch();
            }}
          >
            Try again
          </button>
        }
      />
    );
  }
  const list = data.pages.flatMap((page) => page.items);
  if (list.length === 0) {
    return <StatusPanel tone="empty" title={`Nothing in "${queueLabel}"`} />;
  }
  return (
    <>
      <ul className="studio-queue" aria-label={queueLabel}>
        {list.map((item) => (
          <li key={item.itemId} className="studio-queue__item">
            <button
              className="studio-queue__open"
              type="button"
              onClick={() => {
                onOpen(item.itemId);
              }}
            >
              <span className="studio-queue__title">{item.title ?? item.concept}</span>
              <span className="studio-queue__meta">
                {item.type === 'card' ? 'Card' : 'Lesson'} · {item.subject} · {item.difficulty}
                {item.checkOutcome === 'blocked' ? ' · Checks failing' : ''}
                {item.needsAttention ? ' · Needs attention' : ''}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {items.hasNextPage ? (
        <button
          className="button"
          type="button"
          disabled={items.isFetchingNextPage}
          onClick={() => {
            void items.fetchNextPage();
          }}
        >
          {items.isFetchingNextPage ? 'Loading…' : 'Show more'}
        </button>
      ) : null}
    </>
  );
}
