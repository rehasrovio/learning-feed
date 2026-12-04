import { useEffect, useRef, useState } from 'react';
import { useServices } from '../../app/services.js';
import type { BatchSummary } from '../today/today-progress.js';
import { loadReflection, REFLECTION_MAX_CHARS, saveReflection } from './reflection-store.js';
import './done.css';

interface DoneScreenProps {
  batchId: string;
  summary: BatchSummary;
  onReviewSaved: () => void;
  onClose: () => void;
}

/**
 * The end of the day's batch: counts, one optional reflection, and two exits only.
 * Nothing here loads more.
 */
export function DoneScreen({ batchId, summary, onReviewSaved, onClose }: DoneScreenProps) {
  const { store } = useServices();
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
        <p className="done__next">The next batch arrives tomorrow.</p>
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
