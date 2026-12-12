import type { TodayCard } from '@learning-feed/shared';
import { useEffect, useId, useRef, useState } from 'react';

interface TodayActionsProps {
  card: TodayCard;
  onRead: () => void;
  /** Called when the Open link of a source card is followed, so the open is recorded. */
  onOpenLink: () => void;
  onSave: () => void;
  onSkip: () => void;
  onMoreLikeThis: () => void;
}

/**
 * The quiet editorial action row (Quiet Editorial design, LF-66): one filled primary
 * action, a square Save, and a "…" button that keeps the rarer choices out of the way.
 */
export function TodayActions({
  card,
  onRead,
  onOpenLink,
  onSave,
  onSkip,
  onMoreLikeThis,
}: TodayActionsProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuId = useId();
  const rowRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!menuOpen) return;
    function closeOnOutsidePointer(event: PointerEvent) {
      if (event.target instanceof Node && rowRef.current?.contains(event.target) !== true) {
        setMenuOpen(false);
      }
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setMenuOpen(false);
        toggleRef.current?.focus();
      }
    }
    document.addEventListener('pointerdown', closeOnOutsidePointer);
    document.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOnOutsidePointer);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [menuOpen]);

  function choose(action: () => void): void {
    setMenuOpen(false);
    action();
  }

  return (
    <div className="today-actions" ref={rowRef}>
      <div className="today-actions__row" role="group" aria-label="Card actions">
        {card.content !== null ? (
          <button
            type="button"
            className="button button--primary today-actions__main"
            onClick={onRead}
          >
            Read this
          </button>
        ) : card.item.url !== null ? (
          <a
            className="button button--primary today-actions__main"
            href={card.item.url}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onOpenLink}
          >
            Open
          </a>
        ) : null}
        <button type="button" className="icon-button" aria-label="Save" onClick={onSave}>
          <svg aria-hidden="true" viewBox="0 0 24 24">
            <path d="M7 4h10v16l-5-3.5L7 20z" />
          </svg>
        </button>
        <button
          ref={toggleRef}
          type="button"
          className="icon-button today-actions__more"
          aria-label="More options"
          aria-expanded={menuOpen}
          aria-controls={menuId}
          onClick={() => {
            setMenuOpen((open) => !open);
          }}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24">
            <circle cx="6" cy="12" r="1.6" />
            <circle cx="12" cy="12" r="1.6" />
            <circle cx="18" cy="12" r="1.6" />
          </svg>
        </button>
      </div>
      <div id={menuId} className="today-actions__menu" hidden={!menuOpen}>
        <button
          type="button"
          className="today-actions__choice"
          onClick={() => {
            choose(onMoreLikeThis);
          }}
        >
          More like this
        </button>
        <button
          type="button"
          className="today-actions__choice"
          onClick={() => {
            choose(onSkip);
          }}
        >
          Skip
        </button>
      </div>
    </div>
  );
}
