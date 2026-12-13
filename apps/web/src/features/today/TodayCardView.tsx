import type { TodayCard } from '@learning-feed/shared';
import { useRef, type PointerEvent } from 'react';
import {
  formatAge,
  formatCardKind,
  formatDuration,
  formatDurationInWords,
  formatReadTime,
  formatSubject,
} from '../../platform/format.js';
import { CoverArt } from '../covers/CoverArt.js';
import { KeyIdea, QuickCheckView } from '../reader/ReaderBlocks.js';
import { coverFor } from '../covers/subject-covers.js';
import { intentFromGesture, type CardIntent } from './card-input.js';
import type { CardStanding } from './today-progress.js';

/** The chip's words for each standing (LF-70). */
const STANDING_LABEL: Record<CardStanding, string> = {
  done: 'Done',
  saved: 'Saved',
  not_done: 'Not done',
};

interface TodayCardViewProps {
  card: TodayCard;
  /** Where the card stands, shown as a chip: where it ends up in the Library (LF-70). */
  standing: CardStanding;
  now: Date;
  onIntent: (intent: CardIntent) => void;
  /** Called when the title link is followed, so the open is recorded once. */
  onOpenLink: () => void;
  /** Called on a revisit's first answer, so it is recorded once (LF-73). */
  onAnswer?: () => void;
}

interface PointerStart {
  pointerId: number;
  x: number;
  y: number;
}

/**
 * One full-width card. Swipes and taps on it become intents; the title is also a real
 * link so keyboard and screen-reader users open it the usual way.
 */
export function TodayCardView({
  card,
  standing,
  now,
  onIntent,
  onOpenLink,
  onAnswer,
}: TodayCardViewProps) {
  const start = useRef<PointerStart | null>(null);
  const titleId = `card-title-${card.item.id}`;
  const age = formatAge(card.item.publishedAt, now);

  function handlePointerDown(event: PointerEvent<HTMLElement>) {
    start.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY };
  }

  function handlePointerUp(event: PointerEvent<HTMLElement>) {
    const begin = start.current;
    start.current = null;
    if (begin?.pointerId !== event.pointerId) {
      return;
    }
    const intent = intentFromGesture(event.clientX - begin.x, event.clientY - begin.y);
    // A tap on the title link or a control is handled by that element itself.
    const onControl = event.target instanceof Element && event.target.closest('a, button');
    if (intent === null || (intent === 'open' && onControl !== null)) {
      return;
    }
    onIntent(intent);
  }

  return (
    <article
      className="today-card"
      aria-labelledby={titleId}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={() => {
        start.current = null;
      }}
    >
      <p className="today-card__kind">
        {formatCardKind(card.kind)}
        <span className={`today-card__state today-card__state--${standing.replace('_', '-')}`}>
          {standing === 'done' ? (
            <svg aria-hidden="true" viewBox="0 0 16 16" className="today-card__state-icon">
              <path d="M3.5 8.5l3 3 6-7" />
            </svg>
          ) : null}
          {STANDING_LABEL[standing]}
        </span>
      </p>

      {card.kind === 'video' ? (
        <VideoThumbnail durationSeconds={card.item.durationSeconds} />
      ) : null}
      {card.content === null ? null : (
        <CoverArt cover={coverFor(card.content.cover, card.content.subject)} />
      )}

      <h2
        className={
          card.content === null ? 'today-card__title' : 'today-card__title today-card__title--rise'
        }
        id={titleId}
      >
        {card.item.url === null ? (
          card.item.title
        ) : (
          <a href={card.item.url} target="_blank" rel="noopener noreferrer" onClick={onOpenLink}>
            {card.item.title}
          </a>
        )}
      </h2>
      {card.item.author === null ? null : <p className="today-card__author">{card.item.author}</p>}
      {card.revisit !== null ? (
        <QuickCheckView
          check={card.revisit.quickCheck}
          title="Do you remember?"
          {...(onAnswer === undefined ? {} : { onAnswer })}
          afterAnswer={
            card.revisit.keyIdea === null ? null : <KeyIdea text={card.revisit.keyIdea} />
          }
        />
      ) : card.summary === null ? null : (
        <p className="today-card__summary">{card.summary}</p>
      )}

      <footer className="today-card__footer">
        <div className="today-card__origin">
          <span className="today-card__source">{originLabel(card)}</span>
          {card.content === null ? null : (
            <span className="today-card__age">{formatReadTime(card.content.readTimeMinutes)}</span>
          )}
          {card.topic === null ? null : <span className="chip">{card.topic.name}</span>}
          {age === null || card.item.publishedAt === null ? null : (
            <time className="today-card__age" dateTime={card.item.publishedAt}>
              {age}
            </time>
          )}
        </div>
        <p className="today-card__why">Why it&apos;s here: {card.reason.label}</p>
      </footer>
    </article>
  );
}

/** Where the card came from: its source, or the library subject it belongs to. */
function originLabel(card: TodayCard): string {
  if (card.source !== null) return card.source.name;
  if (card.content === null) return '';
  return `${formatSubject(card.content.subject)} · ${card.content.type === 'lesson' ? 'Lesson' : 'Card'}`;
}

function VideoThumbnail({ durationSeconds }: { durationSeconds: number | null }) {
  return (
    <div className="today-card__thumbnail">
      <svg aria-hidden="true" width="48" height="48" viewBox="0 0 48 48">
        <circle cx="24" cy="24" r="22" fill="var(--color-surface)" />
        <path d="M20 16l12 8-12 8z" fill="var(--color-text)" />
      </svg>
      {durationSeconds === null ? (
        <span className="visually-hidden">Video</span>
      ) : (
        <span className="today-card__duration">
          <span aria-hidden="true">{formatDuration(durationSeconds)}</span>
          <span className="visually-hidden">Video, {formatDurationInWords(durationSeconds)}</span>
        </span>
      )}
    </div>
  );
}
