import type { LocalDate } from '@learning-feed/shared';
import { formatBatchDate, formatProgress } from '../../platform/format.js';

interface ProgressHeaderProps {
  batchDate: LocalDate;
  focusTopic: string | null;
  /** 1-based position of the card on screen. */
  position: number;
  total: number;
  onFinish: () => void;
}

/**
 * Date, "Today", the focus topic and a thin progress bar. On the last card the count
 * turns into a Finish button that leads to Done.
 */
export function ProgressHeader({
  batchDate,
  focusTopic,
  position,
  total,
  onFinish,
}: ProgressHeaderProps) {
  const label = formatProgress(position, total);
  const onLastCard = position === total;
  const percent = total === 0 ? 100 : (position / total) * 100;
  return (
    <header className="today-header">
      <div className="today-header__top">
        <div className="today-header__titles">
          <p className="today-header__date">{formatBatchDate(batchDate)}</p>
          <h1 className="today-header__title">Today</h1>
        </div>
        {focusTopic === null ? null : (
          <span className="today-header__focus">Focus · {focusTopic}</span>
        )}
      </div>
      <div className="today-progress">
        <div
          className="today-progress__track"
          role="progressbar"
          aria-label="Today's batch"
          aria-valuemin={1}
          aria-valuemax={total}
          aria-valuenow={position}
          aria-valuetext={label}
        >
          <div className="today-progress__fill" style={{ width: `${String(percent)}%` }} />
        </div>
        {onLastCard ? (
          <button type="button" className="today-progress__finish" onClick={onFinish}>
            Finish
          </button>
        ) : (
          <span className="today-progress__label" aria-hidden="true">
            {label}
          </span>
        )}
      </div>
    </header>
  );
}
