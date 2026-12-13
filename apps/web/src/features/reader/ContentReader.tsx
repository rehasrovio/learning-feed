import type { ContentDetail, ContentSummary } from '@learning-feed/shared';
import { useEffect, useRef, useState } from 'react';
import { useServices } from '../../app/services.js';
import { useContentQuery } from '../../data/queries.js';
import { RejectedRequestError } from '../../data/request-errors.js';
import { formatReadTime, formatSubject } from '../../platform/format.js';
import { StatusPanel } from '../../ui/StatusPanel.js';
import { recordDone } from '../today/today-progress.js';
import { CardBodyView } from './CardBodyView.js';
import { LessonBodyView } from './LessonBodyView.js';
import type { ReaderTarget } from './reader-target.js';
import './reader.css';

interface ContentReaderProps {
  readonly target: ReaderTarget;
  /** Leaves the reader without finishing, back to where it was opened. */
  readonly onClose: () => void;
}

/**
 * Reads library content in the app (LF-46): a card, or a lesson section by section. Related
 * and prerequisite links open within the reader, and Back walks back through them. Finishing
 * the content the reader was opened with records `done` on its batch card.
 */
export default function ContentReader({ target, onClose }: ContentReaderProps) {
  const [trail, setTrail] = useState<readonly string[]>([target.contentId]);
  const contentId = trail.at(-1) ?? target.contentId;

  function back() {
    if (trail.length > 1) setTrail(trail.slice(0, -1));
    else onClose();
  }

  return (
    <div className="reader">
      <nav className="reader__nav" aria-label="Reader">
        <button type="button" className="button" onClick={back}>
          {trail.length > 1 ? 'Back' : 'Close'}
        </button>
      </nav>
      <ContentView
        key={contentId}
        contentId={contentId}
        from={contentId === target.contentId ? target.from : null}
        onOpen={(id) => {
          setTrail([...trail, id]);
        }}
        onFinished={onClose}
      />
    </div>
  );
}

interface ContentViewProps {
  readonly contentId: string;
  readonly from: ReaderTarget['from'];
  readonly onOpen: (contentId: string) => void;
  readonly onFinished: () => void;
}

function ContentView({ contentId, from, onOpen, onFinished }: ContentViewProps) {
  const query = useContentQuery(contentId);
  if (query.data !== undefined) {
    return (
      <LoadedContent detail={query.data} from={from} onOpen={onOpen} onFinished={onFinished} />
    );
  }
  if (!query.isError) return <StatusPanel tone="loading" title="Opening…" />;
  const notFound = query.error instanceof RejectedRequestError && query.error.type === 'not_found';
  return (
    <StatusPanel
      tone="error"
      title={notFound ? 'This is no longer in the library' : "Couldn't open this"}
      actions={
        notFound ? null : (
          <button
            type="button"
            className="button"
            onClick={() => {
              void query.refetch();
            }}
          >
            Try again
          </button>
        )
      }
    >
      {notFound
        ? 'It was withdrawn after your batch was made.'
        : 'Check your connection and try again. Anything you opened before reads offline.'}
    </StatusPanel>
  );
}

interface LoadedContentProps {
  readonly detail: ContentDetail;
  readonly from: ReaderTarget['from'];
  readonly onOpen: (contentId: string) => void;
  readonly onFinished: () => void;
}

function LoadedContent({ detail, from, onOpen, onFinished }: LoadedContentProps) {
  const { outbox, store } = useServices();
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = `reader-title-${detail.id}`;

  // Each new piece of content starts at its title, for keyboard and screen-reader users.
  useEffect(() => {
    heading.current?.focus();
  }, [detail.id]);

  function finish() {
    if (from !== null) {
      outbox.enqueue({ itemId: from.itemId, batchId: from.batchId, type: 'done' });
      // Today's card shows Done at once (LF-70).
      if (from.batchId !== null) recordDone(store, from.batchId, from.itemId);
    }
    onFinished();
  }

  function remove() {
    if (from === null) return;
    outbox.enqueue({ itemId: from.itemId, batchId: null, type: 'unsave' });
    onFinished();
  }

  const { document } = detail;
  return (
    <article className="reader__article" aria-labelledby={titleId}>
      <header className="reader__header">
        <p className="reader__meta">
          {formatSubject(detail.subject)} · {document.type === 'lesson' ? 'Lesson' : 'Card'} ·{' '}
          {formatReadTime(detail.readTimeMinutes)}
        </p>
        <h1 className="reader__title" id={titleId} tabIndex={-1} ref={heading}>
          {document.title}
        </h1>
      </header>

      {detail.prerequisites.length === 0 ? null : (
        <ContentLinks title="Read first" items={detail.prerequisites} onOpen={onOpen} />
      )}

      {document.type === 'card' ? (
        <>
          <CardBodyView body={document.body} />
          <button type="button" className="button button--primary" onClick={finish}>
            Done
          </button>
        </>
      ) : (
        <LessonBodyView body={document.body} onFinish={finish} />
      )}

      {from?.saved === true ? (
        <button type="button" className="button" onClick={remove}>
          Remove from Library
        </button>
      ) : null}

      {detail.related.length === 0 ? null : (
        <ContentLinks title="Go deeper" items={detail.related} onOpen={onOpen} />
      )}

      <section className="reader__sources" aria-labelledby={`${titleId}-sources`}>
        <h2 className="reader__subheading" id={`${titleId}-sources`}>
          Sources
        </h2>
        <ul>
          {detail.sources.map((source) => (
            <li key={source.id}>
              <a href={source.url} target="_blank" rel="noopener noreferrer">
                {source.title}
              </a>
              {source.publisher === null ? null : (
                <span className="reader__publisher"> · {source.publisher}</span>
              )}
            </li>
          ))}
        </ul>
      </section>
    </article>
  );
}

function ContentLinks({
  title,
  items,
  onOpen,
}: {
  readonly title: string;
  readonly items: readonly ContentSummary[];
  readonly onOpen: (contentId: string) => void;
}) {
  return (
    <section className="reader__links" aria-label={title}>
      <h2 className="reader__subheading">{title}</h2>
      <ul>
        {items.map((item) => (
          <li key={item.id}>
            <button
              type="button"
              className="reader__link"
              onClick={() => {
                onOpen(item.id);
              }}
            >
              <span className="reader__link-title">{item.title}</span>
              <span className="reader__link-meta">
                {item.type === 'lesson' ? 'Lesson' : 'Card'} ·{' '}
                {formatReadTime(item.readTimeMinutes)}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
