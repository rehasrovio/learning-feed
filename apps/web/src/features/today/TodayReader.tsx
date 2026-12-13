import type { InteractionType, TodayCard } from '@learning-feed/shared';
import { useEffect, useEffectEvent, useState } from 'react';
import { useServices } from '../../app/services.js';
import { StatusPanel } from '../../ui/StatusPanel.js';
import { DoneScreen } from '../done/DoneScreen.js';
import type { ReaderTarget } from '../reader/reader-target.js';
import { intentFromKey, type CardIntent } from './card-input.js';
import { focusTopic } from './focus-topic.js';
import { ProgressHeader } from './ProgressHeader.js';
import { TodayActions } from './TodayActions.js';
import { TodayCardView } from './TodayCardView.js';
import {
  applyCommand,
  isFinished,
  isRead,
  loadProgress,
  saveProgress,
  startProgress,
  summarise,
  type ProgressCommand,
} from './today-progress.js';

export interface ReadyBatch {
  id: string;
  batchDate: string;
  cards: readonly TodayCard[];
}

interface TodayReaderProps {
  batch: ReadyBatch;
  onReviewSaved: () => void;
  /** Opens a library card or lesson in the reader (LF-46). */
  onOpenContent: (target: ReaderTarget) => void;
}

/** A short confirmation over the tab bar; a save can be undone from it. */
interface Notice {
  text: string;
  /** The card just saved, when Undo should be offered. */
  undoSaveOf: TodayCard | null;
}

/**
 * Reads today's batch one card at a time, then shows Done. Every action is queued in the
 * outbox before the screen moves on, so nothing depends on the network.
 */
export function TodayReader({ batch, onReviewSaved, onOpenContent }: TodayReaderProps) {
  const { store, outbox, clock } = useServices();
  const { cards } = batch;
  const [progress, setProgress] = useState(() =>
    startProgress(batch.id, cards, loadProgress(store)),
  );
  const [closed, setClosed] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [notice, setNotice] = useState<Notice | null>(null);

  const current = cards[progress.cursor];
  const total = cards.length;
  const undoable = notice?.undoSaveOf ?? null;

  function update(command: ProgressCommand): void {
    const next = applyCommand(progress, cards, command);
    saveProgress(store, next);
    setProgress(next);
    const upcoming = cards[next.cursor];
    setAnnouncement(
      upcoming === undefined
        ? ''
        : `Card ${String(next.cursor + 1)} of ${String(total)}: ${upcoming.item.title}`,
    );
  }

  function record(card: TodayCard, type: InteractionType): void {
    outbox.enqueue({ itemId: card.item.id, batchId: batch.id, type });
  }

  /** Records an open and marks the card read, without moving off it (LF-68). */
  function markOpened(card: TodayCard): void {
    record(card, 'open');
    const next = applyCommand(progress, cards, { type: 'opened', itemId: card.item.id });
    saveProgress(store, next);
    setProgress(next);
  }

  /** A library card opens in the reader; a source card opens its link in a new tab. */
  function openCard(card: TodayCard): void {
    markOpened(card);
    if (card.content !== null) {
      onOpenContent({
        contentId: card.content.id,
        from: { itemId: card.item.id, batchId: batch.id },
      });
      return;
    }
    if (card.item.url !== null) window.open(card.item.url, '_blank', 'noopener,noreferrer');
  }

  /** The toast's Undo: the card leaves the Library and is back on screen, undecided. */
  function undoSave(card: TodayCard): void {
    record(card, 'unsave');
    update({ type: 'undo_save', itemId: card.item.id });
    setNotice({ text: 'Removed from Library', undoSaveOf: null });
  }

  function act(intent: CardIntent | 'more_like_this'): void {
    if (current === undefined) {
      return;
    }
    setNotice(null);
    switch (intent) {
      case 'next':
      case 'previous':
        update({ type: intent });
        return;
      case 'save':
      case 'skip':
        record(current, intent);
        update({ type: 'decide', decision: intent });
        if (intent === 'save') {
          setNotice({ text: 'Saved to Library', undoSaveOf: current });
        }
        return;
      case 'open':
        openCard(current);
        return;
      case 'more_like_this':
        record(current, 'more_like_this');
        setNotice({ text: 'More like this, starting tomorrow.', undoSaveOf: null });
        return;
    }
  }

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    const intent = intentFromKey(event);
    if (intent !== null && current !== undefined) {
      event.preventDefault();
      act(intent);
    }
  });

  useEffect(() => {
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
    };
  }, []);

  /** Back to the first card: today's batch stays readable until the next one (LF-68). */
  function backToCards(): void {
    setClosed(false);
    setNotice(null);
    update({ type: 'restart' });
  }

  if (current === undefined || isFinished(progress, cards)) {
    if (closed) {
      return (
        <StatusPanel
          tone="empty"
          title="See you tomorrow."
          actions={
            <button type="button" className="button" onClick={backToCards}>
              Back to today&apos;s cards
            </button>
          }
        >
          That was today&apos;s batch. Its cards stay here until the next one arrives tomorrow
          morning.
        </StatusPanel>
      );
    }
    return (
      <DoneScreen
        batchId={batch.id}
        summary={summarise(progress, cards)}
        onBackToCards={backToCards}
        onReviewSaved={onReviewSaved}
        onClose={() => {
          setClosed(true);
        }}
        onOpenContent={onOpenContent}
      />
    );
  }

  return (
    <div className="today">
      <ProgressHeader
        batchDate={batch.batchDate}
        focusTopic={focusTopic(cards)}
        position={progress.cursor + 1}
        total={total}
        onFinish={() => {
          update({ type: 'finish' });
        }}
      />

      <div className="today__stage">
        <div className="today__nav">
          <button
            type="button"
            className="today__step"
            aria-label="Previous card"
            disabled={progress.cursor === 0}
            onClick={() => {
              act('previous');
            }}
          >
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24">
              <path d="M6 15l6-6 6 6" />
            </svg>
          </button>
          <button
            type="button"
            className="today__step"
            aria-label="Next card"
            onClick={() => {
              act('next');
            }}
          >
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24">
              <path d="M6 9l6 6 6-6" />
            </svg>
          </button>
        </div>
        <TodayCardView
          key={current.item.id}
          card={current}
          read={isRead(progress, current)}
          now={clock.now()}
          onIntent={act}
          onOpenLink={() => {
            markOpened(current);
          }}
        />
      </div>

      <TodayActions
        key={current.item.id}
        card={current}
        onRead={() => {
          act('open');
        }}
        onOpenLink={() => {
          markOpened(current);
        }}
        onSave={() => {
          act('save');
        }}
        onSkip={() => {
          act('skip');
        }}
        onMoreLikeThis={() => {
          act('more_like_this');
        }}
      />

      <p className="today__hint">
        Keys: <kbd>j</kbd>/<kbd>k</kbd> next and previous, <kbd>s</kbd> save, <kbd>x</kbd> skip,{' '}
        <kbd>Enter</kbd> open.
      </p>

      <div className={notice === null ? 'visually-hidden' : 'toast'}>
        <p className="toast__text" role="status">
          {notice?.text}
        </p>
        {undoable === null ? null : (
          <button
            type="button"
            className="toast__action"
            onClick={() => {
              undoSave(undoable);
            }}
          >
            Undo
          </button>
        )}
      </div>
      <p className="visually-hidden" aria-live="polite">
        {announcement}
      </p>
    </div>
  );
}
