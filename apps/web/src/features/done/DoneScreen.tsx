import { useEffect, useRef, useState } from 'react';
import { useServices } from '../../app/services.js';
import { useOldestSavedQuery } from '../../data/queries.js';
import { formatReadTime, formatSubject } from '../../platform/format.js';
import type { ReaderTarget } from '../reader/reader-target.js';
import type { BatchSummary } from '../today/today-progress.js';
import { revisitPick } from './revisit-pick.js';
import { loadReflection, REFLECTION_MAX_CHARS, saveReflection } from './reflection-store.js';
import './done.css';

interface DoneScreenProps {
  batchId: string;
  summary: BatchSummary;
  /** Back to the first of today's cards, which stay readable all day (LF-68). */
  onBackToCards: () => void;
  onReviewSaved: () => void;
  onClose: () => void;
  /** Opens the "worth revisiting" item in the reader (LF-21). */
  onOpenContent: (target: ReaderTarget) => void;
}

/**
 * The end of the day's batch: counts, what was saved today, at most one older saved item
 * worth revisiting (LF-21), one optional reflection, and the exits. Nothing here leads to
 * more of today's feed.
 */
export function DoneScreen({
  batchId,
  summary,
  onBackToCards,
  onReviewSaved,
  onClose,
  onOpenContent,
}: DoneScreenProps) {
  const { store, outbox, clock } = useServices();
  const oldestSaved = useOldestSavedQuery();
  const pick = revisitPick(oldestSaved.data ?? [], outbox.pending(), clock.now());
  const [reflection, setReflection] = useState(() => loadReflection(store, batchId));
  const heading = useRef<HTMLHeadingElement>(null);

  // Arriving here moves focus to the heading so screen readers announce the end.
  useEffect(() => {
    heading.current?.focus();
  }, []);

  return (
    <section className="done" aria-labelledby="done-title">
      <div className="done__intro">
        <h1 className="done__title" id="done-title" tabIndex={-1} ref={heading}>
          You&apos;re done for today.
        </h1>
        <p className="done__next">
          Today&apos;s cards stay here until the next batch arrives tomorrow.
        </p>
      </div>

      <dl className="done__counts">
        <div className="done__count">
          <dt>read</dt>
          <dd>{summary.read}</dd>
        </div>
        <div className="done__count">
          <dt>saved</dt>
          <dd>{summary.saved}</dd>
        </div>
      </dl>

      {summary.savedTitles.length === 0 ? null : (
        <section className="done__section" aria-labelledby="done-saved">
          <h2 className="done__subheading" id="done-saved">
            Saved today
          </h2>
          <ul className="done__saved">
            {summary.savedTitles.map((title) => (
              <li key={title}>{title}</li>
            ))}
          </ul>
          <p className="done__hint">They wait in your Library.</p>
        </section>
      )}

      {pick === null ? null : (
        <section className="done__section" aria-labelledby="done-revisit">
          <h2 className="done__subheading" id="done-revisit">
            Worth revisiting
          </h2>
          <div className="done__pick">
            <p className="done__pick-meta">
              {formatSubject(pick.content.subject)} ·{' '}
              {pick.content.type === 'lesson' ? 'Lesson' : 'Card'} ·{' '}
              {formatReadTime(pick.content.readTimeMinutes)}
            </p>
            <p className="done__pick-title">{pick.title}</p>
            <button
              type="button"
              className="button"
              aria-label={`Open ${pick.title}`}
              onClick={() => {
                outbox.enqueue({ itemId: pick.itemId, batchId: null, type: 'open' });
                onOpenContent({
                  contentId: pick.content.id,
                  from: { itemId: pick.itemId, batchId: null, saved: true },
                });
              }}
            >
              Open
            </button>
          </div>
        </section>
      )}

      <div className="done__reflection">
        <label htmlFor="reflection">
          What&apos;s one thing that stuck? <span className="done__optional">(optional)</span>
        </label>
        <input
          id="reflection"
          type="text"
          value={reflection}
          maxLength={REFLECTION_MAX_CHARS}
          placeholder="One line is enough"
          autoComplete="off"
          onChange={(event) => {
            setReflection(event.target.value);
            saveReflection(store, batchId, event.target.value);
          }}
        />
      </div>

      <div className="done__exits">
        <button type="button" className="button" onClick={onBackToCards}>
          Back to today&apos;s cards
        </button>
        <button type="button" className="button" onClick={onReviewSaved}>
          Review a saved item
        </button>
        <button type="button" className="button button--primary" onClick={onClose}>
          Close
        </button>
      </div>
    </section>
  );
}
